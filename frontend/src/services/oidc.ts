import browser, { leaveTo, windowOpen } from './browser'
import { isChatPopout, popoutAccountKey } from './chatPopout'
import i18n from '../i18n'
import {
  OAUTH_ISSUER,
  OAUTH_CLIENT_ID,
  OAUTH_GRAPHQL_RESOURCE,
  OAUTH_MCP_RESOURCE,
  OAUTH_MCP_DETAIL,
  OAUTH_AGENT_ACTOR,
  OAUTH_ACCOUNT_RESOURCE,
  PROTOCOL,
  EMBEDDED,
} from '../constants'
import { thisDevice, ThisDevice, AuthAccount } from './thisDevice'
import { toBase64url, decodeBase64url } from '../helpers/base64url'
import { idbOpen } from '../helpers/idbOpen'
import { httpsOnly } from '../helpers/utilHelper'
import { TAB_READY_MS } from '../helpers/accountCache'

/**
 * The renderer-owned OIDC client (permitteer docs/remoteit-desktop-login.md, D8):
 * IDENTICAL on web and desktop — the backend is for machine-local concerns, never auth.
 *
 * Flow: authorize redirect with PKCE (verifier/state in sessionStorage, mirrored to a
 * state-keyed localStorage record so another tab can finish it — see rememberFlow) → the app
 * (re)boots with ?code&state in its URL → exchange completes here. The only per-shell
 * difference is how the code returns: the page's own /authCallback URL on web; the
 * remoteit://authCallback deep link on packaged desktop (with deep links off, the app's own loopback
 * server), which a signed-in window completes in place and any other window takes as a reload with
 * the same query (ElectronApp). On desktop the AS journey still runs in the SYSTEM browser — the main
 * process bounces issuer-origin navigations out.
 *
 * Tokens live renderer-side: access tokens in memory, the ROTATING single-use refresh
 * token in localStorage (family revocation on reuse is the mitigation). `resource` rides
 * every token/refresh request — the identity lane defaults `aud` to the issuer otherwise.
 */

export type OidcClaims = {
  sub?: string
  email?: string
  email_verified?: boolean
  amr?: string[]
  [claim: string]: any
}

const FLOW_KEY = 'oidc.flow'
// A flow's record ALSO goes to localStorage, keyed by its state, so a sign-in that completes in
// ANOTHER tab of this browser can finish it — the email-link case: signup's set-password link
// (or a password reset) opens in a fresh tab whose sessionStorage is empty, and the AS then sends
// that tab to the callback carrying a state the first tab minted. Until 2026-09-05 that ended in
// "Sign-in state mismatch — try again." for every self-signup. sessionStorage stays the same-tab
// fast path; the shared record is the fallback, single-use, pruned after FLOW_TTL_MS. A support
// tab keeps its flow tab-scoped, like its tokens — a support launch never arrives by email.
const FLOW_SHARED_PREFIX = 'oidc.flow:'
const FLOW_TTL_MS = 24 * 60 * 60 * 1000 // the set-password link's own life (the AS mints it for 24h)
// A support tab's own session (tab-scoped, below); in the shared store, what a bundle before this one kept as the active
// set, taken in by this one (takeInbox).
const TOKENS_KEY = 'oidc.tokens'
const ISSUER_KEY = 'oidc.issuer'
// What the grant behind those tokens was last written from (see oidcGrantStale).
const DECLARATION_KEY = 'oidc.declaration'
// The ACCOUNT REGISTRY (multi-account menu): one saved token set per subject this app has
// signed into, each tab acting as one of them (tabSub). Google-style client-side
// multi-account — the AS's own session set is browser-cookie state this origin can never
// read (SameSite=Lax + no CORS on cookie lanes, by doctrine), so the menu lists the
// accounts THIS APP knows; the AS chooser on the add-account hop shows the rest. Every
// entry's refresh token is DPoP-bound to the ONE browser key (below), so the key rotates
// only when the LAST account leaves — rotating on every sign-out would silently kill the
// other accounts' saved sessions. A support session (id_token carries `act`) is NEVER
// saved: impersonation must not become a stored identity (support tabs keep an isolated
// per-tab store anyway).
// Each account's set is kept under a key of its own (ACCOUNT_PREFIX + sub), the one copy of its tokens: a write for one
// account can never carry another's back. ACCOUNTS_KEY (the one blob that held them all) and TOKENS_KEY (the active set)
// are what a bundle before this one wrote; this one only empties them (takeInbox). The browser's default account, the one
// a new tab takes, is DEFAULT_KEY.
const ACCOUNTS_KEY = 'oidc.accounts'
const ACCOUNT_PREFIX = 'oidc.account:'
const DEFAULT_KEY = 'oidc.default'
// What an account is called and looks like (email, name, picture), apart from its tokens: the menu's reads write it —
// a picture, the browser's accounts — with no refresh lock, so a write of it can never carry an older token back.
const PROFILE_PREFIX = 'oidc.profile:'

/* Authorizes this tab has started on its OWN — no click, nobody asked. This client is
   first-party skipConsent, so an automatic authorize shows the person NOTHING: a loop
   through it is invisible from the app and its only outward symptom is the AS
   rate-limiting the whole address, which then locks out everyone behind it.

   ONE ledger for every automatic start, keyed by the reason (`boot`, `heal`, `recover:<email>`,
   `activate:<email>`), and the brake sits inside oidcStart itself: a reason already spent is
   refused there, so no caller can forget its own one-shot. Session-scoped — it rides the round
   trip through the AS and dies with the tab — and a completed exchange forgets it: a healthy
   session is proof the automatic path works. A click is never counted — a person is their own
   loop-breaker. */
const AUTO_START_KEY = 'oidc.autoStarts'
// Two boots, because one legitimate retry (a token that died mid-session) is normal and a third
// in one tab never is; every other reason is one.
const AUTO_START_LIMITS: { [reason: string]: number } = { boot: 2 }
const readAutoStarts = (): { [reason: string]: number } => {
  try {
    return JSON.parse(window.sessionStorage.getItem(AUTO_START_KEY) || '{}')
  } catch {
    return {}
  }
}
const writeAutoStarts = (spent: { [reason: string]: number }) => {
  try {
    window.sessionStorage.setItem(AUTO_START_KEY, JSON.stringify(spent))
  } catch {
    /* blocked storage must not stop someone signing in */
  }
}
/** Has this reason used up its automatic starts? (The sign-in screen reads it to say so.) */
export const oidcAutoStartExhausted = (reason: string): boolean =>
  (readAutoStarts()[reason] ?? 0) >= (AUTO_START_LIMITS[reason] ?? 1)
/** Spend one automatic start for `reason`; false when the ledger refuses. */
const spendAutoStart = (reason: string): boolean => {
  if (oidcAutoStartExhausted(reason)) return false
  const spent = readAutoStarts()
  spent[reason] = (spent[reason] ?? 0) + 1
  writeAutoStarts(spent)
  return true
}
export const oidcClearAutoStarts = (): void => {
  try {
    window.sessionStorage.removeItem(AUTO_START_KEY)
  } catch {
    /* non-fatal */
  }
}
// A support TAB keeps its tokens in sessionStorage — per-tab — never in the shared
// localStorage. The first cut CLEARED localStorage instead, and localStorage is
// origin-wide: the support tab's impersonated tokens replaced the operator's own, so
// refreshing their normally-signed-in tab silently became the support session. Isolation
// beats clearing on both counts: the operator's tabs keep their tokens untouched, and the
// support tab boots token-less into the silent authorize that inherits the impersonated
// session. The flag itself lives in sessionStorage, so it dies with the tab.
// (Module-scope discipline: touch only hoisted consts and the storage APIs here — the
// first cut's clearLocal() call hit a temporal dead zone and killed the whole bundle.)
const SUPPORT_FLAG = 'oidc.support'
const SUPPORT_TICKET_KEY = 'oidc.support_ticket'
const SWITCHED_KEY = 'oidc.switched'
// Support-session LAUNCH (permitteer docs/desktop-support.md): the console lands this tab on
// the app with a one-time ?support_ticket. The ticket is stashed for the authorize auth.init
// starts (it rides that request as `support_ticket`; the AS binds the sign-in to the operator's
// support session, which also needs the browser's support cookie on the AS origin), the flag
// makes this tab's token store tab-scoped, and the URL is scrubbed so a reload never replays a
// spent ticket. Replaces the earlier `?support_session=1` contract, which the AS no longer sends.
{
  const launch = new URLSearchParams(window.location.search).get('support_ticket')
  if (launch) {
    try {
      sessionStorage.setItem(SUPPORT_FLAG, '1')
      sessionStorage.setItem(SUPPORT_TICKET_KEY, launch)
    } catch {
      /* a blocked storage API must not kill the boot */
    }
    const clean = new URL(window.location.href)
    clean.searchParams.delete('support_ticket')
    window.history.replaceState({}, '', clean.toString())
  }
}
/** The token store for THIS TAB: tab-scoped for a support session, shared otherwise. */
const tokenStore = (): Storage => {
  try {
    return sessionStorage.getItem(SUPPORT_FLAG) ? window.sessionStorage : window.localStorage
  } catch {
    return window.localStorage
  }
}

/** `route` is where in the app the authorize left from (see appRoute). */
type Flow = {
  verifier: string
  state: string
  nonce: string
  redirectUri: string
  issuer?: string
  auto?: string
  route?: string
  /** The account of the tab that started it: a callback naming it again is that account re-authorizing, not another
   *  arriving (exchangeCallback). */
  sub?: string
  /** The only account this flow may complete as ("Sign in again"): another is refused, its tokens revoked. */
  expect?: string
  /** The address it left from named an account not signed in here (oidcTakeUnknownLink): said once the sign-in is in. */
  unknownLink?: boolean
}

/* THE ROUTE AN AUTHORIZE LEAVES FROM rides its flow and is put back when the sign-in completes: the AS returns to
   /authCallback, which carries no fragment, so a deep link — the proxy's #/endpoint-sign-in?endpoint=…&return=…, a
   shared device link — would otherwise come back as the app's start. Kept in the flow, so only the callback that
   completes THIS sign-in restores it, in whichever tab of this browser that happens (a set-password link opens a new
   one, which finds the flow in findFlow's shared record).

   ONLY EVER THIS DOCUMENT'S FRAGMENT, set by a fragment navigation (returnToRoute), which cannot leave the page: a
   crafted link reaches nothing it would not reach opened by someone already signed in. The shape keeps out what is
   not a path of the app's own router — "//host" and "\" (an authority or a slash to URL parsers), a scheme,
   whitespace, control characters — and the bound keeps a crafted fragment from filling the storage the flow is
   written to. The app's start ("/") is not worth carrying. */
const ROUTE_MAX = 8192
function appRoute(route: unknown): string | undefined {
  if (typeof route !== 'string' || route.length < 2 || route.length > ROUTE_MAX) return undefined
  if (!route.startsWith('/') || route.startsWith('//') || /[\\\s\u0000-\u001f\u007f]/.test(route)) return undefined
  return route
}
/** Back to `route` — a fragment navigation, so the hash router follows it (it listens for hashchange) whether it was
 *  made before this or is made after; replace() keeps the callback's own history entry from becoming a second one. */
function returnToRoute(route: string | undefined): void {
  const back = appRoute(route)
  const to = back && `#${oidcTabBasename()}${back}`
  if (to && window.location.hash !== to) window.location.replace(to)
}

function rememberFlow(flow: Flow, authorizeUrl: string): void {
  sessionStorage.setItem(FLOW_KEY, JSON.stringify({ ...flow, authorizeUrl }))
  if (oidcIsSupportTab()) return
  try {
    const now = Date.now()
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(FLOW_SHARED_PREFIX)) continue
      let at = 0
      try {
        at = (JSON.parse(localStorage.getItem(key) || '{}') as { at?: number }).at ?? 0
      } catch {
        /* unreadable: drop it */
      }
      if (now - at > FLOW_TTL_MS) localStorage.removeItem(key)
    }
    localStorage.setItem(FLOW_SHARED_PREFIX + flow.state, JSON.stringify({ ...flow, at: now }))
  } catch {
    /* a blocked storage API leaves the same-tab path intact */
  }
}

/** This tab's outstanding flow, with the authorize URL it was sent to. */
function ownFlow(): (Flow & { authorizeUrl?: string }) | undefined {
  try {
    return JSON.parse(sessionStorage.getItem(FLOW_KEY) || 'null') ?? undefined
  } catch {
    return undefined
  }
}

/** The flow a callback's `state` belongs to: this tab's, else one another tab of this browser
 *  started (the email-link case). Read only; dropFlow clears it once the callback settles. */
function findFlow(state: string): Flow | undefined {
  const own = ownFlow()
  if (own?.state === state) return own
  try {
    const raw = localStorage.getItem(FLOW_SHARED_PREFIX + state)
    if (raw) {
      const shared = JSON.parse(raw) as Flow & { at?: number }
      if (Date.now() - (shared.at ?? 0) <= FLOW_TTL_MS) return shared
    }
  } catch {
    /* nothing shared */
  }
  return undefined
}

/** Whether a callback carrying `state` is for a sign-in this browser started and hasn't settled. */
export const oidcFlowPending = (state: string): boolean => !!findFlow(state)

/** The `auto` reason the authorize a callback answers was started with — undefined when someone clicked
 *  for it. Read before completing the callback, which drops the flow. */
export const oidcCallbackReason = (search?: string): string | undefined => {
  const state = new URLSearchParams(search ?? window.location.search).get('state')
  return state ? findFlow(state)?.auto : undefined
}

/** Single-use: both records of the flow go once its callback has settled. */
function dropFlow(state: string): void {
  try {
    if (ownFlow()?.state === state) sessionStorage.removeItem(FLOW_KEY)
    localStorage.removeItem(FLOW_SHARED_PREFIX + state)
  } catch {
    /* storage unavailable: nothing to clear */
  }
}
/** A support session (`act` in the id_token) has NO refresh token — its one access token IS the
 *  session, stored so a reload of the support tab survives until it expires. */
type Stored = {
  refresh_token?: string
  id_token?: string
  support?: { access_token: string; exp: number; type?: string }
}

let access: { [resource: string]: { token: string; exp: number; type?: string } } = {}
let minting: Promise<unknown> = Promise.resolve()
let discovery:
  | { authorization_endpoint: string; token_endpoint: string; prompt_values_supported?: string[] }
  | undefined

