import { oidcClaims } from '../../services/oidc'

/** The change waiting on a passkey confirmation, kept while the person is away on the AS's page. It stays
 *  out of the return URL, where a crafted link could name a factor for an elevated session to remove. */
const KEY = 'mfa.pendingChange'

type Pending<T> = { change: T; sub: string; expires: number }

export function holdChange<T>(change: T, expiresInSec: number) {
  const sub = oidcClaims()?.sub
  if (!sub) return
  const pending: Pending<T> = { change, sub, expires: Date.now() + expiresInSec * 1000 }
  sessionStorage.setItem(KEY, JSON.stringify(pending))
}

export const dropChange = () => sessionStorage.removeItem(KEY)

export function heldChange<T>(): T | undefined {
  const pending: Pending<T> | null = JSON.parse(sessionStorage.getItem(KEY) || 'null')
  if (!pending || pending.sub !== oidcClaims()?.sub || pending.expires < Date.now()) return
  return pending.change
}

/** Reads the change once: whoever takes it runs it, so overlapping reloads cannot run it twice. */
export function takeChange<T>(): T | undefined {
  const change = heldChange<T>()
  dropChange()
  return change
}
