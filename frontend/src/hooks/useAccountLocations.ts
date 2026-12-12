import { accountStore } from './useAccountStore'
import { graphQLAccountLocations } from '../services/graphQLLocations'
import { graphQLProxyBase } from '../services/graphQLProxy'

/* The active account's locations and those shared with it, and its base for its proxy servers' names: each one's,
   read again by the page beside it after a change there (hooks/useAccountStore.ts). */
export const useAccountLocations = accountStore(graphQLAccountLocations)
export const useAccountProxyBase = accountStore(graphQLProxyBase)
