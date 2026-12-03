import { emit } from '../services/Controller'
import { ANONYMOUS_MANUFACTURER_CODE, REGEX_CONNECTION_NAME, REGEX_CONNECTION_TRIM } from '../constants'
import { DEFAULT_CONNECTION } from '@common/constants'
import { Application, getApplicationType } from '@common/applications'
import { State, store } from '../store'
import { selectEnabledConnections } from '../selectors/connections'
import { selectActiveUser } from '../selectors/accounts'
import { getAllDevices } from '../selectors/devices'
import { cacheItems } from '../models/itemCache'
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
    console.warn('Connection missing data. Set failed', connection, error.stack)
    return false
  }
  if (!browser.hasBackend) {
    connections.updateConnection({ ...connection, default: false })
  } else if (auth.backendAuthenticated) {
    emit('connection', { ...connection, default: false })
  }
}

export function clearConnectionError(connection: IConnection) {
  console.log('CLEAR ERROR', connection)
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

/** The saved connections among these ids no device held answers for: none the account lists show, nor the devices of
 *  saved connections (each as the newest read of it said: models/itemCache). Devices held hidden — read on their own —
 *  vouch for nothing now. */
export function orphanConnections(state: State, expectedIds: IService['id'][] = []): IService['id'][] {
  const saved = new Set(state.connections.all.map(connection => connection.id))
  const held = new Set(
    [
      ...getAllDevices(state).filter(d => !d.hidden),
      ...cacheItems(state.devices?.[CONNECTIONS_ACCOUNT]?.items),
    ].flatMap(d => d.services.map(s => s.id))
  )
  return expectedIds.filter(id => saved.has(id) && !held.has(id))
}

/** Saved connections no device answers for, dropped. Never while an account is locked: what only it reaches is left out
 *  of every answer (services/accessNeeds), so not knowing a connection's device is not that it is gone. Nor one a read
 *  newer than the one confirming it (`at`) found, in any cache, hidden or not (models/itemCache). */
export function cleanOrphanConnections(expectedIds?: IService['id'][], at = -Infinity) {
  const state = store.getState()
  if (!expectedIds?.length || state.ui.offline || Object.keys(state.accounts?.locks || {}).length) return
  const foundSince = new Set(
    Object.values(state.devices || {}).flatMap((model: any) =>
      Object.values(model?.items || {})
        .filter((entry: any) => entry.item && entry.at > at)
        .flatMap((entry: any) => entry.item.services?.map((s: IService) => s.id) || [])
    )
  )
  orphanConnections(state, expectedIds)
    .filter(id => !foundSince.has(id))
    .forEach(id => {
      store.dispatch.connections.forget(id)
      console.log('FORGET ORPHANED CONNECTION', id)
    })
}
