import { accountStore } from './useAccountStore'
import { graphQLDeviceNetworks } from '../services/graphQLDeviceNetworks'

/* The active account's device networks (services/graphQLDeviceNetworks), shared by the Networks list and a network's
   page (hooks/useAccountStore): read when first asked for, and again after a change (reload). undefined while it is
   read. */
const useStore = accountStore(graphQLDeviceNetworks)

export const useDeviceNetworks = () => {
  const { value, reload } = useStore()
  return { networks: value, reload }
}
