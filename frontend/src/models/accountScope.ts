import type { State } from '../store'

/** The devices of connections that no account's list holds are kept under this key (models/connections), the signed-in
 *  person's beside their accounts'. */
export const CONNECTIONS_ACCOUNT = 'connections'

/** Whether this sign-in reaches an account now: its person's own, or an organization it is a member of (a joined
 *  account's included). Every write of an account's slice (devices, networks, tags, files, jobs, products, partner stats,
 *  application types, organization details) asks it of the store as it is when the write is made — each effect names the
 *  account it read for, and its answer lands only there: an account no longer reached (left, unjoined, signed out of)
 *  gets nothing, so a late answer never recreates what accounts.forget dropped. */
export function accountReached(state: State, accountId: string | undefined): boolean {
  const userId = state.auth?.user?.id
  if (!userId || !accountId) return false
  if (accountId === userId || accountId === CONNECTIONS_ACCOUNT) return true
  return state.accounts.membership.some(member => member.account.id === accountId)
}

/* What is kept of an account outside the store (hooks/useAccountStore, services/deviceIdentity) is dropped with the
   store's (accounts.forget, through forgotten), and so is an answer to a read made before: each such read takes
   readFor(accountId) as it starts and keeps its answer only while that says it is still current. */
const forgets = new Map<string, number>()
const forgetListeners = new Set<(accountIds: string[]) => void>()

export function forgotten(accountIds: string[]) {
  accountIds.forEach(id => forgets.set(id, (forgets.get(id) || 0) + 1))
  forgetListeners.forEach(listener => listener(accountIds))
}

export function onForgotten(listener: (accountIds: string[]) => void): () => void {
  forgetListeners.add(listener)
  return () => {
    forgetListeners.delete(listener)
  }
}

/** Whether a read for this account, started now, is still current when asked: not if the account was forgotten since. */
export function readFor(accountId: string): () => boolean {
  const at = forgets.get(accountId) || 0
  return () => (forgets.get(accountId) || 0) === at
}
