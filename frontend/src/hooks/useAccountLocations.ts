import { accountStore } from './useAccountStore'
import { store } from '../store'
import { selectActiveAccountId } from '../selectors/accounts'
import { graphQLAccountLocations } from '../services/graphQLLocations'
import { followLocations } from '../services/locationChanges'
import { graphQLProxyBase } from '../services/graphQLProxy'

/* The active account's locations and those shared with it, and its base for its proxy servers' names. The locations
   are read again on every change graphQLLocations answers (services/locationChanges), wherever it was made: the active
   account's at once, any other's when next shown — the change may be another account's, switched away from meanwhile. */
export const useAccountLocations = accountStore(graphQLAccountLocations)
export const useAccountProxyBase = accountStore(graphQLProxyBase)

followLocations(() => {
  const active = selectActiveAccountId(store.getState())
  useAccountLocations.forgetOthers(active)
  return useAccountLocations.reload(active)
})
