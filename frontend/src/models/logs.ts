import { createModel } from '@rematch/core'
import { graphQLGetLogs, graphQLGetDeviceLogs, graphQLGetUrl, graphQLGetDeviceUrl } from '../services/graphQLLogs'
import { RootModel } from '.'
import { store } from '../store'

export const DAY_MS = 24 * 60 * 60 * 1000

// Every read numbered across resets: the list shows only the answer to the latest, and a reset (accounts.select) leaves
// none latest, so an answer for the account left lands nowhere.
let requests = 0

type ILogState = {
  size: number
  after?: string
  eventTypes?: IEventType[]
  requestId: number
  maxDate?: Date
  minDate?: Date
  fetching: boolean
  fetchingMore: boolean
  eventsUrl: string
  selectedDate?: Date
  planUpgrade: boolean
  events: IEventList
}

const defaultState: ILogState = {
  after: undefined,
  eventTypes: undefined,
  requestId: 0,
  size: 100,
  maxDate: undefined,
  minDate: undefined,
  fetching: false,
  fetchingMore: false,
  eventsUrl: '',
  selectedDate: undefined,
  planUpgrade: false,
  events: {
    total: 0,
    last: '',
    items: [],
    hasMore: false,
  },
}

export default createModel<RootModel>()({
  state: { ...defaultState },
  effects: dispatch => ({
    async fetch({ deviceId, accountId }: { deviceId?: string; accountId: string }, state) {
      const { set } = dispatch.logs
      const { size, after, maxDate, minDate, events, eventTypes } = state.logs
      const existingItems = after ? events.items : []
      const requestId = ++requests

      after ? set({ fetchingMore: true, requestId }) : set({ fetching: true, requestId })

      let result
      let response: Awaited<ReturnType<typeof graphQLGetDeviceUrl>>

      if (deviceId) {
        response = await graphQLGetDeviceLogs(deviceId, size, after, minDate, maxDate, eventTypes)
        if (response === 'ERROR') {
          if (store.getState().logs.requestId === requestId) set({ fetching: false, fetchingMore: false })
          return
        }
        result = response?.data?.data?.login?.device[0] || {}
      } else {
        response = await graphQLGetLogs(accountId, size, after, minDate, maxDate, eventTypes)
        if (response === 'ERROR') {
          if (store.getState().logs.requestId === requestId) set({ fetching: false, fetchingMore: false })
          return
        }
        result = response?.data?.data?.login?.account || {}
      }

      if (store.getState().logs.requestId !== requestId) return

      const mergedItems = existingItems.concat(result?.events?.items || [])
      const nextEvents = {
        ...result.events,
        items: mergedItems,
      }

      // The server reports whether older events are being withheld by the plan's
      // log-retention limit. Still gate on hasMore so the notice only replaces pagination
      // once the accessible logs are exhausted — never while there's more to load.
      const planUpgrade = !nextEvents.hasMore && Boolean(nextEvents.limited)

      set({
        events: nextEvents,
        fetching: false,
        fetchingMore: false,
        planUpgrade,
      })
    },

    async fetchUrl(
      { deviceId, accountId }: { deviceId?: string; accountId: string },
      state
    ): Promise<string | undefined> {
      const { minDate, maxDate, eventTypes } = state.logs

      let result
      let response: Awaited<ReturnType<typeof graphQLGetUrl>>

      if (deviceId) {
        response = await graphQLGetDeviceUrl(deviceId, minDate, maxDate, eventTypes)
        if (response === 'ERROR') return
        result = response?.data?.data?.login?.device[0] || {}
      } else {
        response = await graphQLGetUrl(accountId, minDate, maxDate, eventTypes)
        if (response === 'ERROR') return
        result = response?.data?.data?.login?.account || {}
      }

      return result?.eventsUrl
    },
  }),

  reducers: {
    reset(state: ILogState) {
      state = { ...defaultState }
      return state
    },
    set(state: ILogState, params: Partial<ILogState>) {
      Object.keys(params).forEach(key => (state[key] = params[key]))
      return state
    },
  },
})
