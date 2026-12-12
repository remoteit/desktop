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
import { accountReached, forgetsAccounts, startOf } from './accountScope'
import {
  Cache,
  cacheDrop,
  cacheComplete,
  cacheOf,
  cacheRows,
  cacheWriteFields,
  cached,
  listAsRead,
  writtenNow,
} from './itemCache'
import { detailKey, readList, loadsNow } from './lists'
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
  /** Each account's list: its networks' ids, in its order — each network as the account's cache holds it (`items`). */
  ids: ILookup<string[]>
  /** Each account's networks as read, by id, each with the stamp of the read that wrote it (models/itemCache). */
  items: ILookup<Cache<INetwork>>
  default: INetwork
}

const defaultAccountState: INetworksAccountState = {
  default: defaultCloudNetwork,
  ids: {},
  items: {},
}

export default createModel<RootModel>()({
  state: { ...defaultAccountState },
  effects: dispatch => ({
    async init(_: void, state) {
      dispatch.networks.set({ default: defaultNetwork(state) })
    },

    async fetch({ accountId, fetchAll }: { accountId: string; fetchAll?: boolean }) {
      await readList(
        dispatch,
        { list: 'networks', key: accountId },
        async current => {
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
          // The account's whole list: as of when it was sent, each network newer read since kept (models/itemCache).
          await dispatch.networks.write({ networks, accountId, at: startOf(response), list: 'replace' })
          console.log('LOADED NETWORKS', networks)
          return true
        },
        { replaces: true }
      )
    },

    async fetchAll(accountId: string) {
      await dispatch.networks.fetch({ accountId, fetchAll: true })
    },

    /** One network, read on its own: a detail read (models/lists), read again by the view showing it once voided. */
    /** `fresh`: an explicit Refresh — the read of it out now (stalled, perhaps) let go of, this one counted instead. */
    async fetchSingle({ network, redirect, fresh }: { network: INetwork; redirect?: string; fresh?: boolean }) {
      if (!network || !network.cloud) return

      const { accountId } = network
      await readList(
        dispatch,
        { list: 'detail', key: detailKey(accountId, network.id) },
        async current => {
          let gqlResponse = await graphQLFetchNetworkSingle(network.id)
          if (!current()) return undefined

          if (gqlResponse === 'ERROR') {
            if (redirect) dispatch.ui.set({ redirect })
            return undefined
          }

          // None found: asked again once access is read again (no account locked) before it is taken as gone — what
          // only a locked account reaches is left out of every answer, as for a device (devices.readFull).
          if (!gqlResponse?.data?.data?.login?.network) {
            const confirmed = await dispatch.accounts.fetchAccess()
            if (!current()) return undefined
            if (!confirmed || !(await dispatch.networks.unlocked())) return undefined
            const again = await graphQLFetchNetworkSingle(network.id)
            if (!current() || again === 'ERROR') return undefined
            gqlResponse = again
          }
          // Still none, with no account locked as it answers: gone as of this read — the page leaves, never reading it
          // again.
          if (!gqlResponse?.data?.data?.login?.network) {
            if (!(await dispatch.networks.unlocked())) return undefined
            dispatch.networks.cache({ accountId, networks: [], at: startOf(gqlResponse), drop: [network.id] })
            // Away only where the cache took it as gone: a newer read that found it stands, the page with it.
            const stands = await dispatch.networks.held({ accountId, id: network.id })
            if (redirect && !stands) dispatch.ui.set({ redirect })
            return true
          }
          const gqlNetworks = [gqlResponse?.data?.data?.login?.network]
          await dispatch.networks.preloadNetworkDevices({ gqlNetworks, accountId, fetchAll: true, current })
          if (!current()) return undefined
          // Loaded, with its connections as read: into the network as the cache holds it, where this read is newer.
          const serviceIds = gqlNetworks[0]?.connections?.map(c => c.service?.id).filter(Boolean)
          await dispatch.networks.markLoaded({ id: network.id, accountId, serviceIds, at: startOf(gqlResponse) })
          return true
        },
        { replaces: fresh }
      )
    },

    async fetchIfEmpty(accountId: string, state) {
      // Never read, or let go of since (models/lists): read again, what it holds shown meanwhile.
      if (loadsNow(state, 'networks', accountId)) await dispatch.networks.fetch({ accountId })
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
              defaultValue:
                'Failed to remove network connection ({{serviceId}}) from {{network}}. Please contact support.',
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
      let all: ILookup<INetwork[]> = Object.fromEntries(
        Object.entries(state.networks.ids).map(([accountId, ids]) => [
          accountId,
          cacheRows(state.networks.items[accountId], ids),
        ])
      )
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

    async addNetwork(params: INetwork): Promise<string | undefined> {
      const { accountId } = params
      const response = await graphQLAddNetwork(params.name, accountId)
      if (response === 'ERROR') return
      const networkId: string | undefined = response?.data?.data?.createNetwork?.id
      if (!networkId) return
      await dispatch.networks.fetch({ accountId })
      return networkId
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

    // A network read whole on its own: loaded, where held and this read is newer than what is held of it.
    async markLoaded(
      { id, accountId, serviceIds, at }: { id: string; accountId: string; serviceIds?: string[]; at: number },
      state
    ) {
      if (!accountReached(state, accountId)) return
      const now = cached(state.networks.items?.[accountId], id)
      // Only the fields this read carries (models/itemCache cacheWriteFields): the list's own stay as it said them.
      if (now)
        dispatch.networks.cache({
          accountId,
          networks: [{ id, ...(serviceIds ? { serviceIds } : {}), loaded: true } as INetwork],
          at,
        })
    },

    // Whether no account is locked now.
    async unlocked(_: void, state): Promise<boolean> {
      return !Object.keys(state.accounts?.locks || {}).length
    },

    // Whether the cache holds this network.
    async held({ accountId, id }: { accountId: string; id: string }, state): Promise<boolean> {
      return !!cached(state.networks.items?.[accountId], id)
    },

    // A change made here: into the network held, as of now.
    async setNetwork(params: INetwork) {
      if (params.id === DEFAULT_ID) return
      dispatch.networks.updateNetworkIn(params)
    },

    /** THE write of an account's networks (models/itemCache): each as a read stamped `at` found it, where no older than
     *  what is held; the list replaced by what the read lists — those it leaves out gone where it is newer than what
     *  is held of them. To the account named, while it is reached (accountScope). */
    async write(
      { networks, accountId, at, list }: { networks: INetwork[]; accountId: string; at: number; list?: 'replace' },
      state
    ) {
      if (!accountReached(state, accountId)) return
      dispatch.networks.cache({ accountId, networks, at, list })
    },

    // An older build's stored lists, as caches and ids (models/itemCache): read as of before this run.
    async migrate(_: void, state) {
      const legacy = (state.networks as any)?.all as ILookup<INetwork[]> | undefined
      if (!legacy || state.networks.items) return
      dispatch.networks.set({
        ids: Object.fromEntries(Object.entries(legacy).map(([id, networks]) => [id, networks.map(n => n.id)])),
        items: Object.fromEntries(Object.entries(legacy).map(([id, networks]) => [id, cacheOf(networks)])),
        all: undefined,
      } as any)
    },
  }),
  reducers: {
    ...forgetsAccounts('networks'),
    cache(
      state: INetworksAccountState,
      {
        accountId,
        networks,
        at,
        drop = [],
        list,
      }: { accountId: string; networks: INetwork[]; at: number; drop?: string[]; list?: 'replace' }
    ) {
      let items = cacheDrop(cacheWriteFields(state.items?.[accountId], networks, at), drop, at)
      // The account's whole list: those it leaves out are gone (models/itemCache).
      if (list === 'replace')
        items = cacheComplete(
          items,
          networks.map(n => n.id),
          at
        )
      const ids =
        list === 'replace'
          ? listAsRead(
              items,
              state.ids?.[accountId],
              networks.map(n => n.id),
              at
            )
          : state.ids?.[accountId] || []
      state.items = { ...state.items, [accountId]: items }
      state.ids = { ...state.ids, [accountId]: ids.filter(id => items[id]?.item) }
      return state
    },
    updateNetworkIn(state: INetworksAccountState, network: INetwork) {
      const held = cached(state.items?.[network.accountId], network.id)
      if (!held) return state
      state.items = {
        ...state.items,
        [network.accountId]: cacheWriteFields(state.items[network.accountId], [network], writtenNow()),
      }
      return state
    },
    removeNetwork(state: INetworksAccountState, { accountId, id }: { accountId: string; id: string }) {
      if (!state.items?.[accountId]) return state
      state.items = { ...state.items, [accountId]: cacheDrop(state.items[accountId], [id], writtenNow()) }
      state.ids = { ...state.ids, [accountId]: (state.ids?.[accountId] || []).filter(each => each !== id) }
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