/* The SHELL's sign-in (device-package docs/one-app-plan.md, "Sign-in through the shell"). In an app — the menu on a
   desktop, the Capacitor shell on a phone — the portal never signs in by itself: the shell has, with its own client,
   and keeps the refresh token and any DPoP key. With thisDevice present and offering `auth`, this module starts no
   flow and stores nothing: an access token is the shell's auth.accessToken (cached in memory only, like any other),
   a DPoP proof its auth.dpopProof where the token is bound, and sign-in, sign-out, switching and the account list are
   the shell's. A plain browser never gets here (thisDevice is absent) and is unchanged.

   The shell's sign-in changing under the page — signed in, out or switched from the menu — reloads it, so every model
   boots as the new person, as activating a saved account does; a change the page asked for itself is expected and
   does not. */
/* Not known yet ('unavailable' from auth.accounts): the shell cannot say yet whose sign-in this is — its device has not
   said which stage it is on — which is not signed out. The page boots with no one, and the shell's auth event, which
   it sends once it can say, brings the person (a reload, as any change of person does). */
type Shell = { device: ThisDevice; accounts: AuthAccount[]; expected?: string; pending?: boolean }
let shell: Shell | undefined
// Any account at all: a sign-in the page started, whoever it ends as.
const ANY_ACCOUNT = '\u0000any'
export const oidcShellHooks = { reload: () => window.location.reload() }
/** The shell signs in for this page (oidcUseShell found one). */
export const oidcShell = (): boolean => !!shell
const shellActive = (): AuthAccount | undefined => shell?.accounts.find(a => a.active)
const shellListeners = new Set<() => void>()
const shellAccountsRead = () => shellListeners.forEach(listener => listener())
/** Hear when the shell's accounts are published again (useSyncExternalStore's subscribe). */
export function oidcShellSubscribe(listener: () => void): () => void {
  shellListeners.add(listener)
  return () => shellListeners.delete(listener)
}
/* WHAT THE SHELL SAYS OF ITS ACCOUNTS reaches the page in one place, whoever asked — the auth event, the menu's
   refresh, a renewal, a token refused as signed out. A change of who is active, or of the active account's grant, makes
   every token the page holds the sign-in's before it: they are dropped (and any still on their way never kept,
   shellEpoch) BEFORE the accounts are published, so nothing that hears of the change reads on an old token. */
let shellEpoch = 0
const activeKey = (accounts: AuthAccount[]) => {
  const a = accounts.find(x => x.active)
  return a ? `${a.sub} ${!!a.grantStale}` : ''
}
const dropShellTokens = () => {
  shellEpoch++
  access = {}
}
/** `changed`: the shell said its sign-in changed (its auth event, a renewal), whatever the accounts show of it. */
function publishShellAccounts(s: Shell, accounts: AuthAccount[], changed = false) {
  if (changed || activeKey(accounts) !== activeKey(s.accounts)) dropShellTokens()
  s.accounts = accounts
  shellAccountsRead()
}
const shellSignedOut = (s: Shell) =>
  publishShellAccounts(
    s,
    s.accounts.map(a => ({ ...a, active: false }))
  )
/** The shell's accounts read again; the error's code when it gave none. `said`: the shell just told of a change to its
 *  sign-in and who is active after it — the auth event's payload, a renewal's answer: the tokens held are the sign-in's
 *  before it from that moment, not from when the accounts are in; and where the read then fails, that much is
 *  published rather than the state before it left up.
 *  One read at a time, in the order asked: an answer from before a change never lands over the one from after it. */
let shellReads: Promise<unknown> = Promise.resolve()
function readShellAccounts(s: Shell, said?: { active?: AuthAccount }): Promise<string | undefined> {
  if (said) dropShellTokens()
  const read = shellReads.then(async () => {
    try {
      const accounts = await s.device.call('auth.accounts', {})
      s.pending = false
      publishShellAccounts(s, accounts, !!said)
    } catch (error: any) {
      if (error?.code === 'unavailable') s.pending = true
      console.warn('AUTH: the app did not list its accounts —', error?.message)
      if (said) {
        const active = said.active && { ...said.active, active: true }
        const others = s.accounts.filter(a => a.sub !== active?.sub).map(a => ({ ...a, active: false }))
        publishShellAccounts(s, active ? [...others, active] : others, true)
      }
      return (error?.code ?? 'failed') as string
    }
  })
  shellReads = read.catch(() => {})
  return read
}
/** Use the shell's sign-in when there is one: thisDevice present, its bridge's major version this page's, and `auth`
 *  offered. Once, at boot (models/auth init), before anything asks for a token. False: the browser's own sign-in. */
export async function oidcUseShell(): Promise<boolean> {
  try {
    return await useShell()
  } finally {
    shellDecided()
  }
}
async function useShell(): Promise<boolean> {
  if (shell) return true
  const device = await thisDevice()
  if (device) followShellOffer(device)
  if (!device?.compatible || !device.has('auth')) return false
  const s: Shell = { device, accounts: [] }
  await readShellAccounts(s)
  shell = s
  device.on('auth', async said => {
    const { active } = said
    // No longer offered (the stage turned out to have no sign-in of the shell's): a reload reads what the shell offers.
    if ((await readShellAccounts(s, said)) === 'unsupported') return oidcShellHooks.reload()
    if (s.expected !== ANY_ACCOUNT && active?.sub === s.expected) return
    console.log('AUTH: the app’s sign-in changed — reloading as', active?.email ?? 'no one')
    oidcShellHooks.reload()
  })
  // Not known yet: asked again now that its auth event is listened for — a change between the first answer and the
  // listening would be told to no one.
  if (s.pending) await readShellAccounts(s)
  s.expected = s.accounts.find(a => a.active)?.sub
  // The sign-in is the shell's from here: told to whoever listened before that was decided.
  shellAccountsRead()
  return true
}
/* A SIGN-IN OLDER THAN THE APP (thisDevice 1.15.0). The shell's grant was written from what its build declared when the
   person signed in; an update that declares more is refused what it added (403 from the resource server) until an
   authorize round writes the grant again — a refresh never widens one. The browser's own sign-in heals with a silent
   round (oidcGrantStale); a shell opens no browser by itself, so it says its active account is grantStale and the
   person asks for the round (components/ShellGrantNotice). */
/** The shell's sign-in for the account in use predates its build, and the shell can renew it. */
export const oidcShellGrantStale = (): boolean =>
  !!shell && shell.device.since('1.15.0') && shellActive()?.grantStale === true
/** Whether a renewal replaced the grant; left it as it was ('unchanged': the round was not finished in the browser, or
 *  the browser answered as another account — the shell does not say which); could not start because a sign-in the
 *  shell opened earlier is still waiting in the browser ('busy'); was cancelled; or failed. */
export type ShellRenewal = 'renewed' | 'unchanged' | 'busy' | 'cancelled' | 'failed'
/** The shell's authorize round for the account in use. Renewed, this page is on the new grant before this answers —
 *  the same account, no longer stale, as the shell's auth event says it too — so what is read next is read with it. */
export async function oidcRenewShellGrant(): Promise<ShellRenewal> {
  const s = shell
  if (!s) return 'failed'
  try {
    if (!(await s.device.call('auth.renew', {})).renewed) return 'unchanged'
  } catch (error: any) {
    if (error?.code === 'cancelled') return 'cancelled'
    if (error?.code === 'busy') return 'busy'
    console.warn('AUTH: the app did not renew its sign-in —', error?.message)
    return 'failed'
  }
  const active = shellActive()
  await readShellAccounts(s, { active: active && { ...active, grantStale: false } })
  return 'renewed'
}
/* Whose sign-in this page is — the shell's or the browser's — is decided once, at boot, from what the shell offered
   then. What it offers can change while the page runs (thisDevice 1.7.0's info event: 'auth' offered once the stage's
   sign-in is known, or no longer): the page that decided otherwise reloads, once, here, and boots again on what the
   shell offers now. Every other part of the page reads the shell's current info as it renders. */
const shellSignsIn = (device: ThisDevice) => device.compatible && device.has('auth')
let followed: ThisDevice | undefined
function followShellOffer(device: ThisDevice) {
  if (followed === device) return
  followed = device
  const decided = shellSignsIn(device)
  device.onInfo(() => {
    if (shellSignsIn(device) === decided) return
    console.log(`AUTH: the app ${decided ? 'no longer signs in' : 'signs in'} for this page — reloading`)
    oidcShellHooks.reload()
  })
}
// A token's expiry as epoch seconds: the bridge says seconds; a shell that sent milliseconds is read as it meant.
const expirySeconds = (t: number) => (t > 1e12 ? Math.floor(t / 1000) : t)
const shellOidcError = (error: any): OidcError =>
  new OidcError(error?.code === 'unavailable' ? 'unavailable' : 'refused', error?.message || 'the app refused')

async function shellSignIn(s: Shell, opts: { prompt?: string }): Promise<boolean> {
  // A silent round (prompt=none: recovering, activating, selecting a known account) is the shell's own business.
  if (opts.prompt === 'none') return false
  const before = s.expected
  s.expected = ANY_ACCOUNT
  try {
    await s.device.call('auth.signIn', { addAccount: !!shellActive() })
  } catch (error: any) {
    s.expected = before
    if (error?.code === 'cancelled') return false
    throw shellOidcError(error)
  }
  if (s.device.has('registration')) {
    const status = await s.device.call('status', {}).catch(() => undefined)
    if (status?.registration && !window.location.hash.startsWith('#/this-device')) {
      window.history.replaceState(window.history.state, '', '#/this-device')
    }
  }
  oidcShellHooks.reload()
  return true
}

async function shellAccessToken(s: Shell, resource: string): Promise<string> {
  const fresh = () => {
    const cached = access[resource]
    return cached && cached.exp - Math.floor(Date.now() / 1000) > 30 ? cached.token : undefined
  }
  const hit = fresh()
  if (hit) return hit
  const next = minting.then(async () => {
    const again = fresh()
    if (again) return again
    try {
      const stale = staleShellTokens.delete(resource)
      // A token answered across a change of the shell's sign-in (publishShellAccounts) is of the sign-in before it:
      // never kept or handed out. The same person's is asked again, on the sign-in as it is now; another's is no one's
      // here — the page is reloading as them.
      for (;;) {
        const asked = shellEpoch
        const who = shellActive()?.sub
        const r = await s.device.call('auth.accessToken', { resource, ...(stale && { fresh: true }) })
        if (asked !== shellEpoch) {
          if (shellActive()?.sub !== who) return ''
          continue
        }
        access[resource] = { token: r.accessToken, exp: expirySeconds(r.expiresAt), type: r.tokenType }
        return r.accessToken
      }
    } catch (error: any) {
      // Signed out in the app (by its code: a BridgeError, whichever copy of the class threw it): no token, and the page is signed out with it. Anything else is this call's alone.
      if (error?.code === 'notSignedIn') shellSignedOut(s)
      else console.warn(`AUTH: the app gave no token for ${resource} —`, error?.message)
      return ''
    }
  })
  minting = next.catch(() => {})
  return next
}

/* Sign-in failures the person reading them can DO something different about. The message
   stays the technical detail — console, support, bug reports — while `code` is what picks
   the sentence they read, so the AS rewording an error_description can never silently
   change our copy, and an untranslated server string can never reach the screen. */
export type OidcErrorCode = 'rateLimited' | 'unreachable' | 'unavailable' | 'refused' | 'expired' | 'clock'

export class OidcError extends Error {
  code: OidcErrorCode
  /** Seconds to wait, when the server told us (429). */
  retryAfter?: number
  /** Server time minus this computer's, in seconds, when a 'clock' refusal could measure it. */
  clockOffset?: number
  /** The AS's own error code (`login_required`, `invalid_grant`…) when it sent one — the thing to
   *  branch on; the message is its wording, which may change. */
  oauthError?: string
  constructor(code: OidcErrorCode, message: string, retryAfter?: number) {
    super(message)
    this.name = 'OidcError'
    this.code = code
    this.retryAfter = retryAfter
  }
}

// Server time minus this computer's, in ms. The AS refuses a DPoP proof dated more than 30 s ahead
// of its clock (or 5 min behind), and token expiries are its time, so both read through serverSeconds().
let clockOffsetMs = 0
const serverSeconds = () => Math.floor((Date.now() + clockOffsetMs) / 1000)

/* A day. Nothing that gates a sign-in retry waits longer, so a "wait" bigger than this
   is not a countdown at all — it is an epoch timestamp, which some rate limiters send in
   ratelimit-reset despite the draft specifying delta-seconds. Taken literally that
   renders as "try again in about 29566667 minutes", so treat it as the unusable number
   it is and let the caller fall back to wording with no figure in it. */
const MAX_RETRY_AFTER = 24 * 60 * 60

/* Retry-After is allowed to be either delta-seconds or an HTTP date; permitteer's rate
   limiter also sends ratelimit-reset. Take whichever is present so "try again in N
   minutes" is the server's number rather than a guess — but only when the number is
   one a person could actually act on. */
const retryAfterSeconds = (response: Response): number | undefined => {
  const header = response.headers.get('retry-after') || response.headers.get('ratelimit-reset')
  if (!header) return undefined
  const plausible = (seconds: number) => (seconds >= 0 && seconds <= MAX_RETRY_AFTER ? Math.round(seconds) : undefined)
  const seconds = Number(header)
  if (!Number.isNaN(seconds)) return plausible(seconds)
  const date = Date.parse(header)
  return Number.isNaN(date) ? undefined : plausible((date - Date.now() - clockOffsetMs) / 1000)
}

/* One place that decides what a non-OK response from the AS MEANS, so the token endpoint
   and discovery cannot drift into telling the user different stories about a 429. */
const responseError = (response: Response, detail: string): OidcError => {
  if (response.status === 429) return new OidcError('rateLimited', detail, retryAfterSeconds(response))
  if (response.status >= 500) return new OidcError('unavailable', detail)
  return new OidcError('refused', detail)
}

const randomB64u = (length: number) => toBase64url(crypto.getRandomValues(new Uint8Array(length)))
const decodeJwt = (jwt?: string): any => {
  try {
    return jwt ? JSON.parse(decodeBase64url(jwt.split('.')[1])) : undefined
  } catch {
    return undefined
  }
}

