import { store } from '../store'
import { invalidateOidcToken, oidcOpenUpgrade, oidcUpgradeURL } from './oidc'

/* AN ACCOUNT THAT NEEDS MORE OF THIS SIGN-IN (multi-account contract §2.6, §4.1). An org with a sign-in rule refuses a
   sign-in that does not meet it — its SSO, a second factor or a passkey — with a code and the URL of the session upgrade
   that adds it: GraphQL `errors[].extensions = {code, accountId, need, account, url}`, REST 403 `{error: 'sso_required'
   | 'step_up_required', account_id, need, account, url}`. graphql also says each org's state outright
   (`login { access }`). Such an account is locked in the switcher (models/accounts `locks`): a request about it is
   refused quietly — no message, no pop-up — and opening it asks the person (AccessUpgradeDialog), whose Continue opens
   the upgrade where this page signs in (services/oidc oidcOpenUpgrade). Back from it, the account is read again. */

export type AccessCode = 'SSO_REQUIRED' | 'STEP_UP_REQUIRED'

export type AccessNeed = {
  code: AccessCode
  accountId: string
  /** What is missing: `sso:<permitteer org id>`, `acr:mfa` or `amr:passkey`. */
  need?: string
  /** The identity the sign-in must show: the member's address, or the joined account's. */
  account?: string
  url: string
}

const CODES: AccessCode[] = ['SSO_REQUIRED', 'STEP_UP_REQUIRED']
const isCode = (code: unknown): code is AccessCode => CODES.includes(code as AccessCode)
const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined)

function needOf(code: unknown, fields: ILookup<any> | undefined, accountId: unknown): AccessNeed | undefined {
  const url = oidcUpgradeURL(text(fields?.url))
  const id = text(accountId)
  if (!isCode(code) || !url || !id) return undefined
  return { code, accountId: id, need: text(fields?.need), account: text(fields?.account), url }
}

/** The access needs among a GraphQL answer's errors. */
export function accessNeedsOf(errors: unknown): AccessNeed[] {
  if (!Array.isArray(errors)) return []
  return errors
    .map(error => needOf(error?.extensions?.code, error?.extensions, error?.extensions?.accountId))
    .filter((need): need is AccessNeed => !!need)
}

/** Whether every error is an access need: refused quietly, said in the switcher instead. */
export const onlyAccessNeeds = (errors: unknown): boolean =>
  Array.isArray(errors) && errors.length > 0 && accessNeedsOf(errors).length === errors.length

/** A REST refusal's access need: 403 with `error` sso_required or step_up_required. */
export function restAccessNeed(status: number | undefined, body: unknown): AccessNeed | undefined {
  if (status !== 403 || !body || typeof body !== 'object') return undefined
  const b = body as ILookup<any>
  const code = typeof b.error === 'string' ? b.error.toUpperCase() : undefined
  return needOf(code, b, b.account_id)
}

/** The needs noted: their accounts locked. */
export function noteAccessNeeds(needs: AccessNeed[]) {
  if (needs.length) void store.dispatch.accounts.lock(needs)
}

/* Back from an upgrade — the shell says so, or the page is looked at again: the account read again once graphql says it
   is open. Looked for until then, for as long as an upgrade lasts (Permitteer keeps one ten minutes). */
const WATCH_MS = 15 * 60_000
let watching: (() => void) | undefined

/** Continue: the upgrade opened where this page signs in, and the account read again once it is done. */
export async function continueUpgrade(need: AccessNeed): Promise<boolean> {
  const opened = await oidcOpenUpgrade(need.url)
  if (!opened) return false
  if (opened === 'returned') {
    await upgraded(need.accountId)
    return true
  }
  watching?.()
  const until = Date.now() + WATCH_MS
  const look = async () => {
    if (document.hidden) return
    if (Date.now() > until) return stop()
    if (await upgraded(need.accountId)) stop()
  }
  const stop = () => {
    window.removeEventListener('focus', look)
    document.removeEventListener('visibilitychange', look)
    if (watching === stop) watching = undefined
  }
  window.addEventListener('focus', look)
  document.addEventListener('visibilitychange', look)
  watching = stop
  return true
}

/** The sign-in looked at again: a new token (the session has a new version), every org's state read, and the account
 *  read again where it is open now. Whether it is. */
export async function upgraded(accountId: string): Promise<boolean> {
  invalidateOidcToken()
  await store.dispatch.accounts.fetchAccess()
  if (store.getState().accounts.locks?.[accountId]) return false
  await store.dispatch.accounts.reopen(accountId)
  return true
}

// For tests.
export const stopWatchingUpgrade = () => watching?.()
