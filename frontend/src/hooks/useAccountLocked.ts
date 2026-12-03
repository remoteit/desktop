import { useSelector } from 'react-redux'
import type { State } from '../store'

/* Whether the account is locked by its sign-in rule (services/accessNeeds). A read refused for the lock is a failed
   read, not an answer: a shared read keeps none, and reads again when this turns false — the account let in, however
   it was (accounts.fetchAccess). */
export const useAccountLocked = (accountId?: string): boolean =>
  useSelector((state: State) => !!(accountId && state.accounts?.locks?.[accountId]))

/* How many times an account was let in (accounts.fetchAccess). A read that does not know its account (a device's or a
   service's, by its id) reads again when this changes; and a read shared by every part asking is a new one once it
   has: one still out from before was made while the account was locked. */
export const useLetIn = (): number => useSelector((state: State) => state.accounts?.letIn ?? 0)
