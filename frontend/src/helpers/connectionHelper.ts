import { emit } from '../services/Controller'
import { ANONYMOUS_MANUFACTURER_CODE, REGEX_CONNECTION_NAME, REGEX_CONNECTION_TRIM } from '../constants'
import { DEFAULT_CONNECTION } from '@common/constants'
import { Application, getApplicationType } from '@common/applications'
import { State, store } from '../store'
import { selectEnabledConnections } from '../selectors/connections'
import { selectActiveUser } from '../selectors/accounts'
import { cacheGoneAt, cacheItems } from '../models/itemCache'
import { CONNECTIONS_ACCOUNT } from '../models/accountScope'
import { selectById } from '../selectors/devices'
import browser from '../services/browser'

export function connectionState(instance?: IService | IDevice, connection?: IConnection): IConnectionState {
  if (instance?.state === 'inactive') return 'offline'
  if (connection) {
    if (connection.starting) return 'starting'
    if (connection.disconnecting) return 'disconnecting'
    if (connection.stopping) return 'stopping'
    if (connection.connecting) return 'connecting'
    if (connection.connected) return 'connected'
    if (connection.enabled) return 'ready'
  }
  return 'online'
}

/** Whether starting this connection makes an address anyone who has it can open: a web service's, through a public
 *  address, not on yet. The one rule for it. Such a connection is asked about first, wherever it is started from
 *  (models/connections connect, components/PublicAddressConfirm). Undefined where it cannot be said: a web service is
 *  one the cloud proxies as web (models/applicationTypes isReverseProxy), which is not known until its types are read. */
export function opensToAnyone(state: State, service?: IService, connection?: IConnection): boolean | undefined {
  const isPublic = !browser.hasBackend || !!connection?.public
  if (!isPublic || connection?.enabled || connection?.connecting || connection?.connectLink) return false
  const typeID = service?.typeID ?? connection?.typeID
  const types = state.applicationTypes.all
  if (!typeID) return false
  return types?.length ? !!types.find(type => type.id === typeID)?.proxy : undefined
}

export function getManufacturerType(code?: number, reverseProxy?: boolean): ISession['manufacturer'] {
  if (code === ANONYMOUS_MANUFACTURER_CODE) {
    return reverseProxy ? 'ANONYMOUS' : 'KEY'
  }
  return 'UNKNOWN'
}

export function getManufacturerUser(code?: number, reverseProxy?: boolean): IUserRef | undefined {
  if (code === ANONYMOUS_MANUFACTURER_CODE) {
    return reverseProxy ? { id: 'ANON', email: 'Anonymous' } : { id: 'KEY', email: 'Service Key' }
  }
  return undefined
}

export function isSecureReverseProxy(template?: string) {
  if (!template) return null
  if (template.startsWith('https:')) return true
  if (template.startsWith('http:')) return false
  return null
}

export function isFileToken(token: string) {
  return token === 'path' || token === 'app' || token.toLowerCase().includes('file')
}

// What a launch asked for and was given — an ssh username — kept with the person, in their cloud attributes, so the
// next launch of this service asks again nowhere. A file path is this machine's alone, and stays out.
export function saveLaunchTokens(serviceId: string | undefined, tokens: ILookup<string>) {
  const kept = Object.fromEntries(Object.entries(tokens).filter(([token, value]) => value && !isFileToken(token)))
  if (!serviceId || !Object.keys(kept).length) return
  const launch: ILookup<ILookup<string>> = store.getState().user.attributes?.launch || {}
  store.dispatch.user.setAttribute({ launch: { ...launch, [serviceId]: { ...launch[serviceId], ...kept } } })
}

/** The connection an event is about: its service, or the session it names — only when it names one, or every connection
 *  that has no session yet would match an event that has none. */
export function findLocalConnection(state: State, id: string, sessionId: string | undefined) {
  return state.connections.all.find(c => c.id === id || (!!sessionId && c.sessionId === sessionId))
}

export function newConnection(service?: IService | null): IConnection {
  const state = store.getState()
  const user = selectActiveUser(state)
  const cd: ILookup<any> = state.user.attributes?.connectionDefaults?.[service?.typeID || '']
  let routeType: IRouteType = service?.attributes.route || cd?.route || 'failover'
  if (!browser.hasBackend) routeType = 'public'

  let connection: IConnection = {
    ...DEFAULT_CONNECTION,
    ...routeTypeToSettings(routeType),
    owner: { id: user?.id || '', email: user?.email || 'Unknown' },
    autoLaunch: cd?.autoLaunch === undefined ? getApplicationType(service?.typeID || 0)?.autoLaunch : cd.autoLaunch,
    autoClose: getApplicationType(service?.typeID || 0)?.autoClose,
  }

  if (service) {
    const [_, device] = selectById(state, undefined, service.deviceID)
    connection = {
      ...connection,
      name: service.subdomain,
      id: service.id,
      deviceID: service.deviceID,
      owner: device?.owner || connection.owner,
      accountId: device?.accountId || user.id,
      online: service.state === 'active',
      typeID: service.typeID,
      targetHost: service.attributes.targetHost,
      description: service.attributes.description,
      disableSecurity: isSecureReverseProxy(service?.attributes.launchTemplate || cd?.launchTemplate) === false,
    }
    if (service.attributes.defaultPort && !usedPorts(state).includes(service.attributes.defaultPort)) {
      connection.port = service.attributes.defaultPort
    }
  }

  return connection
}

export function updateImmutableData(connection: IConnection, app?: Application): IConnection {
  if (!app) return connection
  let identity: ILookup<string> | undefined

  if (app.sshConfig) {
    const { lookup, tokens } = app
    identity = Object.fromEntries(tokens.map(token => [token, lookup?.[token]]))
  }

  return {
    ...connection,
    online: app.service?.state === 'active',
    typeID: app.service?.typeID,
    identity,
  }
}

