import { CONNECTIONS_ACCOUNT, readSince, startOf } from './accountScope'
import sleep from '../helpers/sleep'
import browser from '../services/browser'
import structuredClone from '@ungap/structured-clone'
import { createModel } from '@rematch/core'
import { alphaSort, pickTruthy } from '../helpers/utilHelper'

// Browser-native replacement for node's url.parse (which rode in on a dependency shim
// that left with Amplify): same host/hostname/port fields, empty object on bad input.
const urlParse = (value?: string): { host?: string; hostname?: string; port?: string } => {
  try {
    return value ? new URL(value) : {}
  } catch {
    return {}
  }
}
import { DEFAULT_CONNECTION, IP_PRIVATE } from '@common/constants'
import { REGEX_HIDDEN_PASSWORD, CERTIFICATE_DOMAIN } from '../constants'
import {
  cleanOrphanConnections,
  goneConnections,
  getFetchConnectionIds,
  newConnection,
  setConnection,
  getConnectionLookup,
  updateImmutableData,
  opensToAnyone,
} from '../helpers/connectionHelper'
import {
  graphQLConnect,
  graphQLDisconnect,
  graphQLSurvey,
  graphQLSetLink,
  graphQLRemoveLink,
} from '../services/graphQLMutation'
import { graphQLFetchConnections, graphQLDeviceAdaptor } from '../services/graphQLDevice'
import { WEB_ADDRESS_WAIT_MS, decideWebAddress, readyWebAddress, webTarget } from '../services/webAddress'
import { readPublicProxy } from '../services/deviceSessionInfo'
import { within } from '../helpers/within'
import { UNSUPPORTED } from '../services/graphQLDaemon'
import { selectApplication } from '../selectors/applications'
import { accountFromDevice } from './accounts'
import { selectConnection } from '../selectors/connections'
import { selectById } from '../selectors/devices'
import { RootModel } from '.'
import { State, store } from '../store'
import { emit } from '../services/Controller'
import heartbeat from '../services/Heartbeat'
import i18n from '../i18n'

type IConnectionsState = {
  all: IConnection[]
  queue: IConnection[]
  queueCount?: number
  queueEnabling: boolean
  queueFinished: boolean
  queueConnection?: IConnection
  initialized: boolean
  updating: boolean
}

const defaultState: IConnectionsState = {
  all: [],
  queue: [],
  queueCount: 0,
  queueEnabling: false,
  queueFinished: false,
  queueConnection: undefined,
  initialized: false,
  updating: false,
}

