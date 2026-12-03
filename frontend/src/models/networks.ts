import browser from '../services/browser'
import structuredClone from '@ungap/structured-clone'
import { State } from '../store'
import { createModel } from '@rematch/core'
import { selectConnection } from '../selectors/connections'
import { selectActiveAccountId, selectActiveUser } from '../selectors/accounts'
import { selectNetworks, selectNetworkByService } from '../selectors/networks'
import { IOrganizationState, canMemberView, canViewByTags, canRoleView } from '../models/organization'
import { graphQLFetchNetworkSingle, graphQLPreloadNetworks } from '../services/graphQLRequest'
import { selectById, selectVisibleDevices } from '../selectors/devices'
import {
  graphQLAddNetwork,
  graphQLDeleteNetwork,
  graphQLUpdateNetwork,
  graphQLSetConnection,
  graphQLRemoveConnection,
  graphQLAddNetworkShare,
  graphQLRemoveNetworkShare,
} from '../services/graphQLMutation'
import { AxiosResponse } from 'axios'
import { RootModel } from '.'
import { accountReached, forgetsAccounts, requestStarted } from './accountScope'
import { detailKey, needsRead, readList } from './lists'
import i18n from '../i18n'

export const DEFAULT_ID = 'local'
export const DEFAULT_NETWORK: INetwork = {
  id: '',
  name: '',
  cloud: false,
  shared: false,
  loaded: false,
  accountId: '',
  owner: { id: '', email: '' },
  permissions: ['VIEW', 'CONNECT', 'MANAGE', 'ADMIN'],
  connectionNames: {},
  serviceIds: [],
  access: [],
  tags: [],
  icon: 'chart-network',
}

const defaultLocalNetwork: INetwork = {
  ...DEFAULT_NETWORK,
  id: DEFAULT_ID,
  name: 'Active',
  permissions: [],
  shared: false,
  icon: 'network-wired',
}

const defaultCloudNetwork: INetwork = {
  ...DEFAULT_NETWORK,
  id: DEFAULT_ID,
  name: 'Cloud Proxy',
  permissions: [],
  icon: 'cloud',
}

export const recentNetwork: INetwork = {
  ...DEFAULT_NETWORK,
  id: 'recent',
  name: 'Recent',
  permissions: [],
  icon: 'clock-rotate-left',
}

// Built-in/system networks are synthetic groups with reserved ids (never used by
// real user networks); their English names are translated for display via
// hand-maintained catalog keys. Gating on the reserved id — not the name — means a
// user who names their own network "Local"/"Recent"/etc. is never relabeled.
const SYSTEM_NETWORK_IDS = new Set([DEFAULT_ID, 'recent', 'public'])
const SYSTEM_NETWORK_KEYS: ILookup<string> = {
  Active: 'network.active',
  'Cloud Proxy': 'network.cloudProxy',
  Recent: 'network.recent',
  Local: 'network.local',
}
export const networkName = (network?: INetwork): string => {
  if (!network) return ''
  const key = SYSTEM_NETWORK_IDS.has(network.id) ? SYSTEM_NETWORK_KEYS[network.name] : undefined
  return (key ? i18n.t(key, { defaultValue: network.name }) : network.name) || ''
}

export type addConnectionProps = {
  serviceId: string
  networkId: string
  port?: number
  name?: string
  enabled?: boolean
}

type INetworksAccountState = {
  all: ILookup<INetwork[]>
  default: INetwork
}

const defaultAccountState: INetworksAccountState = {
  default: defaultCloudNetwork,
  all: {},
}

// When each network read whole on its own last started (fetchSingle), by account and network: a list read of that
// account asked for before never undoes it.
const readWhole = new Map<string, number>()