export function routeTypeToSettings(route: IRouteType) {
  return {
    failover: route !== 'p2p',
    proxyOnly: route === 'proxy',
    public: route === 'public',
  }
}

export function usedPorts(state: State) {
  return state.connections.all.map(c => c.port)
}

export function launchDisabled(connection?: IConnection) {
  if (!connection) return true
  return !!(
    (connection.launchType === 'COMMAND' && !browser.hasBackend) ||
    connection.launchType === 'NONE' ||
    !connection.enabled ||
    !connection.online
  )
}

export function launchSettingHidden(connection?: IConnection) {
  if (!connection) return true
  return !!(
    (connection.launchType === 'COMMAND' && !browser.hasBackend) ||
    connection.connectLink ||
    connection.launchType === 'NONE'
  )
}

export const validPort = (event: React.ChangeEvent<HTMLTextAreaElement | HTMLInputElement>) => {
  const port = Math.max(0, Math.min(+event.target.value, 65535))
  return isNaN(port) ? 0 : port
}

export function updateConnection(app: Application, connection: IConnection) {
  app.connection = connection
  connection = updateImmutableData(connection, app)
  setConnection(connection)
}

export function setConnection(connection: IConnection) {
  const { auth } = store.getState()
  const { connections } = store.dispatch

  if (!connection.id || !connection.name || !connection.deviceID) {
    var error = new Error()
    console.warn(
      'Connection missing data. Set failed',
      { id: connection.id, deviceID: connection.deviceID },
      error.stack
    )
    return false
  }
  if (!browser.hasBackend) {
    connections.updateConnection({ ...connection, default: false })
  } else if (auth.backendAuthenticated) {
    emit('connection', { ...connection, default: false })
  }
}

export function clearConnectionError(connection: IConnection) {
  console.log('CLEAR ERROR', connection.id)
  setConnection({ ...connection, error: undefined })
}

export function getFetchConnectionIds(state: State) {
  const thisId = state.backend.thisId
  const serviceIds = selectEnabledConnections(state).map(c => {
    // @TODO see if it would be better to put the connections into the correct accountId device model
    // console.log('connection ids', c.id, c.accountId)
    return c.id
  })
  if (thisId && !serviceIds.includes(thisId)) serviceIds.push(thisId)
  return serviceIds
}

export function getRoute(connection: IConnection): IRouteType {
  return connection.public ? 'public' : connection.proxyOnly ? 'proxy' : connection.failover ? 'failover' : 'p2p'
}

export function getConnectionSessionIds() {
  const { all } = store.getState().connections
  return all.map(c => c.sessionId)
}

export function getConnectionLookup(state: State) {
  const { all } = state.connections
  return all.reduce((result: ConnectionLookup, c: IConnection) => {
    result[c.id] = c
    return result
  }, {})
}

export function getEndpoint(name?: string, port?: number) {
  if (!name) {
    name = 'Connecting...'
    port = undefined
  }

  return name + (port ? ':' + port : '')
}

export function copyReady(connection?: IConnection) {
  return !!(connection?.connectLink || connection?.ready)
}

export function sanitizeUrl(name: string) {
  return name?.toLowerCase().replace(REGEX_CONNECTION_NAME, '-').replace(REGEX_CONNECTION_TRIM, '')
}

/** When the server said a saved connection's target is gone, as the cache holds it (models/itemCache): its device found
 *  gone, or left out of a complete read of the saved connections' devices, or read without its service. None while that
 *  is not known — the connection is shown — nor where any cache holds the service from a read newer than that. */
export function connectionGoneAt(state: State, connection: IConnection): number | undefined {
  const cache = state.devices?.[CONNECTIONS_ACCOUNT]?.items
  const deviceId = connection.deviceID
  // No device known (a connection restored from the CLI): gone where a complete read left out every device holding it.
  if (!deviceId) {
    if (cacheItems(cache).some(device => device.services?.some(service => service.id === connection.id))) return
    const mark = cache?.['']
    return mark && foundSince(state, connection.id, mark.at) ? undefined : mark?.at
  }
  const entry = cache?.[deviceId]
  const goneAt = entry?.item
    ? entry.item.services?.some(service => service.id === connection.id)
      ? undefined
      : entry.at
    : cacheGoneAt(cache, deviceId)
  if (goneAt === undefined) return
  return foundSince(state, connection.id, goneAt) ? undefined : goneAt
}

// Whether any cache holds this service from a read no older than `at` — the very read that left its device out
// included: a service moved to another device (a jump service made a virtual device) is found under its new one.
const foundSince = (state: State, serviceId: string, at: number) =>
  Object.values(state.devices || {}).some(model =>
    Object.values(model?.items || {}).some(
      held => held.item && held.at >= at && held.item.services?.some(service => service.id === serviceId)
    )
  )

/** The saved connections (of these ids, or all) whose target the cache says is gone (connectionGoneAt). */
export function goneConnections(state: State, ids?: IService['id'][]): IService['id'][] {
  return state.connections.all
    .filter(connection => (!ids || ids.includes(connection.id)) && connectionGoneAt(state, connection) !== undefined)
    .map(connection => connection.id)
}

/** Saved connections whose target the cache says is gone, dropped. Never while an account is locked: what only it reaches
 *  is left out of every answer (services/accessNeeds), so not finding a connection's device is not that it is gone. */
export function cleanOrphanConnections(ids?: IService['id'][]) {
  const state = store.getState()
  if (state.ui.offline || Object.keys(state.accounts?.locks || {}).length) return
  goneConnections(state, ids).forEach(id => {
    store.dispatch.connections.forget(id)
    console.log('FORGET ORPHANED CONNECTION', id)
  })
}