export default createModel<RootModel>()({
  state: { ...defaultState },
  effects: dispatch => ({
    async migrate(_: void, state) {
      // Migrate launch templates (v3.30)
      console.log('CONNECTIONS MIGRATE LAUNCH TEMPLATES')
      const connections = state.connections.all.map(c => {
        const app = selectApplication(state, undefined, c)
        c = { ...structuredClone(c) } // clone and spread to avoid "object is not extensible" error
        if (c.launchTemplate || c.commandTemplate) console.log('MIGRATING', c.name, c.id)
        if (!c.launchTemplates) c.launchTemplates = {}
        if (c.launchTemplate) c.launchTemplates.URL = c.launchTemplate
        if (c.commandTemplate) c.launchTemplates.COMMAND = c.commandTemplate
        if (!app.launchMethods.find(m => m.type === c.launchType)) delete c.launchType
        delete c.launchTemplate
        delete c.commandTemplate
        return c
      })
      await dispatch.connections.setAll(connections)
    },

    /** The devices of saved connections read again; a connection no device answered for is dropped (`prune`, as
     *  default), unless the read is to bring back what a lock left out. */
    async fetch(options: { prune?: boolean } | void, state) {
      const prune = options?.prune ?? true
      const accountId = state.auth.user?.id || state.user.id
      const serviceIds = getFetchConnectionIds(state)
      const current = readSince()
      const gqlResponse = await graphQLFetchConnections({ ids: serviceIds })
      // Read before an account was forgotten: the read made since (accounts.forget) says what is reached now.
      if (!current()) return
      if (gqlResponse === 'ERROR') {
        await dispatch.connections.set({ initialized: true })
        return
      }

      // Through the cache of saved connections' devices (models/itemCache), stamped as sent: an older answer is refused
      // there before anything adapts it — the connections follow only what the cache took (devices.write). One it leaves
      // out is gone where this read is newer than what is held of it.
      const write = async (answer: any) =>
        dispatch.accounts.truncateMergeDevices({
          devices: graphQLDeviceAdaptor({
            gqlDevices: answer?.data?.data?.login?.device || [],
            accountId,
            hidden: true,
          }),
          accountId: CONNECTIONS_ACCOUNT,
          at: startOf(answer),
        })
      await write(gqlResponse)
      // Shown as read: what pruning confirms below comes after.
      if (current()) await dispatch.connections.set({ initialized: true })

      // Pruned only where the cache says a connection's target is gone (helpers/connectionHelper connectionGoneAt), and
      // that on access read since (no account locked) — an organization newly requiring more of this sign-in leaves its
      // devices out before any lock says so — and on an answer given after that.
      const gone = await dispatch.connections.gone(serviceIds)
      const confirmed = prune && gone.length > 0 && current() && (await dispatch.accounts.fetchAccess())
      const again = confirmed && current() ? await graphQLFetchConnections({ ids: serviceIds }) : 'ERROR'
      // Of the saved connections it asked for: one saved since (its device read meanwhile) is no part of it.
      const same = await dispatch.connections.sameTargets(serviceIds)
      if (again !== 'ERROR' && current() && same) {
        await write(again)
        // Only those the first read found gone and the confirmation reply itself left out — the cache vetoing any a newer
        // read found (helpers/connectionHelper): one the confirmation alone misses (a lock new since) stays.
        const answered = new Set<string>(
          (again?.data?.data?.login?.device || []).flatMap((d: any) => (d?.services || []).map((s: any) => s?.id))
        )
        if (current()) cleanOrphanConnections(gone.filter(id => !answered.has(id)))
      }
    },

    // Whether the saved connections read now are these.
    async sameTargets(serviceIds: string[], state): Promise<boolean> {
      const now = getFetchConnectionIds(state)
      return now.length === serviceIds.length && now.every(id => serviceIds.includes(id))
    },

    // The saved connections among these whose target the cache says is gone, as the store is now.
    async gone(serviceIds: string[], state): Promise<string[]> {
      return goneConnections(state, serviceIds)
    },

    /** A service read by its id and found gone (a read stamped `at`): its saved connection forgotten — unless a read of
     *  its device newer than that one holds it (models/itemCache). */
    async forgetIfGone({ id, at }: { id: string; at: number }, state) {
      // Held by a newer read in any cache — the saved connections' devices, or an account's — it stands.
      const newer = Object.values(state.devices || {}).some(model =>
        Object.values(model?.items || {}).some(entry => entry.at > at && entry.item?.services?.some(s => s.id === id))
      )
      if (newer) return
      dispatch.connections.forget(id)
    },

    async updateFromServices({ devices, accountId }: { devices: IDevice[]; accountId: string }) {
      await dispatch.connections.updateConnectionState({ devices, accountId })
      await dispatch.connections.updateCLI()
    },

    async updateConnectionState({ devices }: { devices: IDevice[]; accountId: string }, state) {
      let lookup = getConnectionLookup(state)
      let result: IConnection[] = []

      devices.forEach(d => {
        d.services.forEach(async s => {
          let connection = structuredClone(lookup[s.id])
          const online = s.state === 'active'

          // add / update enabled connect links
          if (s.link?.enabled && s.link.web) {
            connection = connection || newConnection(s)
            connection = {
              ...connection,
              id: s.id,
              deviceID: d.id,
              name: connection.name || `${d.name} ${s.name}`,
              createdTime: s.link.created.getTime(),
              enabled: s.link.enabled,
              connectLink: s.link.enabled,
            }

            const url = urlParse(s.link.url)
            if (url.host) connection.host = url.host
            if (url.port) connection.port = parseInt(url.port, 10)
            if (s.link.password) connection.password = s.link.password
          }

          if (connection) {
            // assign account id
            connection.accountId = accountFromDevice(
              state,
              d.owner.id,
              d.access.map(a => a.id)
            )

            // disable connection if service is offline
            if (!online && !connection.connectLink && connection.enabled) {
              console.log('DISABLING OFFLINE CONNECTION', connection.name)
              await dispatch.connections.disconnect({ connection })
            }

            // remove connect links
            if (connection.connectLink && (!s.link || !s.link.enabled)) {
              console.log('UNLINK CONNECT LINK', s.id)
              connection.connectLink = DEFAULT_CONNECTION.connectLink
              connection.enabled = DEFAULT_CONNECTION.enabled
            }

            const app = selectApplication(state, s, connection)
            connection = updateImmutableData(connection, app)

            result.push(connection)
          }
        })
      })

      await dispatch.connections.mergeConnections(result)
    },

    async mergeConnections(connections: IConnection[], state) {
      if (!connections.length) return
      const all = state.connections.all
      // merge and remove new connections
      const updated = all.map(c => {
        const index = connections.findIndex(a => a.id === c.id)
        if (index >= 0) {
          const merged = { ...c, ...connections[index] }
          connections.splice(index, 1)
          return merged
        }
        return c
      })
      await dispatch.connections.setAll([...updated, ...connections])
    },

    async updateConnection(connection: IConnection, state) {
      const all = structuredClone(state.connections.all)

      let exists = false
      all.some((c, index) => {
        if (c.id === connection.id) {
          const transition = {
            id: connection.id,
            previous: {
              connected: c.connected,
              disconnecting: c.disconnecting,
              connecting: c.connecting,
              starting: c.starting,
              stopping: c.stopping,
              enabled: c.enabled,
            },
            incoming: {
              connected: connection.connected,
              disconnecting: connection.disconnecting,
              connecting: connection.connecting,
              starting: connection.starting,
              stopping: connection.stopping,
              enabled: connection.enabled,
            },
          }
          // Keep user-requested disconnect/stop transitions from regressing to
          // opposite transient states (e.g. "connecting") from out-of-order updates.
          if (c.disconnecting && connection.connected !== false) {
            connection = { ...connection, disconnecting: true, connecting: false, starting: false }
            console.log('HOLD DISCONNECTING TRANSITION', transition)
          }
          if (c.stopping && (connection.connecting || connection.starting || connection.connected)) {
            connection = { ...connection, stopping: true, connected: false, connecting: false, starting: false }
            console.log('HOLD STOPPING TRANSITION', transition)
          }
          if (c.disconnecting || connection.disconnecting || c.connected !== connection.connected) {
            console.log('CONNECTION TRANSITION UPDATE', transition)
          }
          all[index] = connection
          dispatch.connections.setAll(all)
          exists = true
          return true
        }
        return false
      })

      if (!exists) {
        all.push(connection)
        dispatch.connections.setAll(all)
      }
    },

    async updateCLI(_: void, state) {
      emit('connections', state.connections.all)
    },

    async restoreConnections(connections: IConnection[], state) {
      connections.forEach((connection, index) => {
        // data missing from cli if our connections file is lost
        if (!connection.owner || !connection.name) {
          console.log('CONNECTION MISSING DATA', connection.id)
          const [service] = selectById(state, undefined, connection.id)
          if (!connection.id) {
            delete connections[index]
            console.warn('No id found in connection')
          } else if (service) {
            let keep: string[] = [
              'host',
              'port',
              'enabled',
              'createdTime',
              'startTime',
              'endTime',
              'connected',
              'isP2P',
              'checklist',
              'restriction',
              'sessionId',
              'default',
            ]
            const picked = pickTruthy(keep, connection)
            connection = { ...newConnection(service), ...picked }
            setConnection(connection)
          } else if (!connection.port) {
            console.error(`No service or connection port found in connection ${connection.id}. Connection cleared.`)
            dispatch.connections.forget(connection.id)
          } else {
            console.warn(`No service found for connection ${connection.id}`)
            // @TODO fetch device if trying to restore a non-loaded connection
            // const device = await dispatch.devices.fetchSingle({ id: connection.id, hidden: true })
            // console.log('FETCHED DEVICE RETURNED:', device)
          }
        }
        // clear errors on connect
        if (connection.error && connection.connecting) {
          connection.error = undefined
        }
      })
      dispatch.connections.setAll(connections.filter(c => !!c))
    },

    async queueEnable({ serviceIds, enabled }: { serviceIds: string[]; enabled: boolean }) {
      const queue: IConnection[] = serviceIds.map(id => ({ id, enabled }))
      await dispatch.connections.set({ queue })
      dispatch.connections.checkQueue()
    },

    async checkQueue(_: void, state) {
      if (!state.connections.queue.length) {
        await dispatch.connections.set({ queueFinished: true })
        return
      }

      const queue = [...state.connections.queue]
      const trigger = queue.shift()

      if (!trigger) return

      const [service] = selectById(state, undefined, trigger.id)
      const connection = selectConnection(state, service)

      let different = false
      Object.keys(trigger).forEach(key => {
        if (trigger[key] !== connection[key]) {
          different = true
        }
      })

      console.log('QUEUE', { id: trigger.id, changing: Object.keys(trigger), connection: connection.id })
      console.log('NEXT', { different })

      if (different) {
        if (trigger.enabled) dispatch.connections.connect({ ...connection, ...trigger, autoStart: true })
        else dispatch.connections.disconnect({ connection: { ...connection, ...trigger } })
      }

      dispatch.connections.set({ queue })
      setTimeout(dispatch.connections.checkQueue, 200)
    },

    async proxyConnect(connection: IConnection, state): Promise<any> {
      const accountId = connectionAccount(state, connection)
      const proxyConnection = {
        ...connection,
        createdTime: Date.now(),
        startTime: Date.now(),
        connecting: true,
      }

      setConnection(proxyConnection)
      const result = await graphQLConnect(connection.id, connection.publicRestriction)

      if (result === 'ERROR') {
        connection.error = { message: 'An error occurred connecting. Please ensure that the device is online.' }
        setConnection(connection)
        dispatch.ui.clearAutoLaunch(connection.id)
        if (connection.deviceID) dispatch.devices.fetchSingleFull({ id: connection.deviceID, accountId })
      } else {
        const data = result?.data?.data?.connect
        console.log('PROXY CONNECTED', { id: connection.id, sessionId: data?.id })
        setConnection({
          ...proxyConnection,
          ready: true,
          connecting: false,
          connected: true,
          error: undefined,
          isP2P: false,
          startTime: data.created,
          sessionId: data.id,
          timeout: data.timeout / 60,
          port: data.port,
          host: data.host,
        })
      }
    },

    async proxyDisconnect(connection: IConnection) {
      const disconnecting = {
        ...connection,
        enabled: false,
        disconnecting: true,
        connecting: false,
        starting: false,
      }
      const disconnected = { ...disconnecting, connected: false, disconnecting: false, ready: false }
      setConnection(disconnecting)

      if (!connection.sessionId) {
        console.warn('No sessionId for connection to proxy disconnect', connection.id)
        setConnection(disconnected)
        return
      }

      const result = await graphQLDisconnect(connection.id, connection.sessionId)

      if (result === 'ERROR') {
        setConnection(connection)
      } else {
        setConnection(disconnected)
        console.log('PROXY DISCONNECTED', connection.id)
      }
    },

    async setConnectLink(connection: IConnection, state) {
      const accountId = connectionAccount(state, connection)
      const creating: IConnection = { ...connection, connectLink: connection.enabled, updating: true }

      console.log('SET CONNECT LINK', { id: connection.id, enabled: connection.enabled })

      dispatch.connections.updateConnection(creating)
      const result = await graphQLSetLink({
        serviceId: connection.id,
        enabled: connection.enabled,
        password: REGEX_HIDDEN_PASSWORD.test(connection.password || '')
          ? undefined
          : connection.password?.trim() || null,
      })

      if (result === 'ERROR' || 'reason' in result || !result?.data?.data?.setConnectLink?.url) {
        const reason = result !== 'ERROR' && 'reason' in result ? result.reason : ''
        dispatch.connections.patchConnection({
          id: connection.id,
          error: { message: reason || 'Persistent connection update failed. Please contact support.' },
          updating: false,
        })
        dispatch.devices.fetchSingleFull({ id: connection.id, isService: true, accountId })
        return
      }

      const data = result?.data?.data?.setConnectLink
      const url = urlParse(data?.url)

      setConnection({
        ...creating,
        updating: undefined,
        enabled: !!data?.enabled,
        createdTime: new Date(data.created).getTime(),
        port: url.port ? parseInt(url.port, 10) : undefined,
        host: url.hostname || undefined,
        error: undefined,
        starting: false,
        isP2P: false,
      })

      await dispatch.devices.updateService({
        id: connection.id,
        set: {
          link: {
            ...data,
            created: new Date(data.created),
          },
        },
      })

      dispatch.connections.set({ updating: false })
    },

    async removeConnectLink(connection: IConnection | undefined, state) {
      if (!connection) return console.warn('No connection to disconnect')
      const accountId = connectionAccount(state, connection)

      dispatch.connections.setConnectLink({ ...connection, enabled: false })
      dispatch.devices.updateService({ id: connection.id, set: { link: undefined } })
      const result = await graphQLRemoveLink(connection.id)

      if (result === 'ERROR') {
        dispatch.connections.patchConnection({
          id: connection.id,
          error: { message: 'An error occurred removing your persistent connection. Please contact support.' },
        })
      }

      await dispatch.devices.fetchSingleFull({ id: connection.id, isService: true, accountId })
    },

    // `asked`: the person said yes to an address anyone can open (components/PublicAddressConfirm).
    async connect({ asked, ...connection }: IConnection & { asked?: boolean }, state) {
      connection = structuredClone(connection)
      const [service] = selectById(state, undefined, connection.id)
      // A web service opened at its web address (services/webAddress) has no connection. One of a network's started
      // together is made ready, nothing opened; one asked for with no click — a link, on arrival — is opened from its
      // page, a tab being only a click's to open.
      const target = webTarget(state, service, connection)
      // Where whether it is could not be checked nothing is connected: its proxy connection would be anyone's to use.
      const atAddress = !!target && target.web !== false && (await decideWebAddress(target))
      // Non-web and legacy-fleet connections may not have asked for device
      // information yet. Wait for policy before confirmation or auto-start.
      const proxyAllowed =
        (connection.public || !browser.hasBackend) && target?.deviceID
          ? await within(readPublicProxy(target.deviceID, target.id), WEB_ADDRESS_WAIT_MS)
          : true
      if (atAddress === 'DIRECT' || proxyAllowed === false) {
        dispatch.ui.clearAutoLaunch(connection.id)
        const message = i18n.t('endpoints.directOnly', {
          defaultValue: 'Public proxy is off. Use the Remote.It app to connect directly.',
        })
        if (connection.autoStart)
          setConnection({ ...connection, enabled: false, autoStart: undefined, error: { message } })
        else if (target && target.web && !window.location.hash.includes(target.id))
          dispatch.ui.set({ redirect: `/devices/${target.deviceID}/${target.id}/connect` })
        else dispatch.ui.set({ errorMessage: message })
        return false
      }
      if (atAddress !== false || proxyAllowed === undefined) dispatch.ui.clearAutoLaunch(connection.id)
      if (atAddress === undefined || proxyAllowed === undefined) {
        const message = i18n.t('webAddress.unchecked', {
          defaultValue: 'Could not check how this service opens, so it was not connected. Try again.',
        })
        if (connection.autoStart)
          setConnection({ ...connection, enabled: false, autoStart: undefined, error: { message } })
        else dispatch.ui.set({ errorMessage: message })
        return false
      }
      if (target && atAddress) {
        if (connection.autoStart) {
          const ready = await readyWebAddress(target.id)
          if (ready !== UNSUPPORTED) {
            const error =
              ready === true
                ? undefined
                : {
                    message:
                      ready.reason ||
                      i18n.t('webAddress.failed', { defaultValue: 'Couldn’t open the web address. Try again.' }),
                  }
            if (error || connection.error) setConnection({ ...connection, enabled: false, autoStart: undefined, error })
            return false
          }
        } else {
          if (!window.location.hash.includes(target.id))
            dispatch.ui.set({ redirect: `/devices/${target.deviceID}/${target.id}/connect` })
          return false
        }
      }
      // An address anyone who has it can open is asked about first, whatever asked for the connection: a page, a row, a
      // chip, a request on arrival. The yes comes back here. A network's started together are not asked about.
      if (asked) {
        // Started meanwhile by something else, as it is now: not a second time, which would leave an address nothing
        // shows.
        const now = store.getState().connections?.all?.find(c => c.id === connection.id)
        if (now?.enabled || now?.connecting || now?.starting) return false
      } else if (!connection.autoStart) {
        // By the types as they are now, read where they are not yet, and waited on no longer than a person would.
        let anyone = opensToAnyone(store.getState(), service, connection)
        if (anyone === undefined) {
          await within(dispatch.applicationTypes.fetchAll(), WEB_ADDRESS_WAIT_MS)
          anyone = opensToAnyone(store.getState(), service, connection)
        }
        // Where whether it is could not be read nothing is connected: it may be anyone's to open, with nothing asked.
        if (anyone === undefined) {
          dispatch.ui.set({
            errorMessage: i18n.t('webAddress.unchecked', {
              defaultValue: 'Could not check how this service opens, so it was not connected. Try again.',
            }),
          })
          return false
        }
        if (anyone) {
          // One question at a time: what is being asked is not replaced under the person's hand.
          if (!store.getState().ui?.publicAddressAsked)
            dispatch.ui.set({ publicAddressAsked: { connection, name: service?.name || connection.name || '' } })
          return false
        }
      }
      if (connection.autoLaunch && !connection.autoStart) dispatch.ui.set({ autoLaunch: connection.id })
      else dispatch.ui.clearAutoLaunch(connection.id)
      connection.online = service ? service?.state === 'active' : connection.online
      connection.host = undefined
      connection.error = undefined
      connection.autoStart = undefined
      connection.checkpoint = undefined
      connection.stopLock = undefined
      connection.enabled = true
      connection.ready = false

      if (connection.public || !browser.hasBackend) {
        dispatch.connections.proxyConnect(connection)
        return
      }

      connection.starting = true
      connection.host = state.backend.preferences.useCertificate
        ? `${connection.name}.${CERTIFICATE_DOMAIN}`
        : IP_PRIVATE
      dispatch.connections.updateConnection(connection)
      emit('service/connect', connection)
      heartbeat.connect()
    },

    async disconnect({ connection, forceStop }: { connection?: IConnection; forceStop?: boolean }) {
      if (!connection) {
        console.warn('No connection to disconnect')
        return
      }
      console.log('DISCONNECT REQUEST', {
        id: connection.id,
        forceStop,
        connected: connection.connected,
        disconnecting: connection.disconnecting,
        connecting: connection.connecting,
        starting: connection.starting,
      })
      dispatch.ui.clearAutoLaunch(connection.id)

      if (connection.public || !browser.hasBackend) {
        dispatch.connections.proxyDisconnect(connection)
        return
      }

      if (connection.connected && !forceStop) {
        connection = { ...connection, disconnecting: true, connecting: false, starting: false }
        dispatch.connections.patchConnection({
          id: connection.id,
          disconnecting: true,
          connecting: false,
          starting: false,
        })
        emit('service/disconnect', connection)
      } else {
        const stopUpdate: Pick<
          IConnection,
          'stopping' | 'stopLock' | 'error' | 'enabled' | 'disconnecting' | 'connecting' | 'starting'
        > = {
          stopping: true,
          stopLock: Date.now(),
          error: undefined,
          enabled: false,
          disconnecting: false,
          connecting: false,
          starting: false,
        }
        connection = { ...connection, ...stopUpdate }
        dispatch.connections.patchConnection({ id: connection.id, ...stopUpdate })
        emit('service/stop', connection)
      }
      heartbeat.disconnect()
    },

    async survey({ rating, connection }: { rating: number; connection: IConnection }) {
      if (!connection.sessionId) return
      const result = await graphQLSurvey(connection.id, connection.sessionId, rating)
      if (result === 'ERROR' || !result?.data?.data?.rateConnection) {
        dispatch.ui.set({
          errorMessage: i18n.t('notices:connection.surveyFailed', {
            defaultValue: 'Connection survey submission failed. Please contact support.',
          }),
        })
      }
    },

    async forget(id: string, state) {
      const { set } = dispatch.connections
      const { all } = state.connections
      set({ all: all.filter(c => c.id !== id) })
      if (state.auth.backendAuthenticated) emit('service/forget', { id })
    },

    async clear(id: string, state) {
      const { set } = dispatch.connections
      const { all } = state.connections
      set({ all: all.filter(c => c.id !== id) })
      if (state.auth.backendAuthenticated) emit('service/clear', { id })
    },

    async clearByDevice(deviceId: string, state) {
      const { clear, disconnect } = dispatch.connections
      const { all } = state.connections
      all.forEach(async connection => {
        if (connection.deviceID === deviceId) {
          if (connection.connected) await disconnect({ connection })
          await clear(connection.id)
        }
      })
    },

    async clearRecent(_: void, state) {
      const { set } = dispatch.connections
      const { all } = state.connections
      if (state.auth.backendAuthenticated) emit('service/clearRecent')
      else set({ all: all.filter(c => c.enabled && c.online) })
    },

    async onClose(connection: IConnection, state) {
      const app = selectApplication(state, undefined, connection)
      if (connection.launched && connection.autoClose && app.disconnectString) {
        console.log('ON CONNECTION CLOSE', { connection: connection.id, launchType: app.launchType })
        emit('launch/app', app.disconnectString, app.launchType)
        await sleep(2000)
      }
      dispatch.connections.patchConnection({ id: connection.id, launched: false })
    },

    async setAll(all: IConnection[]) {
      all.sort((a, b) => alphaSort(a.name, b.name))
      dispatch.connections.set({ all: [...all] }) // to ensure we trigger update
    },
  }),
  reducers: {
    reset(state: IConnectionsState) {
      state = { ...defaultState }
      return state
    },
    set(state: IConnectionsState, params: Partial<IConnectionsState>) {
      Object.keys(params).forEach(key => {
        state[key] = params[key]
      })
      return state
    },
    patchConnection(state: IConnectionsState, params: Partial<IConnection> & { id: string }) {
      const index = state.all.findIndex(c => c.id === params.id)
      if (index >= 0) state.all[index] = { ...state.all[index], ...params }
      return state
    },
  },
})

/** The account a connection's device is read in: the one it was made in, else the signed-in person's own — where
 *  accountFromDevice puts a device no account here owns or is shared. */
function connectionAccount(state: State, connection: IConnection): string {
  return connection.accountId || state.auth.user?.id || ''
}