// The payload's exp when the access token is a JWT, else the response's expires_in. A token
// cached with exp 0 is never fresh, and every call would rotate the refresh family to mint again.
const tokenExpiry = (body: { access_token: string; expires_in?: number }): number =>
  decodeJwt(body.access_token)?.exp ?? (body.expires_in ? serverSeconds() + Number(body.expires_in) : 0)

const stored = (): Stored | undefined => {
  try {
    const raw = tokenStore().getItem(TOKENS_KEY)
    return raw ? JSON.parse(raw) : undefined
  } catch {
    return undefined
  }
}

const subOf = (jwt?: string): string | undefined => {
  const sub = decodeJwt(jwt)?.sub
  return typeof sub === 'string' ? sub : undefined
}
/** The browser's DEFAULT account — the one a new tab takes; a support tab's own session. */
const activeSub = (): string | undefined => {
  if (oidcIsSupportTab()) return subOf(stored()?.id_token)
  // An active set an older tab left after the default was set is newer than it (takeInbox makes it the default): a tab
  // bound before it is taken in takes it, as it will be. The default remembers the one it saw (setDefault).
  const chosen = readDefault()
  const left = inboxActive()
  if (left?.refresh_token && markOf(left.refresh_token) !== chosen?.seen) return subOf(left.id_token)
  return chosen?.sub
}
/** The token set `sub` holds: its entry's — or one an older tab left in the legacy keys, not taken in yet, which is the
 *  newer (this bundle never writes them); in a support tab, its own tab-scoped set, which is never filed. */
function tokensFor(sub: string | undefined): Stored | undefined {
  if (!sub) return undefined
  if (oidcIsSupportTab()) return activeSub() === sub ? stored() : undefined
  const entry = readAccount(sub)
  return entry && { refresh_token: entry.refresh_token, id_token: entry.id_token }
}

export const oidcConfigured = () => !!OAUTH_ISSUER || !!shell

/** A session upgrade's page (multi-account contract §1.4): Permitteer's /upgrade, on this page's issuer — the only page an
 *  org's sign-in rule ever sends the person to from here. */
export function oidcUpgradeURL(url: string | undefined): string | undefined {
  const safe = httpsOnly(url)
  if (!safe) return undefined
  try {
    const parsed = new URL(safe)
    if (parsed.pathname.replace(/\/+$/, '') !== '/upgrade') return undefined
    if (!shell && OAUTH_ISSUER && parsed.origin !== new URL(OAUTH_ISSUER).origin) return undefined
    return parsed.toString()
  } catch {
    return undefined
  }
}

/** Where one of this issuer's own pages, opened from here in a tab, comes back to when it is over: this page (or `route`
 *  of it), on the web. Permitteer follows `return` only to the web origin of a redirect URI this app registered; a shell
 *  or the desktop app opens those pages in the system browser instead, and looks again when it is looked at. */
export function oidcReturnHere(route?: string): string | undefined {
  if (shell || browser.isNative) return undefined
  return route ? `${window.location.origin}${window.location.pathname}#${route}` : window.location.href
}

/** Opens a session upgrade in the surface this page signs in with, so the session its cookie names is the one upgraded:
 *  the shell's (auth.upgrade), the system browser from the desktop app (its main process sends every window there), a
 *  tab of this browser on the web. `returned`: the person is back from it (a shell that can tell); otherwise the page
 *  looks again when it is looked at. False: not a page of this issuer's, or nothing opened. */
export async function oidcOpenUpgrade(url: string): Promise<'returned' | 'opened' | false> {
  const target = oidcUpgradeURL(url)
  if (!target) return false
  if (shell) {
    try {
      return (await shell.device.call('auth.upgrade', { url: target })).returned ? 'returned' : 'opened'
    } catch (error: any) {
      if (error?.code === 'cancelled') return false
      // A shell from before upgrades: the system browser, where a desktop shell signs in too.
      if (error?.code !== 'unsupported') console.warn('AUTH: the app did not open the upgrade —', error?.message)
      await windowOpen(target, '_blank', true)
      return 'opened'
    }
  }
  const back = oidcReturnHere()
  const withReturn = new URL(target)
  if (back && !withReturn.searchParams.has('return')) withReturn.searchParams.set('return', back)
  await windowOpen(withReturn.toString(), '_blank')
  return 'opened'
}
const supportLive = (s: Stored | undefined) => !!s?.support && s.support.exp - serverSeconds() > 0
export const oidcSignedIn = () => {
  if (shell) return !!shellActive()
  const s = tabStored()
  return !!s?.refresh_token || supportLive(s)
}
/** This tab was opened by a support launch (its token store is tab-scoped). */
export const oidcIsSupportTab = (): boolean => {
  try {
    return !!sessionStorage.getItem(SUPPORT_FLAG)
  } catch {
    return false
  }
}
/** Read-and-remove a same-tab one-shot; storage that throws reads as absent. */
const takeSession = (key: string): string | undefined => {
  try {
    const value = sessionStorage.getItem(key) || undefined
    sessionStorage.removeItem(key)
    return value
  } catch {
    return undefined
  }
}
/** The launch ticket, ONCE — consumed by the authorize auth.init starts. */
export const oidcTakeSupportTicket = () => takeSession(SUPPORT_TICKET_KEY)
/** Whether this boot is the one a saved-account switch caused, ONCE — so a later reload of the same
 *  window is not mistaken for it. */
export const oidcTakeSwitched = (): boolean => !!takeSession(SWITCHED_KEY)
/** Ends this tab's support state: the tokens it held and the flag that made it a support tab. */
export function oidcEndSupportTab() {
  clearLocal(activeSub())
  try {
    sessionStorage.removeItem(SUPPORT_FLAG)
  } catch {}
}
/** When the support session's token — and with it the session — ends (ms), for the banner. */
export const oidcSupportEndsAt = (): number | undefined => {
  const s = stored()?.support
  return s ? s.exp * 1000 : undefined
}
export const oidcClaims = (): OidcClaims | undefined => {
  if (shell) {
    const a = shellActive()
    return a ? { sub: a.sub, email: a.email, name: a.name } : undefined
  }
  return decodeJwt(tabStored()?.id_token)
}
/** Which sign-in this tab acts on, as one value: its subject and AS session (`sid`), read from its account's entry in
 *  the store this browser's tabs share, so a sign-out of that account anywhere, or a new sign-in of it, changes it — or, under the shell, its active
 *  account and the shell's epoch, which moves on any change of person or grant. Undefined when signed out. */
export const oidcSessionKey = (): string | undefined => {
  if (shell) {
    const a = shellActive()
    return a ? `shell ${a.sub} ${shellEpoch}` : undefined
  }
  const claims = decodeJwt(tabStored()?.id_token)
  return oidcSignedIn() && claims?.sub ? `${claims.sub} ${claims.sid ?? ''}` : undefined
}
/** The signed-in account's id_token, as the AS's own pages take it for `id_token_hint`: it tells a
 *  page opened in the browser WHICH of that browser's accounts is asking, when several are
 *  signed in and another one is active there. None under the shell, which keeps its tokens. */
export const oidcIdToken = (): string | undefined => (shell ? undefined : tabStored()?.id_token)
/** The support-session marker: permitteer stamps `act` (the OPERATOR acting as this
 *  subject) into every token of an impersonated session, the id_token included — the
 *  app-readable artifact. Null on an ordinary session. */
export const oidcActor = (): { sub: string } | null => (shell ? null : decodeJwt(tabStored()?.id_token)?.act ?? null)

/** The AS's authorization endpoint, from the configured issuer's discovery (fetched once, then cached). Rejects when
 *  discovery cannot be had. */
export const oidcAuthorizationEndpoint = async (): Promise<string> => (await discover()).authorization_endpoint

/* THE ACCOUNT THIS TAB IS. Every tab of a browser shares one token store and any of them can switch its default to
   another account, so a tab does not act as "whoever is active": it is bound to ONE account for as long as it lives, and
   every token, claim and sign-out here is that account's (tabStored). The binding is kept in the tab's sessionStorage,
   so a reload keeps it, and in a plain browser on the address too (#/u/<key>/, oidcTabBasename), so a link opened in a
   new tab or kept as a bookmark comes back as the same account.

   A tab with no binding takes the browser's default — the account used last — the first time it is asked. One that
   signed itself out is bound to nobody (TAB_NONE) until a sign-in in it completes, so a reload never brings in another
   account by itself. One whose account was signed out elsewhere stays bound to it, signed out (oidcTabAccountGone):
   it says so and never quietly becomes someone else. Under the shell the shell's account is the page's; a support tab is
   its own tab-scoped session. */
const TAB_SUBJECT_KEY = 'oidc.tabSubject'
const TAB_EMAIL_KEY = 'oidc.tabEmail'
const TAB_NONE = '-'
let memoryTab: string | undefined
// Where sessionStorage refuses a write, the binding lives in memory for this page — and is the one read, over whatever
// the storage still holds from before; a write that goes through again clears it.
const readTab = (): string | undefined => {
  if (memoryTab) return memoryTab
  try {
    return sessionStorage.getItem(TAB_SUBJECT_KEY) || undefined
  } catch {
    return undefined
  }
}
/** `quiet`: the binding a tab takes by itself (tabSub) — it acted as that account already, so nothing changes to say. */
function bindTab(sub: string | undefined, quiet = false): void {
  try {
    if (sub) {
      sessionStorage.setItem(TAB_SUBJECT_KEY, sub)
      const email = decodeJwt(tokensFor(sub)?.id_token)?.email ?? readAccount(sub)?.email
      if (email) sessionStorage.setItem(TAB_EMAIL_KEY, email)
      else sessionStorage.removeItem(TAB_EMAIL_KEY)
    } else {
      sessionStorage.setItem(TAB_SUBJECT_KEY, TAB_NONE)
      sessionStorage.removeItem(TAB_EMAIL_KEY)
    }
    memoryTab = undefined
  } catch {
    memoryTab = sub ?? TAB_NONE
  }
  syncTabHash()
  if (!quiet) registryChanged()
}
/** The account this tab acts as; undefined when it is bound to nobody or nobody is signed in. */
function tabSub(): string | undefined {
  if (shell) return shellActive()?.sub
  if (oidcIsSupportTab()) return activeSub()
  const bound = readTab()
  if (bound) return bound === TAB_NONE ? undefined : bound
  const fallback = activeSub()
  if (fallback) bindTab(fallback, true)
  return fallback
}
/** This tab's token set: its account's, or the support tab's own. */
const tabStored = (): Stored | undefined => (oidcIsSupportTab() ? stored() : tokensFor(tabSub()))

/** The subject this tab acts as (see above). */
export const oidcTabSubject = (): string | undefined => tabSub()
/** Binds this tab to `sub`, the account whose token loaded its user; undefined: to nobody, as after its own sign-out. */
export function oidcSetTabSubject(sub: string | undefined): void {
  if (shell || oidcIsSupportTab() || (sub ?? TAB_NONE) === readTab()) return
  bindTab(sub)
}
/** The account this tab is bound to, when it is no longer signed in on this browser — signed out in another tab, or its
 *  sign-in ended: its address, for saying so. Undefined while it is signed in, and for a tab bound to nobody. */
export function oidcTabAccountGone(): string | undefined {
  if (shell || oidcIsSupportTab()) return undefined
  const bound = readTab()
  if (!bound || bound === TAB_NONE || tokensFor(bound)?.refresh_token) return undefined
  try {
    return sessionStorage.getItem(TAB_EMAIL_KEY) || bound
  } catch {
    return bound
  }
}

/* THE ACCOUNT ON THE ADDRESS (#/u/<key>/…): the hash router's basename (main.tsx), in a plain browser only — the
   desktop app and a phone have one window, and under a shell the page is single-account. The key is the account's,
   derived from its subject: opaque, short, and the same in every tab and on every visit. */
