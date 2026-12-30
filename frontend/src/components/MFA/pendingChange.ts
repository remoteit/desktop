import { oidcClaims } from '../../services/oidc'

/** The change waiting on a passkey confirmation, kept while the person is away on the AS's page. It stays
 *  out of the return URL, where a crafted link could name a factor for an elevated session to remove. */
const KEY = 'mfa.pendingChange'

type Pending<T> = { change: T; account: string; expires: number }

// Tabs share their tokens: after an account switch in another tab, a page still open here shows the old
// account but acts as the new one. In memory only, since a reload reads the account again.
let heldAs: string | undefined

export function holdChange<T>(account: string, change: T, expiresInSec: number) {
  const pending: Pending<T> = { change, account, expires: Date.now() + expiresInSec * 1000 }
  sessionStorage.setItem(KEY, JSON.stringify(pending))
  heldAs = oidcClaims()?.sub
}

export const dropChange = () => sessionStorage.removeItem(KEY)

export function heldChange<T>(account?: string): T | undefined {
  const pending: Pending<T> | null = JSON.parse(sessionStorage.getItem(KEY) || 'null')
  if (!pending || pending.account !== account || pending.expires < Date.now()) return
  if (heldAs && heldAs !== oidcClaims()?.sub) return
  return pending.change
}

/** Reads the change once: whoever takes it runs it, so overlapping reloads cannot run it twice. */
export function takeChange<T>(account?: string): T | undefined {
  const change = heldChange<T>(account)
  dropChange()
  return change
}
