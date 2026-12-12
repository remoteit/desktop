import { State } from '../store'
import { createModel } from '@rematch/core'
import { getAccountIds } from './accounts'
import { graphQLFetchSessions } from '../services/graphQLRequest'
import { setConnection, getManufacturerType, getManufacturerUser } from '../helpers/connectionHelper'
import { graphQLDisconnect } from '../services/graphQLMutation'
import { isReverseProxy } from './applicationTypes'
import { AxiosResponse } from 'axios'
import { combinedName } from '@common/nameHelper'
import { RootModel } from '.'
import { accountReached, forgetsAccounts, newestReads } from './accountScope'

type ISessionsState = ILookup<ISession[]> & {
  all: ISession[]
}

const sessionsState: ISessionsState = {
  all: [],
}

// Each account's sessions as the newest read of them said (accountScope newestReads): one an earlier sync made, answering
// after, says what is no longer so.
const reads = newestReads()

export default createModel<RootModel>()({
  state: sessionsState,
  effects: dispatch => ({
    async fetch(_: void, state) {
      const ids: string[] = getAccountIds(state)
      const current = new Map(ids.map(id => [id, reads(id)]))
      const result = await graphQLFetchSessions(ids)
      if (result === 'ERROR') return

      // The accounts this read answers for: an account forgotten meanwhile is of a reach that ended (accountScope), and
      // what a read made since says of it — or a newer read answered since — stays. So does what was read of one whose
      // sessions it could not read —
      // refused (locked) or an error, no list: a refusal is no answer, and its sessions are read again once it is let in
      // (accounts.letIn). One answered with nothing and no error (no longer visible) has none.
      const parsed = await dispatch.sessions.parse({ result, ids })
      const login = result.data?.data?.login
      const erred = new Set<unknown>((result.data?.errors || []).map((error: { path?: unknown[] }) => error?.path?.[1]))
      const unread = (index: number) => erred.has(`_${index}`) && !Array.isArray(login?.[`_${index}`]?.sessions)
      // Asked once parsed, just before it is written — and only of what it answers (accountScope newestReads).
      const stale = ids.filter((id, index) => unread(index) || !current.get(id)?.())
      if (stale.length === ids.length) return
      const read = parsed.filter(s => !stale.includes(s.target.accountId))
      console.log('SESSIONS', read)
      await dispatch.sessions.setAll({ read, answered: ids.filter(id => !stale.includes(id)) })
    },
    // Sessions as read, in place of those of the accounts it `answered` alone: every other account's are what another
    // read says — one forgotten while it was read, one a newer read answered, one reached since it was sent. Each kept
    // while its account is reached (accountScope), so an answer read before an account was forgotten never puts its
    // sessions back.
    async setAll({ read, answered }: { read: ISession[]; answered: string[] }, state) {
      const kept = state.sessions.all.filter(session => !answered.includes(session.target.accountId))
      const all = [...kept, ...read].filter(session => accountReached(state, session.target.accountId))
      dispatch.sessions.updatePublicConnections(all)
      dispatch.sessions.set({ all })
    },

    async parse({ result, ids }: { result: AxiosResponse<any>; ids: string[] }): Promise<ISession[]> {
      const data = result.data?.data?.login
      let all: ISession[] = []
      for (let index = 0; index < ids.length; index++) {
        const accountId = ids[index]
        if (!data?.[`_${index}`]) continue
        const { sessions } = data[`_${index}`]
        const parsed = await dispatch.sessions.parseSessions({ data: sessions, accountId })
        all = all.concat(parsed)
      }
      return all
    },

    /* 
    Sort and filter session data
      - Sort by timestamp
      - Filter out this user's sessions
      - Combine same user sessions
    */
    async parseSessions({ data, accountId }: { data: any; accountId: string }, state): Promise<ISession[]> {
      if (!data) return []
      const dates = data.map((e: any) => ({ ...e, timestamp: new Date(e.timestamp) }))
      const sorted = dates.sort((a: any, b: any) => a.timestamp - b.timestamp)
      return sorted.reduce((sessions: ISession[], s: any) => {
        // if (!sessions.some(s => s.id === e.user?.id && s.platform === e.endpoint?.platform))
        if (!s.endpoint) return sessions
        // A session outlives its target: presence keeps a connected session until an end goes
        // inactive, so one to a service deleted meanwhile comes back with no device to show.
        if (!s.target?.device) return sessions
        const reverseProxy = isReverseProxy(state, s.target.application)
        // const accountIdFromDevice = accountFromDevice(
        //   state,
        //   s.target.owner.id,
        //   s.target.device.access.map(a => a.user.id)
        // )
        // if (accountIdFromDevice !== accountId) console.warn('ACCOUNT MISMATCH', accountId, accountIdFromDevice, s)
        sessions.push({
          id: s.id,
          reverseProxy,
          manufacturer: getManufacturerType(s.endpoint.manufacturer, reverseProxy),
          timestamp: new Date(s.timestamp),
          source: s.source,
          isP2P: !s.endpoint.proxy,
          platform: s.endpoint.platform,
          user: getManufacturerUser(s.endpoint.manufacturer, reverseProxy) || s.user,
          geo: s.endpoint.geo,
          target: {
            id: s.target.id,
            accountId,
            deviceId: s.target.device.id,
            platform: s.target.platform,
            name: combinedName(s.target, s.target.device),
          },
        })
        return sessions
      }, [])
    },

    // updating public proxy connections mainly for portal
    async updatePublicConnections(all: ISession[], state) {
      const publicConnections = state.connections.all.filter(c => c.public && !c.connectLink)
      console.log('PUBLIC CONNECTIONS', publicConnections)
      publicConnections.forEach(connection => {
        const session = all.find(s => s.id === connection.sessionId)
        if (connection.connecting !== false || connection.enabled !== !!session || connection.connected !== !!session) {
          setConnection({ ...connection, connecting: false, enabled: !!session, connected: !!session })
        }
      })
    },

    async disconnect({ id, sessionId }: { id: string; sessionId?: string }) {
      if (!sessionId) {
        console.warn('No sessionId for disconnect')
        return
      }

      const result = await graphQLDisconnect(id, sessionId)

      if (result === 'ERROR') {
        return false
      }

      console.log('PROXY DISCONNECTED', result)
      return true
    },
  }),
  reducers: {
    ...forgetsAccounts('sessions'),
    // One of a session for each account that holds its device: each account's list has its own (fetch reads them
    // account by account), and the active account's is the one shown.
    setSession(state, session: ISession) {
      const index = state.all.findIndex(s => s.id === session.id && s.target.accountId === session.target.accountId)
      if (index > -1) state.all[index] = session
      else state.all.push(session)
      return state
    },
    // Ended: out of every account's list. A session not held (already ended, or gone with a refresh) changes nothing.
    removeSession(state, sessionId: string) {
      state.all = state.all.filter(s => s.id !== sessionId)
      return state
    },
    reset(state: ISessionsState) {
      state = sessionsState
      return state
    },
    set(state, params: ILookup<ISession[]>) {
      Object.keys(params).forEach(key => (state[key] = params[key]))
      return state
    },
  },
})

export function selectSessionsByService(state: State, id?: string) {
  const sessions = state.sessions.all.filter(s => s.target.id === id)
  return sessions
}