// A support tab's session is tab-scoped and no saved account: no key of one goes on its address. Nor on a page the
// desktop app's local backend serves: its agent is one account's, and a switch must release it first
// (models/auth activateAccount), which a link followed on the address would not.
const urlKeys = (): boolean => !EMBEDDED && !browser?.isNative && !browser?.hasBackend && !shell && !oidcIsSupportTab()
/** A short, stable key for `sub`: two FNV-1a hashes, in base 36. */
export function oidcAccountKey(sub: string): string {
  const fnv = (seed: number) => {
    let h = seed
    for (let i = 0; i < sub.length; i++) h = Math.imul(h ^ sub.charCodeAt(i), 0x01000193)
    return (h >>> 0).toString(36)
  }
  return fnv(0x811c9dc5) + fnv(0x2f9be6a1)
}
const KEYED = /^#\/u\/([0-9a-z]{1,16})(?=\/|$)/
/** The basename of this tab's routes: /u/<its account's key>, or '' with none (or no address keys here). */
export function oidcTabBasename(): string {
  const sub = urlKeys() ? tabSub() : undefined
  return sub ? `/u/${oidcAccountKey(sub)}` : ''
}
/** The address made to carry this tab's account: its key put on, or a stale one taken off. */
function syncTabHash(): void {
  if (!urlKeys()) return
  const hash = window.location.hash || '#/'
  const rest = hash.replace(KEYED, '').replace(/^#/, '') || '/'
  const want = `#${oidcTabBasename()}${rest.startsWith('/') ? rest : `/${rest}`}`
  if (want !== hash) window.history.replaceState(window.history.state, '', want)
}
/** An address with a key no account here has: opened as this tab's account instead, once said (oidcTakeUnknownLink). */
let unknownLink = false
export const oidcTakeUnknownLink = (): boolean => {
  const was = unknownLink
  unknownLink = false
  return was
}
/** At boot, before the router reads the address: a key on it binds this tab to that account; then the address is made
 *  to carry the tab's account. */
export function oidcBootTab(): void {
  if (EMBEDDED) return
  // A chat popout acts as the account of the tab that opened it (services/chatPopout).
  // One whose account is no longer saved here acts as no one: never as the browser's default in its place.
  if (isChatPopout && popoutAccountKey) bindTab(accountByKey(popoutAccountKey), true)
  if (!urlKeys()) return
  const key = KEYED.exec(window.location.hash)?.[1]
  if (key) {
    const sub = accountByKey(key)
    if (sub) bindTab(sub)
    else unknownLink = true
  }
  syncTabHash()
}
/** The saved account whose key is `key`. */
const accountByKey = (key: string): string | undefined =>
  listAccounts().find(([s, e]) => e.refresh_token && oidcAccountKey(s) === key)?.[0]
/** This tab's account's key, for a window it opens (the chat popout); undefined with none. */
export const oidcTabAccountKey = (): string | undefined => {
  const sub = tabSub()
  return sub ? oidcAccountKey(sub) : undefined
}
/** The key the persisted app state is kept under for this tab's account (store.ts): one cache per account; under a
 *  shell, whose page is single-account, the one 'app'; null in a browser tab bound to no account, which keeps none. */
export const oidcCacheKey = (): string | null => {
  if (shell) return 'app'
  const key = oidcTabAccountKey()
  return key ? `app:${key}` : null
}
/** Follows the address: a key put on it in this tab — a link pasted, or opened here — for an account other than the
 *  tab's reloads the page, which binds the tab to it (oidcBootTab) and starts every model as that account; an address
 *  with no key gets the tab's. */
export function oidcFollowAddress(): void {
  if (!urlKeys()) return
  window.addEventListener('hashchange', () => {
    const key = KEYED.exec(window.location.hash)?.[1]
    const sub = tabSub()
    if (key && key !== (sub && oidcAccountKey(sub))) return oidcShellHooks.reload()
    // A link without a key (an older one, a raw href) followed here: the address takes this tab's back.
    if (!key) syncTabHash()
  })
}
/** A path of the app as a link from this tab (a raw href, a new window): with its account on it. */
export const oidcAppHref = (path: string): string => `#${oidcTabBasename()}${path.startsWith('/') ? path : `/${path}`}`

/** The subject of the access token in an Authorization header (`DPoP …` or `Bearer …`): whose credential a request
 *  actually carried. */
export const oidcTokenSubject = (authorization?: string): string | undefined => {
  const sub = decodeJwt(authorization?.replace(/^(DPoP|Bearer)\s+/i, ''))?.sub
  return typeof sub === 'string' ? sub : undefined
}

async function discover() {
  if (discovery) return discovery
  let response: Response
  try {
    response = await fetch(`${OAUTH_ISSUER}/.well-known/openid-configuration`)
  } catch (error: any) {
    // fetch only rejects when the request never got an answer: offline, DNS, TLS, CORS.
    throw new OidcError('unreachable', `discovery unreachable: ${error?.message || 'network error'}`)
  }
  if (!response.ok) throw responseError(response, `discovery failed: ${response.status}`)
  discovery = await response.json()
  return discovery!
}

// A native shell comes back through its private-use scheme, which the registry lists for the
// desktop client; on web the page's own /authCallback is the registered one. A desktop whose deep
// links are off has no scheme to come back through, so its server names the loopback one it answers.
async function redirectUri(): Promise<string> {
  if (!browser.isNative) return window.location.origin + '/authCallback'
  const loopback =
    browser.isElectron &&
    (await fetch('/authRedirect', { signal: timeoutSignal(2000) })
      .then(response => response.json())
      .then(
        body => body?.redirectUri,
        () => undefined
      ))
  return loopback || PROTOCOL + 'authCallback'
}

/** What this build asks for, per audience. ONE source of truth: the authorize request is
 *  built from it AND the boot check measures tokens against it, so a slice added in a deploy
 *  cannot end up requested-but-never-checked (or checked-but-never-requested).
 *  `permitteer_account` is the AS's own account API: Connected Apps (plan D6), and the Security
 *  page's password and sign-in factors (permitteer docs/unified-idp.md). The graphql audience
 *  stays pure scope-`full` and carries no details, so it is not listed here. */
// The MCP detail-type NAME is the resource's to declare, not this bundle's to pin: it is
// DISCOVERED from the MCP PRM (RFC 9728 — authorization_details_types_supported and the rich
// catalog), cached in the token store so sync callers read the last-known value, and refreshed
// before every authorize. A pinned copy is exactly what broke on 2026-08-31: the AS retired
// remoteit_mcp_dev for the stage-stable remoteit_mcp, the pinned request stopped resolving, and
// the agent lane died with "needs permissions" / reauth loops. The SHAPE stays local on
// purpose — the device-only action subset and the `actor` marker are this app's declaration
// (deliberately narrower than the advertisement); only the name rides discovery. A discovered
// RENAME flips declarationFingerprint(), so the existing stale-grant path heals it with one
// silent re-authorize instead of an error screen.
const MCP_TYPE_KEY = 'r3.oauth.mcpDetailType'
let mcpTypeMemo: string | undefined
function mcpDetailType(): string {
  if (mcpTypeMemo) return mcpTypeMemo
  try {
    const stored = tokenStore().getItem(MCP_TYPE_KEY)
    if (stored) return (mcpTypeMemo = stored)
  } catch {
    /* fall through */
  }
  return OAUTH_MCP_DETAIL
}
/* AbortSignal.timeout, by hand where the static is missing (older mobile WebViews). The bound
   below is not optional — dropping it would let a half-open endpoint block sign-in — and a
   throw from the missing static would skip the fetch altogether, leaving a renamed detail type
   undiscovered exactly where this lookup exists to discover it. */
const timeoutSignal = (ms: number): AbortSignal => {
  if (typeof AbortSignal?.timeout === 'function') return AbortSignal.timeout(ms)
  const controller = new AbortController()
  setTimeout(() => controller.abort(), ms)
  return controller.signal
}
// The boot warm-up (mcpDetailReady) and the authorize that follows it seconds later asked for the
// same document twice, and every authorize waited on the fetch (up to its bound) before leaving.
let mcpRefreshedAt = 0
const MCP_REFRESH_TTL_MS = 60_000
async function refreshMcpDetailType(): Promise<string> {
  if (Date.now() - mcpRefreshedAt < MCP_REFRESH_TTL_MS) return mcpDetailType()
  try {
    const r = new URL(OAUTH_MCP_RESOURCE)
    const prm = `${r.origin}/.well-known/oauth-protected-resource${r.pathname}`
    // BOUND it: this optional agent-metadata lookup sits on the sign-in / account-switch /
    // grant-heal path, so a slow or half-open MCP endpoint must not block authentication. On
    // timeout the fetch aborts, the catch fires, and the cached/fallback name (mcpDetailType())
    // stands — the AS being healthy is enough to sign in.
    const doc = (await (await fetch(prm, { signal: timeoutSignal(4000) })).json()) as {
      authorization_details_types_supported?: string[]
      authorization_details_types?: Array<{ type?: string; risk_class?: string }>
    }
    const rich = doc.authorization_details_types ?? []
    const names = doc.authorization_details_types_supported ?? []
    // The standard (non-org) grant type: the rich catalog says so directly; a names-only
    // document falls back to the naming convention the registry has always used.
    const picked =
      rich.find(t => t.risk_class === 'standard' && typeof t.type === 'string')?.type ??
      names.find(n => !n.endsWith('_org'))
    if (picked) {
      mcpTypeMemo = picked
      mcpRefreshedAt = Date.now()
      try {
        tokenStore().setItem(MCP_TYPE_KEY, picked)
      } catch {
        /* best effort */
      }
    }
  } catch {
    /* offline or blocked — the last-known (or fallback) name stands */
  }
  return mcpDetailType()
}
// Warm the cache off the boot path so oidcGrantStale() compares against fresh truth early — and
// let the boot freshness check WAIT for it (oidcMcpDetailReady). Fire-and-forget alone had a hole
// on the first load after a rename: healGrant() ran before this resolved, compared against the
// cached (renamed-away) type, called the grant current, and the discovery that followed updated
// only the cache — nothing re-ran the heal, so agent authorization stayed broken until a reload.
// Bounded (the fetch times out) and never rejects, so awaiting it costs at most that bound once.
// Not in an embedded build: its shell holds the grant, and the agent's slice is not this page's to declare.
const mcpDetailReady: Promise<string> = EMBEDDED ? Promise.resolve(mcpDetailType()) : refreshMcpDetailType()
export const oidcMcpDetailReady = (): Promise<string> => mcpDetailReady

const declared = (): Array<{
  resource: string
  type: string
  actions: string[]
  actor?: string
  locations?: string[]
}> => [
  // accounts.read: the OTHER accounts signed in on this browser, served by the account API from
  // this token's session — first-party apps only (permitteer docs/browser-accounts.md).
  // devices.write: "Sign out everywhere" (SecurityPage) — every session of the account, this
  // one included, ended in one call at the AS (permitteer docs/remoteit-desktop-login.md 4e).
  // credentials.*: the password the AS holds; elevation.*: the factors that prove it's you and the
  // proof itself — first-party apps only (permitteer docs/as-elevation.md).
  // profile.write: the account's picture, uploaded from the Profile page (permitteer
  // docs/INTEGRATION.md "Avatars").
  {
    resource: OAUTH_ACCOUNT_RESOURCE,
    type: 'permitteer_account',
    actions: [
      'apps.read',
      'apps.write',
      'accounts.read',
      'devices.write',
      'credentials.read',
      'credentials.write',
      'profile.write',
      'elevation.read',
      'elevation.write',
      // joins.*: the Joined accounts page (services/joins.ts) lists and ends joins through the account API
      // (permitteer contract §1.6), which refuses a token without them.
      'joins.read',
      'joins.write',
    ],
  },
  // The AI agent's slice (remoteit-ai-agent.md D5): the stage's MCP detail, delegated
  // ONWARD to the agent service — `actor` is what stamps may_act into this session's
  // tokens, which is the exchange's precondition. The slice partitions from any plain
  // request of the same type, and the grant row it mints is the revocable object the
  // account console shows.
  // `locations` names WHICH resource's type this is (RFC 9396): the stage-stable name is
  // shared across every stage's MCP resource, and the actor's registered edge may cover more
  // than one (dev also acts toward evan) — the AS fails closed on that ambiguity by design.
  {
    resource: OAUTH_MCP_RESOURCE,
    type: mcpDetailType(),
    locations: [OAUTH_MCP_RESOURCE],
    actions: ['device:read', 'device:write', 'device:connect', 'device:execute'],
    actor: OAUTH_AGENT_ACTOR,
  },
]

/** A stable fingerprint of what this build asks for. Order-insensitive, so reshuffling the
 *  list is not a change; adding, dropping or renaming an action is. */
const declarationFingerprint = () =>
  declared()
    .map(d => `${d.resource}=${d.type}:${[...d.actions].sort().join(',')}${d.actor ? `@${d.actor}` : ''}`)
    .sort()
    .join('|')

/** Does the standing grant predate what this build asks for? A deploy that adds a slice
 *  leaves already-signed-in installs short: their grant was written from the OLD request, and
 *  no refresh can widen it — refresh re-reads the grant, it never adds to it. Only a fresh
 *  authorize merges the new slice in, silently for a skipConsent first-party client.
 *
 *  Answered from a fingerprint stamped at the last completed authorize — the one moment we
 *  know the grant was written from a particular declaration — so the check costs nothing and
 *  cannot mistake a network problem for a missing permission. It is a CLAIM rather than
 *  proof, which is acceptable only because being wrong costs one silent re-authorize: an
 *  install with no stamp (cleared storage, or signed in before this existed) heals once and
 *  then matches. What it deliberately cannot see is a grant narrowed on the server. */
export function oidcGrantStale(sub: string | undefined): boolean {
  if (shell) return false // the shell's grant, written from the shell's own request
  try {
    const stamped = oidcIsSupportTab() ? tokenStore().getItem(DECLARATION_KEY) : sub && readAccount(sub)?.declaration
    return stamped !== declarationFingerprint()
  } catch {
    return false
  }
}

/** A window that must never leave for the AS on its own account. The chat POPOUT is a helper of
 *  the main window, which owns the session. A SUPPORT tab holds an operator's acted session, and
 *  any authorize but the ticketed launch would sign the operator in as THEMSELVES and quietly turn
 *  the support view into their own account. Enforced where every authorize starts, so no lane —
 *  boot, heal, recover, activate, a button — needs a guard of its own. */
export const oidcLeaveRefused = (): boolean => isChatPopout || oidcIsSupportTab()

/** Leave for the AS. `auto` names an authorize nobody clicked for (see the ledger above). Resolves
 *  false, without leaving, when that reason has been spent or this window may not leave; and false
 *  after leaving for the AS's plain sign-up page when it can't take `prompt=create`. */
export async function oidcStart(
  opts: {
    prompt?: 'login' | 'select_account' | 'none' | 'create'
    loginHint?: string
    idpHint?: string
    supportTicket?: string
    auto?: string
    expect?: string
  } = {}
): Promise<boolean> {
  if (oidcLeaveRefused() && !opts.supportTicket) {
    console.warn('OIDC: this window does not sign in on its own account')
    return false
  }
  if (opts.auto && !spendAutoStart(opts.auto)) {
    console.warn(`OIDC: automatic sign-in (${opts.auto}) already attempted this session — not retrying`)
    return false
  }
  if (shell) return shellSignIn(shell, opts)
  // The authorize is the moment the name must be RIGHT (a stale one mints a grant the
  // exchange can't use) — resolve it fresh, falling back to last-known on failure.
  // An AS without prompt=create treats it as a plain sign-in and silently resumes whoever its
  // cookie remembers; its own sign-up page is the honest fallback.
  if (opts.prompt === 'create' && !(await discover()).prompt_values_supported?.includes('create')) {
    await leaveTo(`${OAUTH_ISSUER}/signup`)
    return false
  }
  const [d, , redirect] = await Promise.all([discover(), refreshMcpDetailType(), redirectUri()])
  const verifier = randomB64u(48)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const flow: Flow = {
    verifier,
    state: randomB64u(16),
    nonce: randomB64u(16),
    redirectUri: redirect,
    issuer: OAUTH_ISSUER,
    auto: opts.auto,
    route: appRoute(window.location.hash.replace(KEYED, '#').slice(1)),
    sub: tabSub(),
    expect: opts.expect,
    unknownLink: unknownLink || undefined,
  }
  const url = new URL(d.authorization_endpoint)
  const params: { [key: string]: string } = {
    client_id: OAUTH_CLIENT_ID,
    redirect_uri: flow.redirectUri,
    response_type: 'code',
    code_challenge: toBase64url(digest),
    code_challenge_method: 'S256',
    // `profile` rides for the account menus: name + the IdP avatar (the AS stamps the
    // session's picture into the id_token under profile — https-only, its one guard).
    scope: 'openid email profile full',
    // First-party clients declare their own details (no consent screen — skipConsent):
    // the account-API token minted later via refresh carries its slice, gating Connected Apps and
    // the Security page; the graphql audience stays pure scope-`full` (an uncovered resource
    // yields audience-only tokens).
    authorization_details: JSON.stringify(
      declared().map(d => ({
        type: d.type,
        actions: d.actions,
        ...(d.locations ? { locations: d.locations } : {}),
        ...(d.actor ? { actor: d.actor } : {}),
      }))
    ),
    state: flow.state,
    nonce: flow.nonce,
    // The language this app is showing: the sign-in renders in it, and — because the app
    // asked rather than the AS guessing from Accept-Language — offers no language picker.
    ui_locales: i18n.resolvedLanguage ?? i18n.language,
  }
  // Naming WHO is signing in turns a step-up into "confirm it's you" rather than an account
  // chooser — without it, prompt=login lands on the picker and choosing your own account
  // simply returns you to the same page, which reads as a loop.
  if (opts.loginHint) params.login_hint = opts.loginHint
  // Opens the AS straight on that provider (e.g. Google) instead of its own sign-in page.
  if (opts.idpHint) params.idp_hint = opts.idpHint
  // A support launch: the one-time ticket binds THIS authorize to the operator's support session.
  if (opts.supportTicket) params.support_ticket = opts.supportTicket
  if (opts.prompt) {
    params.prompt = opts.prompt
  }
  for (const key in params) url.searchParams.set(key, params[key])
  rememberFlow(flow, url.toString())
  await leaveTo(url.toString())
  return true
}

/** Sends the person back to this tab's outstanding authorize, for a browser tab that was lost or
 *  never opened. Resolves false when no flow is outstanding. */
export async function oidcReopen(): Promise<boolean> {
  const authorizeUrl = ownFlow()?.authorizeUrl
  if (!authorizeUrl) return false
  await leaveTo(authorizeUrl)
  return true
}

/* A BOOT THAT COMPLETES A SIGN-IN learns its account only once the exchange is in: what waits on the tab's account
   (the persisted cache, store.ts) waits on this, which the boot's completion settles however it ends. Bounded, so a
   boot that never gets that far is not held. */
/** Resolves true once the tab's account is known; false when the wait ran out first, and the account is not known. */
/* Known once boot has decided who signs in for the page — the shell, or this page (oidcUseShell) — and, on a boot that
   completes a sign-in, once its exchange is in. */
let tabSettled: () => void = () => {}
let shellDecided: () => void = () => {}
const tabReady: Promise<boolean> = (() => {
  const query = new URLSearchParams(window.location.search)
  const callback = query.has('state') && (query.has('code') || query.has('error'))
  const decided = new Promise<void>(resolve => (shellDecided = resolve))
  const signedIn = callback ? new Promise<void>(resolve => (tabSettled = resolve)) : Promise.resolve()
  return Promise.race([
    Promise.all([decided, signedIn]).then(() => true),
    new Promise<boolean>(resolve => setTimeout(() => resolve(false), TAB_READY_MS)),
  ])
})()
export const oidcTabReady = (): Promise<boolean> => tabReady

/** Callback completion: when `search` (the boot URL's, or a desktop deep link handed to a live
 * window) carries ?code&state, finish the exchange and clean the URL. Returns claims, or
 * undefined when it isn't a callback, is a stale one over a stored session, or `admit` refused
 * the account (its tokens are then revoked, never stored). Throws on a failed/denied flow. */
export async function oidcCompleteFromUrl(
  search?: string,
  admit?: (claims: OidcClaims | undefined) => Promise<boolean>
): Promise<OidcClaims | undefined> {
  try {
    return await completeFromUrl(search, admit)
  } finally {
    if (search === undefined) tabSettled()
  }
}
async function completeFromUrl(
  search?: string,
  admit?: (claims: OidcClaims | undefined) => Promise<boolean>
): Promise<OidcClaims | undefined> {
  if (shell) return undefined
  const query = new URLSearchParams(search ?? window.location.search)
  const state = query.get('state')
  if (!state || !(query.get('code') || query.get('error'))) return undefined

  const flow = findFlow(state)
  // Only the boot URL carries the callback; a live window's own URL (and its router's history state) is not ours.
  if (search === undefined) cleanUrl()
  // A stage switch reloads the app onto another login server while a sign-in begun on the old one can
  // still finish in the browser; this server refuses that code (seen on iOS, 2026-10-16).
  if (flow?.issuer && flow.issuer !== OAUTH_ISSUER) {
    dropFlow(state)
    console.warn('OIDC: ignoring a sign-in callback from another login server', flow.issuer)
    return undefined
  }
  if (!flow) {
    // A second browser tab finishing a flow the first already completed (Open browser again) lands
    // here; with that session stored the callback is stale, and failing it showed the sign-in screen.
    if (oidcSignedIn()) {
      console.warn('OIDC: ignoring a sign-in callback whose flow already completed')
      return undefined
    }
    throw new OidcError('expired', 'Sign-in state mismatch')
  }
  // The route goes back however the sign-in ends: a refused or failed one leaves the person on it, so the sign-in
  // screen's "Try again" carries it into the next flow. Another account arriving (the add-account path) starts at the
  // app's start instead, as activating a saved one does — the route was the previous account's. A live window that
  // completes a deep link in place never left its route, so only the boot URL's callback puts one back.
  let route = search === undefined ? flow.route : undefined
  // Dropped only once the exchange settles: a second tab's deep link can reload a window that is
  // not signed in mid-request, and its callback needs the flow the interrupted one never finished with.
  try {
    const done = await exchangeCallback(flow, query, admit)
    if (done?.previousSub && done.claims?.sub && done.claims.sub !== done.previousSub) route = undefined
    return done?.claims
  } finally {
    dropFlow(state)
    returnToRoute(route)
  }
}

/** The callback's code exchanged for this flow's tokens, stored, with whose session was active before; undefined when
 *  `admit` refused the account; a refusal or failure thrown. */
async function exchangeCallback(
  flow: Flow,
  query: URLSearchParams,
  admit?: (claims: OidcClaims | undefined) => Promise<boolean>
): Promise<{ claims: OidcClaims | undefined; previousSub?: string } | undefined> {
  const error = query.get('error')
  if (error) {
    const refused = new OidcError('refused', query.get('error_description') || error)
    refused.oauthError = error
    throw refused
  }

  const body = await tokenRequest({
    grant_type: 'authorization_code',
    code: query.get('code') || '',
    code_verifier: flow.verifier,
    redirect_uri: flow.redirectUri,
    resource: OAUTH_GRAPHQL_RESOURCE,
  })
  const claims = decodeJwt(body.id_token)
  if (claims?.nonce !== flow.nonce) throw new OidcError('expired', 'Sign-in nonce mismatch')
  if (flow.expect && claims?.sub !== flow.expect) {
    if (body.refresh_token) revoke(body.refresh_token)
    const other = new OidcError('refused', 'Signed in as another account')
    other.oauthError = 'account_mismatch'
    throw other
  }
  if (admit) {
    let admitted = false
    try {
      admitted = await admit(claims)
    } finally {
      // Refused or thrown alike: tokens that will never be stored must not stay live.
      if (!admitted && body.refresh_token) revoke(body.refresh_token)
    }
    if (!admitted) return undefined
  }
  // Sub-aware handover: an account signing in again replaces ITS OWN family (the old refresh token
  // is revoked — dead weight), wherever it sat in the registry, active or not; a DIFFERENT account
  // arriving is the add-account path, and every other account's set is a LIVING saved session that
  // must absolutely not be revoked here.
  // Who the tab that started this was: the flow says (a callback can land in another tab — the email-link case), else
  // this tab.
  const previousSub = flow.sub ?? tabSub()

  if (claims?.act) {
    // A SUPPORT session (docs/desktop-support.md): the AS mints no refresh token, and the access
    // token lives exactly as long as the session — so it is stored (tab-scoped) and used until
    // it expires; that expiry IS the end of the support session. Never filed as an account.
    tokenStore().setItem(
      TOKENS_KEY,
      JSON.stringify({
        id_token: body.id_token,
        support: { access_token: body.access_token, exp: tokenExpiry(body), type: body.token_type },
      })
    )
    tokenStore().setItem(DECLARATION_KEY, declarationFingerprint())
  } else if (claims?.sub) {
    // Its set is filed — stamped with this build's declaration: the authorize that just completed asked for DECLARED,
    // and a skipConsent first-party grant is merged from exactly that, so the grant now covers this build. Another
    // account arriving (a sign-in, a switch) becomes the browser's default for new tabs; the same account signing in
    // again (a grant heal, a step-up, a recovery) leaves the default where it is, unless there is none. Under the
    // refresh lock, like every write of a token here (withRefreshLock).
    const sub = claims.sub
    await withRefreshLock(async () => {
      takeInbox()
      // The family this account held is revoked only once the new one is stored: a write the storage refuses leaves
      // the working sign-in as it was, and the new family, which nothing holds, is revoked instead.
      const replaced = tokensFor(sub)?.refresh_token
      if (!saveTokens(sub, { refresh_token: body.refresh_token, id_token: body.id_token }, declarationFingerprint())) {
        if (body.refresh_token) revoke(body.refresh_token)
        throw new OidcError('unavailable', 'This browser could not store the sign-in (its storage is full)')
      }
      if (replaced && replaced !== body.refresh_token) revoke(replaced)
      if (previousSub !== sub || !activeSub()) setDefault(sub)
    })
    bindTab(sub)
    if (flow.unknownLink) unknownLink = true
  } else {
    if (body.refresh_token) revoke(body.refresh_token)
    throw new OidcError('refused', 'The sign-in named no account')
  }
  clearActivationHint()
  access[OAUTH_GRAPHQL_RESOURCE] = { token: body.access_token, exp: tokenExpiry(body), type: body.token_type }
  return { claims, previousSub }
}

function revoke(refreshToken: string) {
  fetch(`${OAUTH_ISSUER}/revoke`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: refreshToken, token_type_hint: 'refresh_token', client_id: OAUTH_CLIENT_ID }),
  }).catch(() => {})
}

