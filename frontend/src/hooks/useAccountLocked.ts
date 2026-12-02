import { useSelector } from 'react-redux'
import type { State } from '../store'

/* Whether the account is locked by its sign-in rule (services/accessNeeds). A read refused for the lock is a failed
   read, not an answer: a shared read keeps none, and reads again when this turns false — the account let in, however
   it was (accounts.fetchAccess). */
export const useAccountLocked = (accountId?: string): boolean =>
  useSelector((state: State) => !!(accountId && state.accounts?.locks?.[accountId]))

/* The accounts locked, as one value, for a read that does not know its account (a device's or a service's, by its id):
   it reads again when this changes — any account let in, or locked. */
export const useLockedAccounts = (): string =>
  useSelector((state: State) =>
    Object.keys(state.accounts?.locks || {})
      .sort()
      .join(' ')
  )
