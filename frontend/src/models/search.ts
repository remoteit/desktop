import { createModel } from '@rematch/core'
import { REGEX_SERVICE_ID } from '../constants'
import { removeDeviceName } from '@common/nameHelper'
import { graphQLBasicRequest } from '../services/graphQL'
import { selectActiveAccountId } from '../selectors/accounts'
import { selectDeviceModelAttributes } from '../selectors/devices'
import { alphaSort } from '../helpers/utilHelper'
import { RootModel } from '.'
import { accountReached, forgetsAccounts, readFor } from './accountScope'
import { readList } from './lists'

type ISearchState = ILookup<any> & {
  /** Each account's results, for the latest search of it: shown only in the account searched (accountScope). */
  results: ILookup<ISearch[]>
  /** Searches of each account out now. */
  cloudSearch: boolean
}

const searchState: ISearchState = {
  results: {},
  cloudSearch: true,
}

// The latest search of each account: an earlier one answering later is not shown over it.
const latest: ILookup<number> = {}
let searches = 0

export default createModel<RootModel>()({
  state: { ...searchState },
  effects: dispatch => ({
    async updateSearch(_: void, state) {
      const { total, size } = selectDeviceModelAttributes(state)
      const { membership: member } = state.accounts

      dispatch.search.set({ cloudSearch: total > size || !!member.length })
    },
    async fetch(name: string, state) {
      if (!state.auth.user) return
      if (!state.search.cloudSearch) return

      name = name.trim()
      const isServiceId = REGEX_SERVICE_ID.test(name)

      const id = selectActiveAccountId(state)
      const search = (latest[id] = ++searches)
      const current = readFor(id)
      const size = 10
      const accountQuery = `
        account(id: $id) {
          id
          devices(size: $size, name: $name, id: $serviceId) {
            items {
              id
              name
              platform
              owner {
                email
              }
              services {
                name
                id
              }
            }
          }
          networks {
            id
            name
            connections {
              name
              service {
                name
                id
              }
            }
            owner {
              email
            }
          }
        }`

      await readList(
        dispatch,
        { list: 'search', key: id },
        async () => {
          const response = await graphQLBasicRequest(
            ` query Search($id: String, $size: Int, $name: String, $serviceId: [String!]) {
                login {
                  ${accountQuery}
                }
              }`,
            {
              id,
              size,
              name: isServiceId ? undefined : name,
              serviceId: isServiceId ? [name] : undefined,
            }
          )
          if (response === 'ERROR' || latest[id] !== search || !current()) return undefined
          const results = await dispatch.search.parse({ response, id })
          if (latest[id] !== search || !current()) return undefined
          await dispatch.search.setAccount({ accountId: id, results })
          return true
        },
        { replaces: true }
      )
    },
    // An account's results: to that account, while it is reached (accountScope).
    async setAccount({ accountId, results }: { accountId: string; results: ISearch[] }, state) {
      if (!accountReached(state, accountId)) return
      dispatch.search.set({ results: { ...state.search.results, [accountId]: results } })
    },

    async parse({ response, id }: { response: any; id: string }): Promise<ISearch[]> {
      const data = response?.data?.data?.login?.account

      const accountId = data.id || id
      const devices = data.devices.items
      const networks = data.networks
      const parsedDevices = devices.map(device =>
        device.services.map(service => {
          const serviceName = removeDeviceName(device.name, service.name)
          return {
            accountId,
            serviceName,
            nodeId: device.id,
            nodeName: device.name,
            nodeType: 'DEVICE',
            combinedName: serviceName + ' ' + device.name + ' ' + device.id + ' ' + service.id,
            serviceId: service.id,
            ownerEmail: device.owner.email,
            targetPlatform: device.platform,
          }
        })
      )

      const parsedNetworks = networks.map(network =>
        network.connections.map(connection => {
          const service = connection.service
          return {
            accountId,
            serviceName: connection.name || service.name,
            nodeId: network.id,
            nodeName: network.name,
            nodeType: 'NETWORK',
            combinedName: service.name + ' ' + network.name + ' ' + connection.name,
            serviceId: service.id,
            ownerEmail: network.owner.email,
            targetPlatform: undefined,
          }
        })
      )

      const all = parsedNetworks.concat(parsedDevices).flat()

      // remove duplicates
      const result = all.filter(
        (item, index) => all.findIndex(({ combinedName }) => combinedName === item.combinedName) === index
      )

      console.log('search result', result)
      return result
    },
  }),

  reducers: {
    ...forgetsAccounts('search'),
    reset(state: ISearchState) {
      state = { ...searchState }
      return state
    },
    set(state: ISearchState, params: Partial<ISearchState>) {
      Object.keys(params).forEach(key => (state[key] = params[key]))
      return state
    },
  },
})

export function sortSearch(search: ISearch[]): ISearch[] {
  const sorted = search.sort((a, b) => alphaSort(a.nodeName, b.nodeName))
  return sorted || []
}