/** Current access token for `resource` ('' when signed out). Mints are SERIALIZED, not
 * shared: the rotating single-use refresh makes a concurrent second refresh a token
 * REUSE, which revokes the whole family — but a single shared promise handed a queued
 * caller whichever audience happened to be minting, so an agent-audience token would go
 * out to the account API and come back 401. Queue instead, and re-read the cache after
 * the wait so N callers for one audience still cost one refresh. */
export async function oidcAccessToken(resource: string = OAUTH_GRAPHQL_RESOURCE): Promise<string> {
  if (shell) return shellAccessToken(shell, resource)
  // A support session's token IS the session: served until it expires (a reload restores it from
  // the tab store), never refreshed, and '' — the end — once it is gone. Other audiences have
  // nothing to mint from; their features fail closed, as writes do under `act`.
  const s = stored()
  if (s?.support) {
    if (resource !== OAUTH_GRAPHQL_RESOURCE || !supportLive(s)) return ''
    // Cached with its scheme: authHeaders reads the type from here, and a reloaded tab
    // that served the bound token without it presented it as Bearer — which is refused.
    access[resource] = { token: s.support.access_token, exp: s.support.exp, type: s.support.type }
    return s.support.access_token
  }
  const fresh = () => {
    const cached = access[resource]
    return cached && cached.exp - serverSeconds() > 30 ? cached.token : undefined
  }
  const hit = fresh()
  if (hit) return hit
  const sub = tabSub()
  const next = minting.then(() => fresh() ?? refresh(sub, resource))
  minting = next.catch(() => {})
  return next
}

// CROSS-TAB single-flight. The `minting` queue above stops a tab racing itself, but the refresh
// token lives in localStorage and every tab of this origin shares it — so two tabs redeem the SAME
// token, the AS sees a double-spend and answers as theft: the family is revoked and the person is
// mailed "A sign-in was ended as a precaution". Not hypothetical — dev logged two reuse_detected
// events 4ms apart on one session/client (2026-09-04), and the AS is right to do it: treating a
// race more leniently than a replay would make racing the way to evade detection.
//
// The lock makes the redeem exclusive; the RE-READ is what makes it correct. refreshOnce reads the
// stored token AFTER the lock is held, so a tab that waited redeems the successor the winner just
// wrote instead of the token it saw before waiting — which would be the very double-spend this
// exists to prevent. Costs the waiter one extra rotation; costs nobody an alarm.
//
// Bounded wait, because tokenRequest has no timeout: a hung fetch holds the lock, and without a
// bound that would stall EVERY tab where today it stalls only the one. On timeout we proceed
// unlocked — which is exactly today's behaviour, so the fallback can only be as bad as the status
// quo, never worse. Same for an environment without Web Locks (older webviews, non-secure
// contexts): run unlocked rather than not at all.
const REFRESH_LOCK = 'oidc.refresh'
const REFRESH_LOCK_WAIT_MS = 10_000

/** `run` under the cross-tab lock every token write takes (see above); unlocked where there are no Web Locks, or once the
 *  bounded wait runs out — as before the lock existed, never worse. */
async function withRefreshLock<T>(run: () => Promise<T>): Promise<T> {
  const locks = (navigator as { locks?: { request: Function } } | undefined)?.locks
  if (!locks?.request) return run()
  try {
    return await locks.request(REFRESH_LOCK, { signal: timeoutSignal(REFRESH_LOCK_WAIT_MS) }, run)
  } catch (error: any) {
    // Only the WAIT aborts here — refreshOnce swallows its own failures and returns ''. Waiting
    // longer than the bound means some tab is wedged mid-refresh; go ahead unlocked rather than
    // leave this tab unable to call anything.
    if (error?.name !== 'AbortError' && error?.name !== 'TimeoutError') throw error
    console.warn('OIDC REFRESH LOCK: proceeding unlocked —', error?.name || error?.message)
    return run()
  }
}
const refresh = (sub: string | undefined, resource: string): Promise<string> =>
  withRefreshLock(() => refreshOnce(sub, resource))

/** One rotation of `sub`'s refresh token, read from the registry INSIDE the lock (see above). The successor is saved
 *  onto `sub`'s own entry whoever is active by the time it lands, and only while that entry still holds the token it
 *  replaces: a sign-out that landed mid-flight left nothing to save onto, and an entry already moved on was rotated by
 *  someone else. The access token is handed out only while `sub` is still this tab's account. */