export default createModel<RootModel>()({
  state: { ...defaultAccountState },
  effects: dispatch => ({
    async init(_: void, state) {
      dispatch.networks.set({ default: defaultNetwork(state) })
    },

    async fetch({ accountId, fetchAll }: { accountId: string; fetchAll?: boolean }) {
      await readList(dispatch, { list: 'networks', key: accountId }, async current => {
        const started = requestStarted()
        const response = await graphQLPreloadNetworks(accountId)
        if (response === 'ERROR' || !current()) return undefined

        const networks = await dispatch.networks.parse({ response, accountId })
        await dispatch.networks.preloadNetworkDevices({
          gqlNetworks: response?.data?.data?.login?.account?.networks,
          fetchAll: !!fetchAll,
          accountId,
          current,
        })
        // Asked again where it is written: the account may have been forgotten while its devices were read.
        if (!current()) return undefined
        await dispatch.networks.setNetworks({ networks, accountId, since: started })
        console.log('LOADED NETWORKS', networks)
        return true
      }, { replaces: true })
    },

    async fetchAll(accountId: string) {
      await dispatch.networks.fetch({ accountId, fetchAll: true })
    },

    /** One network, read on its own: a detail read (models/lists), read again by the view showing it once voided. */
    async fetchSingle({ network, redirect }: { network: INetwork; redirect?: string }) {
      if (!network || !network.cloud) return

      const { accountId } = network
      await readList(dispatch, { list: 'detail', key: detailKey(accountId, network.id) }, async current => {
        const started = requestStarted()
        const gqlResponse = await graphQLFetchNetworkSingle(network.id)
        if (!current()) return undefined

        if (gqlResponse === 'ERROR') {
          if (redirect) dispatch.ui.set({ redirect })
          return undefined
        }

        const gqlNetworks = [gqlResponse?.data?.data?.login?.network]
        await dispatch.networks.preloadNetworkDevices({ gqlNetworks, accountId, fetchAll: true, current })
        if (!current()) return undefined
        // Loaded, on the network as it is now: what a read of the list wrote meanwhile stays.
        readWhole.set(`${accountId}/${network.id}`, started)
        await dispatch.networks.markLoaded(network)
        return true
      }, { replaces: true })
    },

    async fetchIfEmpty(accountId: string, state) {
      // Never read, or let go of since (models/lists): read again, what it holds shown meanwhile.
      if (needsRead(state, 'networks', accountId)) await dispatch.networks.fetch({ accountId })
    },

    /** The devices of these networks read, while the read asking for them (`current`) still is. */
    async preloadNetworkDevices(
      props: { gqlNetworks?: any[]; accountId: string; fetchAll?: boolean; current?: () => boolean },
      state
    ) {
      const { gqlNetworks, accountId, fetchAll, current } = props
      if (!gqlNetworks) return

      const allDevices = new Set(fetchAll ? [] : selectVisibleDevices(state, accountId).map(device => device.id))

      const ids = new Set<string>()
      for (const network of gqlNetworks) {
        for (const connection of network.connections) {
          const id = connection.service?.device?.id
          if (!allDevices.has(id)) ids.add(id)
        }
      }

      if (ids.size) {
        console.log('PRELOAD NETWORK DEVICE IDS', ids)
        await dispatch.devices.fetchDevices({ ids: Array.from(ids), accountId, hidden: true, current })
      }
    },

    async parse({ response, accountId }: { response: AxiosResponse<any>; accountId: string }) {
      const networks = response.data?.data?.login?.account?.networks || []

      const parsed: INetwork[] = networks.map(n => ({
        ...DEFAULT_NETWORK,
        accountId,
        id: n.id,
        name: n.name,
        owner: n.owner,
        shared: accountId !== n.owner.id,
        permissions: n.permissions,
        created: new Date(n.created),
        // FIXME this is not enough data to generate new network connections... need full generation for shared networks...
        // ...maybe can be done by adding the network service IDs to the connection query
        connectionNames: n.connections.reduce((obj, c) => ({ ...obj, [c.service.id]: c.name }), {}),
        serviceIds: n.connections.map(c => c.service.id),
        access: n.access.map(s => ({ email: s.user.email, id: s.user.id })),
        tags: n.tags.map(t => ({ ...t, created: new Date(t.created) })),
        icon: 'chart-network',
        cloud: true,
      }))

      return parsed
    },

    async fetchCount({ accountId, ...role }: Partial<IOrganizationRole> & { accountId: string }, state) {
      if (role.access === 'NONE') return 0
      const networks: INetwork[] = selectNetworks(state, accountId).filter(n => canRoleView(role, n))
      return networks.length
    },

    async join(serviceId: string, state) {
      const joined = selectNetworkByService(state, serviceId)
      if (!joined.length) dispatch.networks.add({ serviceId, networkId: DEFAULT_ID })
    },

    async add(props: addConnectionProps, state) {
      const network = selectNetwork(state, props.networkId)
      let copy = { ...network }
      const unique = new Set(copy.serviceIds.concat(props.serviceId))
      copy.serviceIds = Array.from(unique)
      dispatch.networks.setNetwork(copy)
      if (props.networkId !== DEFAULT_ID) {
        const result = await graphQLSetConnection(props)
        if (result === 'ERROR' || !result?.data?.data?.addNetworkConnection) {
          dispatch.ui.set({
            errorMessage: i18n.t('notices:network.addFailed', {
              defaultValue: 'Adding network failed. Please contact support.',
            }),
          })
          dispatch.networks.setNetwork(network)
          return
        }
      }
    },

    async remove(
      { serviceId = '', networkId, clearOnly }: { serviceId?: string; networkId?: string; clearOnly?: boolean },
      state
    ) {
      const joined = selectNetworkByService(state, serviceId)
      let network = selectNetwork(state, networkId)

      if (!network.permissions.includes('MANAGE')) return

      let copy = structuredClone(network)
      copy.serviceIds = copy.serviceIds.filter(id => id !== serviceId)
      dispatch.networks.setNetwork(copy)
      if (networkId && !clearOnly) {
        const result = await graphQLRemoveConnection(networkId, serviceId)
        if (result === 'ERROR' || !result?.data?.data?.removeNetworkConnection) {
          console.error('Failed to remove network connection', serviceId, network, result)
          dispatch.ui.set({
            errorMessage: i18n.t('notices:network.removeConnectionFailed', {
              serviceId,
              network: network.name,
              defaultValue: 'Failed to remove network connection ({{serviceId}}) from {{network}}. Please contact support.',
            }),
          })
          dispatch.networks.setNetwork(network)
          return
        }
      }
      if (joined.length <= 1) {
        const [service] = selectById(state, undefined, serviceId)
        const connection = selectConnection(state, service)
        dispatch.connections.disconnect({ connection })
      }
    },

    async clearById(id: string, state) {
      let all = { ...state.networks.all }
      all[DEFAULT_ID] = [state.networks.default]
      const [_, device] = selectById(state, undefined, id)
      const serviceIds = id === device?.id ? device?.services.map(s => s.id) : [id]
      Object.keys(all).forEach(key => {
        all[key].forEach(async network => {
          const match = network.serviceIds.find(serviceId => serviceIds.includes(serviceId))
          if (match) await dispatch.networks.remove({ serviceId: match, networkId: network.id, clearOnly: true })
        })
      })
    },

    async deleteNetwork(params: INetwork) {
      const response = await graphQLDeleteNetwork(params.id)
      if (response === 'ERROR') return
      dispatch.networks.removeNetwork({ accountId: params.accountId, id: params.id })
    },

    async addNetwork(params: INetwork) {
      const { accountId } = params
      const response = await graphQLAddNetwork(params.name, accountId)
      if (response === 'ERROR') return
      params.id = response?.data?.data?.createNetwork?.id
      console.log('ADDING NETWORK', params)
      await dispatch.networks.fetch({ accountId })
      dispatch.ui.set({ redirect: `/networks/${params.id}` })
    },

    async updateNetwork(network: INetwork) {
      await dispatch.networks.setNetwork(network)
      await graphQLUpdateNetwork(network)
      await dispatch.networks.fetch({ accountId: network.accountId })
    },

    async shareNetwork({ id, emails }: { id: string; emails: string[] }, state) {
      const network = selectNetwork(state, id)
      const response = await graphQLAddNetworkShare(id, emails)
      if (response === 'ERROR' || !response?.data?.data?.addNetworkShare) return
      await dispatch.networks.fetch({ accountId: network.accountId })
      dispatch.ui.set({
        successMessage:
          emails.length > 1
            ? `${emails.length} accounts shared to ${network.name}.`
            : `${network.name} shared to ${emails[0]}.`,
      })
    },

    async unshareNetwork({ networkId, email }: { networkId: string; email: string }, state) {
      const response = await graphQLRemoveNetworkShare(networkId, email)
      if (response === 'ERROR' || !response?.data?.data?.removeNetworkShare) return
      const network = structuredClone(selectNetwork(state, networkId))
      network.access = network.access.filter(a => a.email !== email)
      await dispatch.networks.setNetwork(network)
    },

    // A network changed in the account it is of: only where that account's list has it.
    async markLoaded({ id, accountId }: INetwork, state) {
      const now = state.networks.all[accountId]?.find(network => network.id === id)
      if (now) dispatch.networks.setNetwork({ ...now, loaded: true })
    },

    async setNetwork(params: INetwork) {
      if (params.id === DEFAULT_ID) return
      dispatch.networks.updateNetworkIn(params)
    },

    // An account's networks as read: to that account, while it is reached (accountScope).
    async setNetworks(
      { networks, accountId, since }: { networks: INetwork[]; accountId: string; since?: number },
      state
    ) {
      if (!accountReached(state, accountId)) return
      // A network read whole on its own (fetchSingle) since this list read was asked for stays so: the list, landing
      // after, does not undo it. One read before is the list's to replace.
      const merged = networks.map(network =>
        since !== undefined && (readWhole.get(`${accountId}/${network.id}`) || 0) > since ? { ...network, loaded: true } : network
      )
      dispatch.networks.putAccount({ accountId, networks: merged })
    },
  }),
  reducers: {
    ...forgetsAccounts('networks'),
    putAccount(state: INetworksAccountState, { accountId, networks }: { accountId: string; networks: INetwork[] }) {
      state.all = { ...state.all, [accountId]: [...networks] }
      return state
    },
    updateNetworkIn(state: INetworksAccountState, network: INetwork) {
      const networks = state.all[network.accountId]
      if (!networks?.some(each => each.id === network.id)) return state
      state.all = {
        ...state.all,
        [network.accountId]: networks.map(each => (each.id === network.id ? { ...each, ...network } : each)),
      }
      return state
    },
    removeNetwork(state: INetworksAccountState, { accountId, id }: { accountId: string; id: string }) {
      const networks = state.all[accountId]
      if (!networks) return state
      state.all = { ...state.all, [accountId]: networks.filter(network => network.id !== id) }
      return state
    },
    reset(state: INetworksAccountState) {
      state = { ...defaultAccountState }
      return state
    },
    set(state: INetworksAccountState, params: Partial<INetworksAccountState>) {
      Object.keys(params).forEach(key => (state[key] = params[key]))
      return state
    },
  },
})

export function defaultNetwork(state?: State): INetwork {
  if (state) {
    const owner = selectActiveUser(state)
    const accountId = selectActiveAccountId(state)
    const defaultNetwork = browser.hasBackend ? defaultLocalNetwork : defaultCloudNetwork
    return { ...defaultNetwork, owner, accountId }
  }
  return DEFAULT_NETWORK
}

export function selectNetwork(state: State, networkId?: string): INetwork {
  return selectNetworks(state).find(n => n.id === networkId) || defaultNetwork(state)
}

export function selectNetworkByTag(state: State, tags: ITagFilter): INetwork[] {
  const networks = selectNetworks(state).filter(n => canViewByTags(tags, n.tags))
  return networks
}

export function selectAccessibleNetworks(state: State, organization: IOrganizationState, member?: IOrganizationMember) {
  if (!member) return []
  const networks = selectNetworks(state)
  return networks.filter(n => canMemberView(organization.roles, member, n))
}

export function selectSharedNetwork(state: State, serviceId?: string): INetwork | undefined {
  if (!serviceId) return
  const networks = selectNetworkByService(state, serviceId)
  if (!networks.length) return
  return networks.find(n => n.shared)
}
