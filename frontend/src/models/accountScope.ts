import { State } from '../store'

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