async function refreshOnce(sub: string | undefined, resource: string): Promise<string> {
  takeInbox()
  // Only a token this bundle holds — one taken in, under its own key — is redeemed: its successor has a place to be
  // written. One still left in the old keys (its copy refused) is not spent from there.
  const own = () => (sub ? parseJson<Stored>(getItem(ACCOUNT_PREFIX + sub)) : undefined)
  const current = own()
  if (!sub || !current?.refresh_token) return ''
  const holds = () => own()?.refresh_token === current.refresh_token
  try {
    const body = await tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: current.refresh_token,
      resource,
    })
    if (!holds()) return ''
    const saved = saveTokens(sub, {
      refresh_token: body.refresh_token || current.refresh_token,
      id_token: body.id_token || current.id_token,
    })
    if (!saved) {
      // The successor could not be written (storage full): what is stored is now spent, and redeeming it would end the
      // sign-in. It goes, and the account with it here; the sign-in itself stays alive at the sign-in service.
      console.error('OIDC REFRESH: the new refresh token could not be stored — signing this account out here')
      clearLocal(sub)
      return ''
    }
    if (tabSub() !== sub) return ''
    access[resource] = { token: body.access_token, exp: tokenExpiry(body), type: body.token_type }
    return body.access_token
  } catch (error: any) {
    console.error('OIDC REFRESH FAILED', error?.message)
    // Answered only for the set that was refused: an entry that moved on mid-flight (signed out, rotated) is not this
    // refusal's to end.
    if (error?.oauthError === 'invalid_grant' && holds()) {
      // The AS tells a STALE COPY apart from a dead grant: "…this copy is stale and the session was
      // not ended" means the family rotated on without this tab (a response lost to a navigation,
      // another tab) and the successor is spent too — this store holds nothing newer, but the AS
      // session is alive. Recover on it the way a just-activated account does (models/auth init):
      // ONE silent round, prompt=none + login_hint naming THIS account so a multi-account browser
      // gets the same person back rather than whichever member the AS has active. One-shot: a
      // second stale refusal for the same account within a minute means the silent round came
      // back refused (the AS cookie is gone while the tokens lingered), and that is a sign-out.
      // Only for the active account: the round leaves this page, which is showing that one.
      const email = decodeJwt(current.id_token)?.email
      if (/session was not ended/.test(String(error?.message)) && email && tabSub() === sub) {
        if (await oidcStart({ prompt: 'none', loginHint: email, auto: `recover:${email}` })) return ''
      }
      // A dead grant (revoked / expired session / family revoked on reuse) ends that account's session here;
      // transient network errors keep it and the next call retries.
      clearLocal(sub)
    }
    return ''
  }
}

export function invalidateOidcToken() {
  access = {}
  // A 401 can follow a clock fixed mid-session; a still-wrong clock is measured again on its next refusal.
  clockOffsetMs = 0
}

/** Ends the ACTIVE account's session at the AS — the one its id_token's `sid` names — over the
 * silent logout lane (`end_session_api_endpoint`): no navigation, so Electron never fronts a
 * browser window to sign out. That session is this account's single sign-on, so every app
 * that signed in through it goes with it; the other accounts in the browser's chooser, this
 * app's other saved accounts, and the account's sessions on other devices are separate
 * sessions and stay. Nothing to end for a support session (the operator's console owns it) or
 * with no id_token. Resolves the AS's status; a network error rejects. */
export async function oidcEndSession(sub: string | undefined): Promise<number | undefined> {
  if (shell) {
    // The person signing out of the app's window signs the app out (the shell ends its session as its own sign-out
    // does): expected, so its auth event does not reload the page out from under the sign-out.
    const s = shell
    s.expected = undefined
    await s.device.call('auth.signOut', { sub: shellActive()?.sub })
    shellSignedOut(s)
    return 204
  }
  const hint = tokensFor(sub)?.id_token
  if (!hint || decodeJwt(hint)?.act) return undefined
  const r = await fetch(`${OAUTH_ISSUER}/session/end`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id_token_hint: hint }),
  })
  return r.status
}

/** Local teardown: clears `sub`'s tokens (every copy, and the browser's default when it is that account) and NOTHING
 * else. It never touches the AS — the failure paths land here and a dead refresh token is not
 * a reason to end a session — and never the OTHER saved accounts: signing out one identity is
 * not signing out of the app's memory of the rest. The person's own sign-out ends the AS
 * session first (oidcEndSession, models/auth signOut). */
export const oidcClearLocal = (sub: string | undefined) => clearLocal(sub)

/** Tokens and saved accounts belong to the login server that issued them, so a boot on another stage
 *  (Test Settings, or a version whose default stage differs) drops them. Sessions stored before the
 *  marker existed are judged by their id_token's own issuer. Nothing to reconcile under the shell, which stores
 *  nothing here (and whose clearLocal would sign this page's view out). */
export function oidcReconcileIssuer() {
  if (shell) return
  try {
    const same = (issuer?: string) => issuer?.replace(/\/+$/, '') === OAUTH_ISSUER.replace(/\/+$/, '')
    const foreign = (tokens?: { id_token?: string }) => {
      const issuer = decodeJwt(tokens?.id_token)?.iss
      return !!issuer && !same(issuer)
    }
    const marked = tokenStore().getItem(ISSUER_KEY)
    const switched = !!marked && !same(marked)
    const foreignSubs = listAccounts()
      .filter(([, entry]) => switched || foreign(entry))
      .map(([sub]) => sub)
    if (oidcIsSupportTab() && (switched || foreign(stored()))) clearLocal(activeSub())
    for (const sub of foreignSubs) clearLocal(sub)
    const bound = readTab()
    if (bound && bound !== TAB_NONE && (switched || foreignSubs.includes(bound))) bindTab(undefined)
    tokenStore().setItem(ISSUER_KEY, OAUTH_ISSUER)
  } catch {
    /* storage blocked — nothing stored to reconcile */
  }
}

function clearLocal(sub: string | undefined) {
  if (shell) {
    // Nothing is stored here: drop the tokens in memory, and this page's view of who is signed in.
    clearActivationHint()
    access = {}
    shell.expected = undefined
    shellSignedOut(shell)
    return
  }
  if (!sub || sub === tabSub()) access = {}
  if (oidcIsSupportTab()) {
    // No account named, or the support session's own: the tab-scoped set. Nothing of the browser's.
    if (!sub || sub === activeSub()) {
      clearActivationHint()
      tokenStore().removeItem(TOKENS_KEY)
      tokenStore().removeItem(DECLARATION_KEY)
    }
    return
  }
  // No account named: nothing of the browser's to clear.
  if (sub) {
    if (sub === activeSub()) clearActivationHint()
    removeAccount(sub)
  }
  // The one DPoP key binds EVERY saved account's refresh token, so it rotates only when
  // the last account leaves — "key loss ≡ session loss" now means ALL sessions.
  if (!listAccounts().length) void clearDpopKey()
  // Said once every copy is gone: a listener asking now finds the account signed out (TabAccountNotice).
  registryChanged()
}

// The account registry (multi-account menu).

type RegistryEntry = Stored & {
  email?: string
  name?: string
  picture?: string | null
  declaration?: string
}

const getItem = (key: string): string | null => {
  try {
    return tokenStore().getItem(key)
  } catch {
    return null
  }
}
/** False when the storage refused it (blocked, or full). */
const setItem = (key: string, value: string | null): boolean => {
  try {
    if (value === null) tokenStore().removeItem(key)
    else tokenStore().setItem(key, value)
    return true
  } catch {
    return false
  }
}
const parseJson = <T>(raw: string | null): T | undefined => {
  try {
    return raw ? JSON.parse(raw) : undefined
  } catch {
    return undefined
  }
}

/* WHAT A BUNDLE BEFORE THIS ONE LEFT: the blob of every account (ACCOUNTS_KEY) and the active set (TOKENS_KEY), which
   such a tab — open across a publish — reads and writes. This bundle never writes a token there: it takes what is there
   into each account's own entry and empties them (takeInbox), under the refresh lock, so a token is never in two places
   and never redeemed by two bundles. A tab of the bundle before then holds no tokens: it stops, signed out, until it is
   reloaded onto this one. Until then a token found there is the newer (this bundle wrote it nowhere), so reads take it.
   The blob keeps one entry, MOVED, which that bundle reads as a support session: its last sign-out finds the blob not
   empty and leaves the browser's DPoP key — which binds every account's tokens — where it is. */
const MOVED = '~moved'
const MOVED_BLOB = JSON.stringify({ [MOVED]: { support: { moved: true } } })
const readLegacy = (): { [sub: string]: RegistryEntry } => {
  const blob = parseJson<{ [sub: string]: RegistryEntry }>(getItem(ACCOUNTS_KEY)) ?? {}
  delete blob[MOVED]
  return blob
}
/** The active set a bundle before this one left, with its tokens. */
const inboxActive = (): Stored | undefined => {
  if (oidcIsSupportTab()) return undefined
  const active = stored()
  return active?.refresh_token ? active : undefined
}
/** Takes what a bundle before this one left into this one's keys, and empties its keys. Run under the refresh lock. */
function takeInbox(): void {
  if (shell || oidcIsSupportTab()) return
  const blob = readLegacy()
  const active = inboxActive()
  // Nothing left, and the marker in place: nothing to do. The marker goes in even with nothing to take — a tab of the
  // bundle before may still be open, signed out, and its sign-out must find the blob not empty.
  if (!Object.keys(blob).length && !active && getItem(ACCOUNTS_KEY) === MOVED_BLOB) return
  // Each set is taken out of the old keys only once its copy is written: a storage too full to take a copy leaves it
  // where it is, to be read there and taken in on a later try.
  const activeSubject = subOf(active?.id_token)
  const kept: { [sub: string]: RegistryEntry } = {}
  let activeTaken = !active
  for (const [sub, e] of Object.entries(blob)) {
    const tokens = sub === activeSubject ? active : e
    const copied =
      !tokens?.refresh_token ||
      writeTokens(sub, {
        refresh_token: tokens.refresh_token,
        id_token: tokens.id_token ?? e.id_token,
        declaration: e.declaration ?? (sub === activeSubject ? getItem(DECLARATION_KEY) ?? undefined : undefined),
      })
    if (!getItem(PROFILE_PREFIX + sub)) writeProfile(sub, { email: e.email, name: e.name, picture: e.picture })
    if (!copied) kept[sub] = e
    else if (sub === activeSubject) activeTaken = true
  }
  if (activeSubject && !blob[activeSubject] && active?.refresh_token)
    activeTaken = writeTokens(activeSubject, {
      refresh_token: active.refresh_token,
      id_token: active.id_token,
      declaration: getItem(DECLARATION_KEY) ?? undefined,
    })
  // The active set is what that bundle last signed in or switched to: the browser's default from now, as it is there —
  // unless this bundle chose a default after that set was written (it saw it: setDefault).
  const chosen = readDefault()
  // A default the storage refuses is not written: new tabs then open on the sign-in screen. The token still goes from
  // the old keys — it is never in two places.
  if (activeSubject && activeTaken && markOf(active?.refresh_token) !== chosen?.seen)
    setItem(DEFAULT_KEY, JSON.stringify({ sub: activeSubject }))
  // Once the set it saw is taken in, the mark is nothing to compare with: it goes.
  else if (chosen?.seen && activeTaken) setItem(DEFAULT_KEY, JSON.stringify({ sub: chosen.sub }))
  setItem(ACCOUNTS_KEY, JSON.stringify({ ...JSON.parse(MOVED_BLOB), ...kept }))
  if (activeTaken) {
    setItem(TOKENS_KEY, null)
    setItem(DECLARATION_KEY, null)
  }
  registryChanged()
}
/** At boot: what an older tab left is taken in at once, so such a tab stops rather than going on beside this one. */
export const oidcTakeLegacy = (): Promise<void> => withRefreshLock(async () => takeInbox())

/** `sub`'s entry: its tokens (an older tab's, not yet taken in, before its own), and what it is called and looks like. */
function readAccount(sub: string): RegistryEntry | undefined {
  if (sub === MOVED) return undefined
  const own = parseJson<RegistryEntry>(getItem(ACCOUNT_PREFIX + sub))
  const legacy = readLegacy()[sub]
  const active = inboxActive()
  const left = subOf(active?.id_token) === sub ? { ...legacy, ...active } : legacy
  const profile = parseJson<Profile>(getItem(PROFILE_PREFIX + sub))
  if (!own && !left && !profile) return undefined
  const tokens = left?.refresh_token ? { refresh_token: left.refresh_token, id_token: left.id_token } : {}
  return {
    email: left?.email,
    name: left?.name,
    picture: left?.picture,
    declaration: left?.declaration,
    ...own,
    ...tokens,
    ...definedOf(profile),
  }
}
type Profile = { email?: string; name?: string; picture?: string | null }
const definedOf = (profile: Profile | undefined): Profile =>
  Object.fromEntries(Object.entries(profile ?? {}).filter(([, value]) => value !== undefined))
/** Writes what `sub` is called and looks like, and nothing of its tokens. */
function writeProfile(sub: string, profile: Profile) {
  const prev = parseJson<Profile>(getItem(PROFILE_PREFIX + sub))
  setItem(PROFILE_PREFIX + sub, JSON.stringify({ ...prev, ...definedOf(profile) }))
  registryChanged()
}
/** Writes `sub`'s tokens, its one copy; false when the storage refused it. */
function writeTokens(
  sub: string,
  tokens: { refresh_token?: string; id_token?: string; declaration?: string }
): boolean {
  const written = setItem(ACCOUNT_PREFIX + sub, JSON.stringify(tokens))
  registryChanged()
  return written
}
/** The browser's default, with the active set an older tab had left when it was chosen (`seen`), if one was there. */
type Default = { sub: string; seen?: string }
const readDefault = (): Default | undefined => {
  const raw = getItem(DEFAULT_KEY)
  return raw ? parseJson<Default>(raw) : undefined
}
// Not the token itself — a copy of a refresh token anywhere else would outlive its sign-out — but a mark of it.
const markOf = (token: string | undefined) => token && oidcAccountKey(token)
const setDefault = (sub: string | undefined) =>
  setItem(DEFAULT_KEY, sub ? JSON.stringify({ sub, seen: markOf(inboxActive()?.refresh_token) }) : null)

/** Every account in the registry, by subject: this bundle's keys and what an older tab left. */
function listAccounts(): [string, RegistryEntry][] {
  const subs = new Set(Object.keys(readLegacy()))
  const left = subOf(inboxActive()?.id_token)
  if (left) subs.add(left)
  try {
    const store = tokenStore()
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i)
      if (key?.startsWith(ACCOUNT_PREFIX)) subs.add(key.slice(ACCOUNT_PREFIX.length))
      else if (key?.startsWith(PROFILE_PREFIX)) subs.add(key.slice(PROFILE_PREFIX.length))
    }
  } catch {
    /* storage blocked — no accounts */
  }
  return [...subs].flatMap(sub => {
    const entry = readAccount(sub)
    return entry ? [[sub, entry] as [string, RegistryEntry]] : []
  })
}

/** Every copy of `sub`: its keys, anything an older tab left for it, and the default when it is. */
function removeAccount(sub: string) {
  setItem(ACCOUNT_PREFIX + sub, null)
  setItem(PROFILE_PREFIX + sub, null)
  const blob = parseJson<{ [sub: string]: RegistryEntry }>(getItem(ACCOUNTS_KEY))
  if (blob?.[sub]) {
    delete blob[sub]
    setItem(ACCOUNTS_KEY, JSON.stringify(blob))
  }
  if (subOf(inboxActive()?.id_token) === sub) setItem(TOKENS_KEY, null)
  if (readDefault()?.sub === sub) setDefault(undefined)
  registryChanged()
}

/** Saves a set `sub`'s rotation or sign-in produced — never a support session's (`act`). `declaration`: the grant was
 *  just written from this build's (exchangeCallback). Under the refresh lock. */
/** False when the storage refused the tokens. */
function saveTokens(sub: string, tokens: Stored, declaration?: string): boolean {
  const claims = decodeJwt(tokens.id_token)
  if (claims?.act || oidcIsSupportTab()) return true
  const prev = readAccount(sub)
  writeProfile(sub, {
    email: claims?.email ?? prev?.email,
    name: claims?.name ?? prev?.name,
    // Belt on the AS's own https-only guard — this string lands in an <img src>. A refresh that
    // brings no new id_token keeps the picture set since (oidcSetPicture), not the sign-in's.
    picture: tokens.id_token === prev?.id_token ? prev?.picture : httpsOnly(claims?.picture) ?? null,
  })
  return writeTokens(sub, {
    refresh_token: tokens.refresh_token,
    id_token: tokens.id_token,
    declaration: declaration ?? prev?.declaration,
  })
}

let registryVersion = 0
const registryListeners = new Set<() => void>()
function registryChanged() {
  registryVersion++
  // Signed out elsewhere: no token minted for this tab's account goes out after that, cached or not.
  if (oidcTabAccountGone()) access = {}
  registryListeners.forEach(listener => listener())
}
window.addEventListener('storage', event => {
  const key = event.key ?? ''
  if (
    [ACCOUNTS_KEY, TOKENS_KEY, DEFAULT_KEY].includes(key) ||
    key.startsWith(ACCOUNT_PREFIX) ||
    key.startsWith(PROFILE_PREFIX)
  )
    registryChanged()
})

/** Hear about registry changes — this tab's writes, and another tab's through `storage` — so a
 *  mounted avatar picks up a new picture (useSyncExternalStore's subscribe). */
export function oidcSubscribe(listener: () => void): () => void {
  registryListeners.add(listener)
  return () => registryListeners.delete(listener)
}

/** `known`: signed in on this BROWSER (the AS's session set) but not in this app yet — no tokens
 *  here; picking it runs a silent selection instead of a storage swap. */
export type OidcAccount = {
  sub: string
  email?: string
  name?: string
  picture?: string
  active: boolean
  known: boolean
}

/** The accounts this app has signed into, for the avatar menu. `active`: THIS TAB's account, listed first. */
export function oidcAccounts(): OidcAccount[] {
  if (shell)
    return shell.accounts
      .map(a => ({ sub: a.sub, email: a.email, name: a.name, active: a.active, known: false }))
      .sort((a, b) => Number(b.active) - Number(a.active) || (a.email ?? a.sub).localeCompare(b.email ?? b.sub))
  const active = tabSub()
  return listAccounts()
    .map(([sub, e]) => ({
      sub,
      email: e.email,
      name: e.name,
      picture: e.picture ?? undefined,
      active: sub === active,
      known: !e.refresh_token && !e.support,
    }))
    .sort((a, b) => Number(b.active) - Number(a.active) || (a.email ?? a.sub).localeCompare(b.email ?? b.sub))
}

// Every avatar asks on every render, so the registry is parsed once per change, not once per ask.
let pictures: { version: number; byEmail: Map<string, string | null> } | undefined

/** The picture Permitteer holds for an account signed in on this browser, by email: null when that
 *  account has none, undefined when no account here has that email. Under the shell no account is signed in on
 *  this browser: its accounts carry no picture, and a registry left from the page's own sign-in is not theirs. */
export function oidcPicture(email?: string): string | null | undefined {
  if (!email || shell) return undefined
  if (!pictures || pictures.version !== registryVersion) {
    const byEmail = new Map<string, string | null>()
    for (const [, e] of listAccounts()) {
      const key = e.email?.toLowerCase()
      if (key && !byEmail.get(key)) byEmail.set(key, e.picture || null)
    }
    pictures = { version: registryVersion, byEmail }
  }
  return pictures.byEmail.get(email.toLowerCase())
}

/** The signed-in account's new picture, as the AS answered an upload or removal — mounted avatars
 *  show it now rather than at the next token refresh. */
export function oidcSetPicture(picture: string | null) {
  if (shell) return // nothing stored here to update
  const sub = tabSub()
  if (!sub || !readAccount(sub)) return
  // null: removed — the sign-in's own picture is not shown in its place.
  writeProfile(sub, { picture: httpsOnly(picture) ?? null })
}

/** WHO was just activated, so a boot that finds the saved tokens dead can try one silent recovery
 *  (prompt=none + login_hint — the AS serves any live set member the hint names) before falling to
 *  the sign-in screen. Data, not a brake: the ledger in oidcStart bounds the attempt; the hint is
 *  cleared with the tokens (clearLocal) and by the exchange that completes. sessionStorage: dies
 *  with the tab. */
const ACTIVATING_KEY = 'oidc.activating'
export const oidcActivationHint = (): string | undefined => {
  try {
    return sessionStorage.getItem(ACTIVATING_KEY) || undefined
  } catch {
    return undefined
  }
}
const clearActivationHint = () => {
  try {
    sessionStorage.removeItem(ACTIVATING_KEY)
  } catch {
    /* nothing to clear */
  }
}

/** A SAVED account (tokens in the registry), as opposed to a known one or none at all. Never under the shell, whose
 *  accounts switch through it (oidcSelectKnownAccount). */
export const oidcIsSavedAccount = (sub: string): boolean => !shell && !!readAccount(sub)?.refresh_token

/** Make a saved account this tab's, and the browser's default for new tabs. Storage-only — the caller reloads the app so
 *  every model boots as the new identity (a soft swap would bleed one account's data
 *  into the other's view). Returns false when the account is unknown. */
export function oidcActivateAccount(sub: string): boolean {
  if (shell) return false // the shell's accounts switch through it (oidcSelectKnownAccount)
  const entry = readAccount(sub)
  if (!entry?.refresh_token) return false
  try {
    sessionStorage.setItem(SWITCHED_KEY, '1')
    if (entry.email) sessionStorage.setItem(ACTIVATING_KEY, entry.email)
  } catch {
    /* recovery hint only */
  }
  access = {}
  setDefault(sub)
  // Quietly: the page is about to be replaced (the caller reloads), and nothing of it — its router, its models — may
  // go on as the new account with the old one's state.
  bindTab(sub, true)
  return true
}

function cleanUrl() {
  const url = new URL(window.location.href)
  url.search = ''
  if (url.pathname === '/authCallback' || url.pathname === '/signoutCallback') url.pathname = '/'
  window.history.replaceState({}, '', url.toString())
}

// DPoP (plan D9): sender-constrained tokens.
// The key is generated NON-EXTRACTABLE and lives as a CryptoKey in IndexedDB: an XSS can
// use it while running in-page, but can never exfiltrate it — which is the entire browser
// story. Every /token call carries a proof once a key exists (per-mint opt-in binding for
// the desktop client; the portal client REQUIRES it), and bound audiences present with
// the DPoP scheme + an ath proof. No WebCrypto/IndexedDB → no proof → the AS decides
// (desktop falls back to bearer; the portal client refuses, loudly).
const DPOP_DB = 'remoteit-oidc'
const DPOP_STORE = 'keys'
// The pair with its proof header: the header carries the public JWK, constant for the key's
// lifetime, and every API call carries a proof — so it is encoded once, not per request.
type DpopKey = { pair: CryptoKeyPair; header: string }
let dpopPair: Promise<DpopKey | null> | undefined

function idb(): Promise<IDBDatabase> {
  return idbOpen(indexedDB, DPOP_DB, 1, db => db.createObjectStore(DPOP_STORE))
}
async function idbReq<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await idb()
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(DPOP_STORE, mode).objectStore(DPOP_STORE))
    req.onsuccess = () => resolve(req.result as T)
    req.onerror = () => reject(req.error)
  })
}

const utf8 = (s: string) => new TextEncoder().encode(s)

async function dpopKey(): Promise<DpopKey | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle || typeof indexedDB === 'undefined') return null
  if (!dpopPair)
    dpopPair = (async () => {
      try {
        const existing = await idbReq<CryptoKeyPair | undefined>('readonly', s => s.get('dpop'))
        const pair = existing?.privateKey
          ? existing
          : await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
        if (!existing?.privateKey) await idbReq('readwrite', s => s.put(pair, 'dpop'))
        const jwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as {
          kty: string
          crv?: string
          x?: string
          y?: string
        }
        const header = toBase64url(
          utf8(
            JSON.stringify({ alg: 'ES256', typ: 'dpop+jwt', jwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y } })
          )
        )
        return { pair, header }
      } catch {
        // Not remembered: a store that timed out or failed this time is asked again by the next call (a new sign-in).
        dpopPair = undefined
        return null
      }
    })()
  return dpopPair
}

/** Explicit sign-out rotates the key with the tokens (key loss ≡ session loss anyway). */
async function clearDpopKey(): Promise<void> {
  dpopPair = undefined
  try {
    await idbReq('readwrite', s => s.delete('dpop'))
  } catch {
    /* no store, nothing to clear */
  }
}

// RFC 9449 §8 server nonces, by the origin of the server that sent them. A server that finds a proof's
// iat outside its window answers with a nonce, and accepts a proof carrying it whatever this computer's
// clock says, so the latest nonce each server sent rides every proof to it. The server decides how long
// one lasts and asks again when it has expired. Kept in memory only: a reload costs one refusal per
// server to learn it again.
const dpopNonces = new Map<string, string>()
const originOf = (url: string): string => {
  try {
    return new URL(url).origin
  } catch {
    return url
  }
}
type ReadHeader = (name: string) => string | null | undefined
const noteDpopNonce = (url: string, header: ReadHeader) => {
  const nonce = header('dpop-nonce')
  if (nonce) dpopNonces.set(originOf(url), nonce)
}

/** A signed proof, with the nonce it carries: whether a refusal is worth a retry depends on whether the
 *  server has since named a different one. */
type DpopProof = { jwt: string; nonce?: string }

async function dpopProof(htm: string, htu: string, accessToken?: string): Promise<DpopProof | null> {
  const key = await dpopKey()
  if (!key) return null
  const { pair, header } = key
  const u = new URL(htu)
  const nonce = dpopNonces.get(u.origin)
  const payload = toBase64url(
    utf8(
      JSON.stringify({
        htm,
        htu: u.origin + u.pathname,
        iat: serverSeconds(),
        jti: crypto.randomUUID(),
        ...(nonce ? { nonce } : {}),
        ...(accessToken ? { ath: toBase64url(await crypto.subtle.digest('SHA-256', utf8(accessToken))) } : {}),
      })
    )
  )
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    pair.privateKey,
    utf8(`${header}.${payload}`)
  )
  return { jwt: `${header}.${payload}.${toBase64url(sig)}`, nonce }
}

/** Auth headers for an API call: the DPoP scheme + an ath proof when this audience's
 * token came back bound, plain Bearer otherwise. {} when signed out. `proof` is the proof they carry. */
async function authHeaders(
  method: string,
  url: string,
  resource: string
): Promise<{ headers: Record<string, string>; proof?: DpopProof }> {
  const token = await oidcAccessToken(resource)
  if (!token) return { headers: {} }
  if (access[resource]?.type === 'DPoP' && shell) {
    try {
      const { proof } = await shell.device.call('auth.dpopProof', { method, url, accessToken: token })
      return { headers: { authorization: `DPoP ${token}`, DPoP: proof } }
    } catch (error: any) {
      console.warn(`AUTH: the app made no DPoP proof for ${resource} —`, error?.message)
    }
  } else if (access[resource]?.type === 'DPoP') {
    const proof = await dpopProof(method, url, token)
    if (proof) return { headers: { authorization: `DPoP ${token}`, DPoP: proof.jwt }, proof }
    // A bound token with no proof to present. Falling through to Bearer is deliberate — the AS
    // decides, and it will refuse (RFC 9449) — but that refusal arrives as a bare 401 with no
    // hint that the cause was a missing key rather than a dead session. Name it here, because
    // this is the only place that knows. Reached when WebCrypto/IndexedDB are unavailable,
    // which on a phone usually means private browsing.
    console.warn(
      `AUTH: no DPoP proof available for ${resource} — presenting a sender-constrained token as Bearer, which the AS will refuse`
    )
  }
  return { headers: { authorization: `Bearer ${token}` } }
}

/** What a request's outcome says, transport aside: its status and a header reader. */
/** `code`: the refusal's own code from its JSON body (`{error, code}`), read only where it is asked for. */
export type DpopAnswer = { status: number; header: ReadHeader; code?: () => Promise<string | undefined> }

/** The answer a fetch resolved with; undefined for anything else (a rejection never reached a server). */
export const fetchAnswer = (outcome: unknown): DpopAnswer | undefined =>
  outcome instanceof Response
    ? {
        status: outcome.status,
        header: name => outcome.headers.get(name),
        code: () =>
          outcome
            .clone()
            .json()
            .then(body => (typeof body?.code === 'string' ? body.code : undefined))
            .catch(() => undefined),
      }
    : undefined

/* A token minted before its session changed — an SSO proof added, a stronger sign-in, a proof revoked: the API refuses it
   with 401 STALE_SESSION (graphql-api, multi-account contract §2.5), as it does a grant that moved on. The token is
   dropped and the request made once more on a new one; the shell is asked for a new one too, not the one it holds. */
export const STALE_SESSION = 'STALE_SESSION'
const staleShellTokens = new Set<string>()
const dropStaleToken = (resource: string) => {
  delete access[resource]
  if (shell) staleShellTokens.add(resource)
}

// A resource server asks for a nonce with a 401 whose DPoP challenge names use_dpop_nonce. The challenge
// may share the header with a Bearer one, and a server whose WWW-Authenticate is not readable here still
// sends DPoP-Nonce, which is exposed to CORS on every server that asks.
const asksForNonce = (answer: DpopAnswer): boolean =>
  answer.status === 401 &&
  (/use_dpop_nonce/.test(answer.header('www-authenticate') ?? '') || !!answer.header('dpop-nonce'))

/** Sends one request on `resource`'s token: `send` gets the auth headers ({} when signed out) and makes
 *  the request; `answer` reads the status and headers off whatever it resolved or threw. Every answer's
 *  DPoP-Nonce is remembered. A refusal asking for a nonce the proof didn't carry gets the request ONCE
 *  more, with a freshly signed proof (new jti, new iat) carrying it, since a proof is single-use and
 *  bound to its method and URL. A refusal of a token minted before its session changed (STALE_SESSION)
 *  gets the request once more too, on a new token — each of the two once, whatever the other did. A refusal
 *  past them is handed back as it came, so the caller's own 401 handling sees only one neither could fix. */
export async function oidcAuthorized<T>(
  method: string,
  url: string,
  resource: string,
  send: (auth: Record<string, string>) => Promise<T>,
  answer: (outcome: unknown) => DpopAnswer | undefined
): Promise<T> {
  // Each retry is had once at most, apart: a nonce asked for spends none of a stale token's, nor it any of the nonce's.
  // A refusal saying both is made again once, on a new token and a proof carrying the nonce — the stale token's retry.
  // Neither is made for another account than the one the request was first made as: one switched to meanwhile (another
  // tab) would be sent the request, and its token dropped for the first one's refusal.
  const sub = oidcClaims()?.sub
  let nonceRetried = false
  let staleRetried = false
  let last: { outcome: unknown; failed: boolean } | undefined
  for (;;) {
    const { headers, proof } = await authHeaders(method, url, resource)
    // Asked again once more: the token got may be another account's, switched to while it was got.
    if (last && oidcClaims()?.sub !== sub) {
      if (last.failed) throw last.outcome
      return last.outcome as T
    }
    let outcome: unknown
    let failed = false
    try {
      outcome = await send(headers)
    } catch (error) {
      outcome = error
      failed = true
    }
    const reply = answer(outcome)
    if (reply) noteDpopNonce(url, reply.header)
    // Judged before the body is read: a clock corrected meanwhile clears the nonce just noted.
    const newNonce = !!proof && !!reply && asksForNonce(reply) && dpopNonces.get(originOf(url)) !== proof.nonce
    const stale = !staleRetried && reply?.status === 401 && (await reply.code?.()) === STALE_SESSION
    const sameAccount = oidcClaims()?.sub === sub
    last = { outcome, failed }
    if (stale && sameAccount) {
      staleRetried = true
      dropStaleToken(resource)
      continue
    }
    if (!nonceRetried && newNonce && sameAccount) {
      nonceRetried = true
      continue
    }
    if (failed) throw outcome
    return outcome as T
  }
}

export type OidcResourceResult<T = any> = { status: number; body?: T }

/** One request against an OIDC resource, on the token minted for that audience (DPoP-bound or
 *  Bearer — the AS decides which we hold). No token answers 401 without a round trip. */
export async function oidcResourceRequest<T = any>(
  resource: string,
  path: string,
  init: RequestInit = {}
): Promise<OidcResourceResult<T>> {
  const url = resource + path
  const response = await oidcAuthorized(
    init.method ?? 'GET',
    url,
    resource,
    async auth =>
      auth.authorization ? fetch(url, { ...init, headers: { ...auth, ...(init.headers || {}) } }) : undefined,
    fetchAnswer
  )
  if (!response) return { status: 401 }
  const body = (await response.json().catch(() => undefined)) as T | undefined
  return { status: response.status, body }
}

// The server's clock as an offset from this one: from the refusal's own Date when the AS exposes it
// to CORS, else through the desktop backend, which reads it without CORS. Unknown on web and mobile.
async function serverClockOffset(response: Response, url: string): Promise<number | undefined> {
  const exposed = Date.parse(response.headers.get('date') ?? '')
  if (!Number.isNaN(exposed)) return exposed - Date.now()
  if (!browser.hasBackend) return undefined
  try {
    const sent = Date.now()
    const reply = await fetch(`/serverTime?url=${encodeURIComponent(url)}`, { signal: timeoutSignal(6000) })
    if (!reply.ok) return undefined
    const { serverTime } = (await reply.json()) as { serverTime?: unknown }
    return typeof serverTime === 'number' ? serverTime - (sent + Date.now()) / 2 : undefined
  } catch {
    return undefined
  }
}

const PROOF_TIME = /\biat\b/
// Well inside the AS's 30 s allowance: a clock this close to the server's is not why a proof was refused.
const CLOCK_SLACK_MS = 20_000

// A minted access token is the server's word on its own time: its iat, else its exp less expires_in.
// A proof that got through on a nonce leaves the clock unmeasured, and token freshness is judged on the
// server's time, so without this an hour-fast computer would take every token it is handed as already
// expired and refresh before every call.
function learnServerClock(body: { access_token: string; expires_in?: number }): void {
  const claims = decodeJwt(body.access_token)
  const issued =
    typeof claims?.iat === 'number'
      ? claims.iat
      : typeof claims?.exp === 'number' && body.expires_in
      ? claims.exp - Number(body.expires_in)
      : undefined
  if (issued === undefined || Number.isNaN(issued)) return
  const offset = issued * 1000 - Date.now()
  if (Math.abs(offset - clockOffsetMs) > CLOCK_SLACK_MS) correctClock(offset)
}

// Proofs dated by the corrected clock are fresh by their iat, so the nonces kept to stand in for it
// go: a server judges a proof carrying a nonce by that nonce alone, and once one has expired it would
// refuse a proof whose iat is fine, costing a round trip per server after every idle spell.
function correctClock(offset: number): void {
  clockOffsetMs = offset
  dpopNonces.clear()
}

/* Every retry here is safe because the AS checks the proof before it claims the code or rotates the
   refresh token: a refused request spent nothing. Each retry signs a new proof, and each kind runs at
   most once per request, so a server can cost one token call at most three round trips. */
async function tokenRequest(
  params: { [key: string]: string },
  retried: { nonce?: boolean; clock?: boolean } = {}
): Promise<any> {
  // Discovery and the key load are independent; the boot refresh sits on this path.
  const [d] = await Promise.all([discover(), dpopKey()])
  const proof = await dpopProof('POST', d.token_endpoint)
  const response = await fetch(d.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...(proof ? { DPoP: proof.jwt } : {}) },
    body: new URLSearchParams({ client_id: OAUTH_CLIENT_ID, ...params }),
  })
  noteDpopNonce(d.token_endpoint, name => response.headers.get(name))
  const body: any = await response.json().catch(() => ({}))
  if (!response.ok || !body.access_token) {
    const detail = body.error_description || body.error || `token endpoint ${response.status}`
    // The AS wants a nonce (RFC 9449 §8): it accepts a proof carrying one whatever its iat, so a wrong
    // clock is answered without measuring it. Worth a retry only when the AS has named a nonce this
    // proof didn't carry.
    const nonceRefusal = body.error === 'use_dpop_nonce'
    if (nonceRefusal && proof && !retried.nonce && dpopNonces.get(originOf(d.token_endpoint)) !== proof.nonce)
      return tokenRequest(params, { ...retried, nonce: true })
    // A proof dated by a wrong clock: one retry on the server's time. An AS without nonces says so with
    // invalid_dpop_proof naming iat; one with nonces asks for a nonce only when the iat is out of its
    // window, so a nonce it still wants after the nonce retry (or whose header can't be read) is the
    // same clock problem.
    if (nonceRefusal || (body.error === 'invalid_dpop_proof' && PROOF_TIME.test(detail))) {
      const offset = retried.clock ? undefined : await serverClockOffset(response, d.token_endpoint)
      if (offset !== undefined && Math.abs(offset - clockOffsetMs) > CLOCK_SLACK_MS) {
        correctClock(offset)
        return tokenRequest(params, { ...retried, clock: true })
      }
      // Unmeasurable, or still refused on the server's time: the clock. Measured close to the server's
      // and refused anyway: not the clock, so it falls through to the ordinary refusal.
      if (retried.clock || offset === undefined) {
        const error = new OidcError('clock', detail)
        if (retried.clock) error.clockOffset = Math.round(clockOffsetMs / 1000)
        error.oauthError = body.error
        throw error
      }
    }
    const error = responseError(response, detail)
    error.oauthError = body.error
    throw error
  }
  learnServerClock(body)
  return body
}

// The browser's accounts (permitteer docs/browser-accounts.md).
// The AS keeps a per-browser session SET, but its cookie never reaches this origin, so the
// account API serves the set from this token's own session. Members this app holds no tokens
// for are filed as KNOWN — identity only — and the menu offers them; picking one is a silent
// selection (prompt=none + login_hint), which the AS answers for any live set member.
export async function oidcRefreshBrowserAccounts(): Promise<void> {
  if (shell) return void (await readShellAccounts(shell))
  if (oidcActor()) return // a support session is no set member — nothing to switch to
  const { status, body } = await oidcResourceRequest<{
    multi?: boolean
    authoritative?: boolean
    accounts?: {
      sub: string
      email?: string | null
      name?: string | null
      picture?: string | null
      current?: boolean
    }[]
  }>(OAUTH_ACCOUNT_RESOURCE, '/accounts')
  if (status !== 200 || !body) {
    // Never silently: an unreconciled menu is showing accounts that may not exist and hiding
    // ones that do, and the person has no way to tell. Say so where a bug report can find it.
    console.warn(
      `AUTH: the browser's accounts could not be refreshed (${status}) — the menu is showing its last known list`
    )
    return
  }
  const listed = new Set<string>()
  for (const a of body.accounts ?? []) {
    if (!a.sub) continue
    listed.add(a.sub)
    // The caller's own (`current`) is listed — it is a member — but its identity is its own tokens', not the list's.
    if (a.current) continue
    const prev = readAccount(a.sub)
    writeProfile(a.sub, {
      email: a.email ?? prev?.email,
      name: a.name ?? prev?.name,
      picture: httpsOnly(a.picture) ?? prev?.picture,
    })
  }
  // The AS has just told us who is signed in on this browser, so that answer WINS: a member it
  // no longer lists was signed out elsewhere or has expired, and an entry we keep is one the
  // menu offers. Keeping a saved-but-unlisted account is what put a dead row on the menu —
  // activating it cannot work (its session, and with it its refresh family, is gone), so the
  // click swaps in tokens that fail and drops the person on the sign-in screen.
  //
  // Two guards, and neither may be reconciled away. `authoritative` says the AS answered from the
  // BROWSER's own membership rather than a stale-able per-session snapshot (permitteer
  // docs/browser-id-plan.md); without it the list is a copy that may predate the others, and
  // trusting it is how a live account gets deleted. `multi` off means the AS answers "just you" by
  // design, not "everyone else is gone" — pruning on that would sign out every saved account. An
  // AS that says neither (an older deployment) simply never prunes saved entries, which is the
  // pre-existing behaviour. Identity-only entries carry no such risk either way: they exist only
  // because some earlier answer named them.
  //
  // The account the token was minted for arrives as `current`, and is listed like any member: the
  // answer speaks for the account that ASKED, and the page's person can change while it is on its way
  // (the menu opens, which asks, and a click on another account makes that one the page's person) —
  // the active account read now is then another, and the one that asked must not read as gone. The
  // active account is held out explicitly too. Support entries live in a tab-scoped store and are not
  // members.
  //
  // One case this deliberately treats as "gone": a session the AS's write cap evicted from the
  // set (SESSION_SET_CAP = 10) stays LIVE but stops being part of this browser, and nothing in
  // the answer distinguishes it from a sign-out. Dropping it costs one "Switch account" to get
  // back, needs an eleventh account on one browser to happen at all, and the alternative is the
  // dead row this whole change exists to remove.
  const multi = body.multi === true
  const authoritative = body.authoritative === true
  const mayPruneSaved = multi && authoritative
  const held = [tabSub(), activeSub()]
  for (const [sub, e] of listAccounts()) {
    if (e.support || listed.has(sub) || held.includes(sub)) continue
    if (e.refresh_token && !mayPruneSaved) continue
    removeAccount(sub)
  }
}
/** Pick a KNOWN account: silent selection through the AS. False when the sub is not a known entry. */
export async function oidcSelectKnownAccount(sub: string): Promise<boolean> {
  if (shell) {
    const s = shell
    if (!s.accounts.some(a => a.sub === sub)) return false
    const before = s.expected
    s.expected = sub
    try {
      await s.device.call('auth.switch', { sub })
    } catch (error: any) {
      s.expected = before
      console.warn('AUTH: the app did not switch accounts —', error?.message)
      return false
    }
    oidcShellHooks.reload()
    return true
  }
  const e = readAccount(sub)
  if (!e || e.refresh_token || !e.email) return false
  return await oidcStart({ prompt: 'none', loginHint: e.email })
}

// Discovery and the DPoP key are needed before the first token of every boot (mcpDetailReady
// above warms the third piece): fetched while the store rehydrates rather than after it. Last
// in the module so every binding they touch exists. Failures are swallowed here and surface on
// the call that actually needs them.
// Not in an embedded build, whose shell signs in: no discovery it would use, and no browser key it must never make.
if (!EMBEDDED) {
  void discover().catch(() => undefined)
  void dpopKey()
}
