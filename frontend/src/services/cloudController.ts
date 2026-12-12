import ReconnectingWebSocket from 'reconnecting-websocket'
import structuredClone from '@ungap/structured-clone'
import CloudTimes from './CloudTimes'
import network from '../services/Network'
import { selectJob } from '../selectors/scripting'
import { AxiosResponse } from 'axios'
import { isReverseProxy } from '../models/applicationTypes'
import { getAccountIds, accountFromDevice } from '../models/accounts'
import { getWebSocketURL, getTestHeader } from '../helpers/apiHelper'
import { DEVICE_TYPE } from '@common/applications'
import { getToken } from './remoteit'
import { oidcAccessToken } from './oidc'
import { resourceForEventsURL } from '../constants'
import { version } from '../helpers/versionHelper'
import { store } from '../store'
import { notify } from './Notifications'
import { productFullEventFields } from './productMaxDevices'
import { selectById } from '../selectors/devices'
import { combinedName } from '@common/nameHelper'
import {
  setConnection,
  findLocalConnection,
  getManufacturerType,
  getManufacturerUser,
} from '../helpers/connectionHelper'
import { selectActiveAccountId } from '../selectors/accounts'
import { graphQLGetErrors } from './graphQL'
import { agent } from './browser'
import { emit } from './Controller'
import { CONNECTIONS_ACCOUNT } from '../models/accountScope'
import type { IDeviceState } from '../models/devices'
import { deviceRows } from '../models/deviceCache'
import { cached, writtenNow } from '../models/itemCache'
import { listState } from '../models/lists'

const stateTimes = new CloudTimes()
const connectTimes = new CloudTimes()

// D11a (permitteer docs/remoteit-desktop-login.md Phase 4c): the events stream is SOMETIMES its own
// audience (resourceForEventsURL says when); otherwise it presents the graphql token — on the
// unified front that is the right audience, not a stand-in, and on the legacy shared-domain URL the
// authorizer's dual-accept window admits it until that contract retires.
export async function wsAuthorization(): Promise<string> {
  const resource = resourceForEventsURL(getWebSocketURL() || '')
  if (!resource) return await getToken()
  const token = await oidcAccessToken(resource)
  return token ? 'Bearer ' + token : ''
}

/* Every account's list that holds a device, each with its own copy: a device the user owns and shares with an
   organization they are in is in both lists. An event about it comes once, so what it says of the device goes into
   every copy — the one shown when the user switches accounts included. The accounts' lists alone: not those kept
   beside them by other names. */
export function copiesOf(state: any, deviceId?: string): [accountId: string, device: IDevice][] {
  if (!deviceId) return []
  const accounts = getAccountIds(state)
  return Object.entries<IDeviceState>(state.devices || {}).flatMap(([accountId, list]) => {
    if (!accounts.includes(accountId)) return []
    // Verified copies only: one a list left out since (unverified) no longer says the account reaches it.
    const device = cached(list?.items, deviceId)
    return device && !device.unverified ? [[accountId, device] as [string, IDevice]] : []
  })
}

/** The accounts whose lists hold a device (copiesOf); where none does, the one the event was found in. */
function accountsOf(deviceId: string | undefined, fallback: string): string[] {
  const held = copiesOf(store.getState(), deviceId).map(([accountId]) => accountId)
  return held.length ? held : [fallback]
}

class CloudController {
  initialized: boolean = false
  socket?: ReconnectingWebSocket
  token?: string
  pingInterval = 5 * 60 * 1000 + Math.floor(Math.random() * 60 * 1000) // 5 + random 60 seconds
  pongReceived: number = Date.now()
  timer?: NodeJS.Timeout

  // Idempotent: connect() is a no-op when the socket is up, so a second signedIn()
  // recovers a closed socket rather than returning early and leaving it dead.
  init() {
    this.connect()
    if (this.initialized) return
    network.on('connect', this.reconnect)
    network.on('disconnect', this.close)
    this.initialized = true
  }

  log(...args) {
    console.log(`%cCLOUD SOCKET ${args[0]}`, 'color:cyan;font-weight:bold', ...args.slice(1))
  }

  connect() {
    if (this.socket instanceof ReconnectingWebSocket) {
      this.log('ALREADY CONNECTED')
      return
    }

    const url = getWebSocketURL()

    if (!navigator.onLine || !url) return

    this.log('CONNECT', url, this.socket)
    if (url) {
      this.socket = new ReconnectingWebSocket(url, [], {})
      this.socket.addEventListener('open', this.onOpen)
      this.socket.addEventListener('message', this.onMessage)
      this.socket.addEventListener('close', this.onClose)
      this.socket.addEventListener('error', this.onError)
    }
  }

  startPing() {
    if (this.timer) clearInterval(this.timer)
    this.log('START PING', this.pingInterval)
    // reset the pong clock so a stale timestamp from a previous connection
    // doesn't make the first ping of this one look unanswered
    this.pongReceived = Date.now()
    this.timer = setInterval(this.ping, this.pingInterval)
  }

  ping = () => {
    const timeSincePong = Date.now() - this.pongReceived
    if (timeSincePong > this.pingInterval * 2) {
      this.log('NO PONG RECEIVED')
      this.reconnect()
      return
    }
    this.log('PING')
    this.socket?.send('ping')
  }

  reconnect = () => {
    if (store.getState().auth.authenticated) {
      this.log('RECONNECT')
      this.close()
      this.connect()
    }
  }

  close = () => {
    this.log('CLOSE')
    this.socket?.removeEventListener('open', this.onOpen)
    this.socket?.removeEventListener('message', this.onMessage)
    this.socket?.removeEventListener('close', this.onClose)
    this.socket?.removeEventListener('error', this.onError)
    this.socket?.close()
    delete this.socket
  }

  /**
   * Tear down for sign out. Unlike close(), which only drops the socket and
   * expects a network event to bring it back, this clears initialized and the
   * network listeners so the next signedIn() can init() from scratch.
   */
  reset = () => {
    this.log('RESET')
    this.close()
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
    network.off('connect', this.reconnect)
    network.off('disconnect', this.close)
    this.initialized = false
  }

  onClose = event => this.log('CLOSED', event)

  onError = error => this.log('ERROR', error)

  onOpen = event => {
    this.log('OPENED', event)
    this.authenticate()
    this.startPing()
  }

  authenticate = async () => {
    // Capture the socket before awaiting the token: signing out mid-flight replaces
    // it, and sending this subscribe on the successor would double up its
    // subscription - every device event would then be processed twice.
    const socket = this.socket
    const message = JSON.stringify({
      action: 'subscribe',
      // Opt in to bulk-frame delivery on the server. The notify Lambda
      // buffers events for ~200ms per connection and ships them in a
      // single `{events: [...]}` frame, instead of one frame per event.
      // This bypasses API Gateway's per-connection serialised send queue
      // (which caps at ~4 msg/sec) and is what makes a 300-device burst
      // land in seconds instead of ~2 minutes. Old clients that omit
      // this flag continue to receive single-event frames.
      supportsBatch: true,
      headers: {
        authorization: await wsAuthorization(),
        'User-Agent': `remoteit/${version} ${agent()}`,
        ...getTestHeader(),
      },
      query: `
      {
        event {
          type
          state
          action
          timestamp
          target {
            id
            name
            application
            platform
            owner {
              id
              email
            }
            device {
              id
              name
              created
            }
          }
          actor {
            id
            email
          }
          ... on DeviceStateEvent {
            target {
              id
              name
              application
              platform
              owner {
                id
                email
              }
              device {
                id
                name
                created
                access {
                  user {
                    id
                  }
                }
              }
            }
          }
          ... on DeviceConnectEvent {
            platform
            session
            source
            proxy
            manufacturer
            sourceGeo {
              city
              stateName
              countryName
            }
          }
          ... on DeviceShareEvent {
            scripting
            users {
              id
              email
            }
          }
          ... on DeviceTransferEvent {
            users {
              id
              email
            }
          }
          ... on DeviceJobEvent {
            job {
              id
              status
              owner {
                id
              }
            }
            jobDevice {
              id
              status
              device {
                id
              }
            }
          }
          ... on JobEvent {
            job {
              id
              status
              owner {
                id
              }
            }
          }
${await productFullEventFields()}
          ... on LicenseUpdatedEvent {
            owner {
              id
              email
            }
            plan {
              name
              product {
                name
              }
            }
            quantity
            expiration
          }
        }
      }`,
    })
    if (socket !== this.socket) {
      this.log('STALE AUTHENTICATE - SOCKET REPLACED')
      return
    }
    socket?.send(message)
  }

  onMessage = response => {
    this.log('MESSAGE\n', response.data)

    if (response.data === 'pong') {
      this.pongReceived = Date.now()
      return
    }

    if (response.data === 'OK') return

    // The server may bundle several GraphQL subscription results into a
    // single WS frame as `{events: [<payload>, <payload>, ...]}` when the
    // connection opted in via `supportsBatch: true` at subscribe time.
    // Decode once and dispatch each contained payload through the same
    // per-event pipeline as a legacy single-frame message — flattened
    // here so the rest of the app never sees the bulk envelope.
    let raw: any
    try {
      raw = JSON.parse(response.data)
    } catch (error) {
      console.warn('Event parsing error', response, error)
      return
    }

    if (raw && Array.isArray(raw.events)) {
      for (const payload of raw.events) {
        this.handleParsed(payload)
      }
      return
    }

    this.handleParsed(raw)
  }

  // Per-event handler shared by the legacy (single-frame) and bulk-frame
  // delivery paths. Accepts an already-parsed GraphQL response object
  // (`{data: {event: {...}}}` or `{errors: [...]}`); converting from the
  // raw WS string lives in `onMessage`.
  handleParsed = (payload: any) => {
    let event = this.toCloudEvent(payload)
    if (!event) return

    this.log('EVENT', event)
    event = this.update(event)
    notify(event)
  }

  errors(data) {
    const errors = graphQLGetErrors({ data } as AxiosResponse, true)
    return !!errors?.length
  }

  // Convert one parsed GraphQL subscription response (`{data: {event}}`)
  // into the `ICloudEvent` shape the rest of the desktop app consumes.
  // Pre-existing logic from `parse(response)`; only the input changed
  // from a raw WS response to an already-decoded object so the bulk
  // path can call this directly per array element.
  toCloudEvent(json: any): ICloudEvent | undefined {
    const state = store.getState()
    try {
      if (this.errors(json)) {
        console.error('CLOUD GRAPHQL WS ERROR', json.errors)
        this.log('ERROR', json.errors)
      }
      let event = json.data.event
      const reverseProxy = isReverseProxy(state, event.target[0]?.application)
      return {
        reverseProxy,
        type: event.type,
        state: event.state,
        action: event.action,
        timestamp: new Date(event.timestamp).getTime(),
        isP2P: !event.proxy,
        actor: getManufacturerUser(event.manufacturer, reverseProxy) || event.actor,
        users: event.users,
        owner: event.owner,
        authUserId: state.auth.user?.id || '',
        platform: event.platform,
        sessionId: event.session,
        source: event.source,
        geo: event.sourceGeo,
        quantity: event.quantity,
        manufacturer: event.manufacturer,
        manufacturerType: getManufacturerType(event.manufacturer, reverseProxy),
        expiration: event.expiration && new Date(event.expiration),
        plan: event.plan,
        // A product at its maximum of devices refused one (ProductFullEvent, where the API has it).
        product: event.product,
        productName: event.productName,
        maxDevices: event.maxDevices,
        via: event.via,
        job: {
          ...event.job,
          jobDevice: event.jobDevice,
          target: selectJob(state, event.job?.owner.id, event.job?.id),
        },
        target: event.target.map(t => {
          const [service, device] = selectById(state, undefined, t.id)
          const connection = findLocalConnection(state, t.id, event.session)
          return {
            id: t.id,
            name: combinedName(t, t.device),
            owner: t.owner,
            accountId: accountFromDevice(state, t.owner?.id, t.device?.access?.map(a => a.user.id) || []),
            typeID: t.application,
            platform: t.platform,
            deviceId: t.device?.id || device?.id,
            deviceCreated: new Date(t.device?.created),
            connection: structuredClone(connection),
            service: structuredClone(service),
            device: structuredClone(device),
          }
        }),
      }
    } catch (error) {
      console.warn('Event parsing error', json, error)
    }
  }

  update(event: ICloudEvent) {
    const dispatch = store.dispatch

    switch (event.type) {
      case 'DEVICE_STATE':
        // active | inactive
        const onlineState = event.state === 'active' ? 'active' : 'inactive'
        event.target.forEach(target => {
          if (stateTimes.outdated(event.timestamp, target.id)) return

          // Every account's copy of the device (copiesOf); where no list holds it, the one the event found.
          const held = copiesOf(store.getState(), target.device?.id)
          const copies: [string, IDevice][] = held.length
            ? held.map(([accountId, copy]) => [accountId, structuredClone(copy)])
            : target.device
            ? [[target.accountId, target.device]]
            : []
          copies.forEach(([, device]) => {
            // if device exists and is the target
            if (device.id === target.id) {
              device.state = onlineState
              device[onlineState === 'active' ? 'onlineSince' : 'offlineSince'] = event.timestamp
            } else {
              // if service exists and is the target
              device.services.forEach(service => {
                if (service.id === target.service?.id) {
                  service.state = onlineState
                }
              })
            }
          })

          // Update connection state
          // Only on change: on desktop this store copy can be older than the backend's and would overwrite it
          if (target.connection && target.connection.online !== (onlineState === 'active')) {
            target.connection.online = onlineState === 'active'
            setConnection(target.connection)
          }

          // if device exists: its presence alone, kept over a read of the whole device out now, which still lands
          // (models/itemCache cachePatch). One no account holds yet goes in as the event found it.
          const at = writtenNow()
          copies.forEach(([accountId, device]) => {
            // As above: the device where it is the target, else its service that is.
            const paths: ILookup<unknown> =
              device.id === target.id
                ? { state: onlineState, [onlineState === 'active' ? 'onlineSince' : 'offlineSince']: event.timestamp }
                : target.service?.id
                ? { [`services.${target.service.id}.state`]: onlineState }
                : {}
            if (held.length) dispatch.devices.patch({ accountId, id: device.id, paths, at })
            else dispatch.accounts.setDevice({ id: device.id, device, accountId })
            dispatch.devices.sortByState(accountId)
          })

          // A service not here yet, of a device that is: added since the device was read — or its add not yet in the
          // store, the device taking it up first. Read the device, whose service then has the state this event gave.
          if (!target.service && target.deviceId && target.id !== target.deviceId) {
            const [, loaded] = selectById(store.getState(), undefined, target.deviceId)
            const lists = copiesOf(store.getState(), target.deviceId).map(([accountId]) => accountId)
            const accounts = lists.length ? lists : loaded ? [target.accountId] : []
            accounts.forEach(accountId =>
              dispatch.devices.fetchSingleFull({ id: target.deviceId, hidden: true, silent: true, accountId })
            )
          }

          // New unknown device discovered
          if (!target.device && target.id === target.deviceId && onlineState === 'active') {
            const state = store.getState()
            const ownerId = target.owner?.id

            // Device created within one minute of the event
            if (
              ownerId &&
              ownerId === selectActiveAccountId(state) &&
              event.timestamp - target.deviceCreated.getTime() < 1000 * 60
            ) {
              if (state.ui.registrationCommand) dispatch.ui.set({ redirect: `/devices/${target.deviceId}` })
              dispatch.ui.set({ successMessage: `${target.name} registered successfully!` })
              dispatch.devices.fetchSingleFull({ id: target.deviceId, newDevice: true, accountId: ownerId })
            }
          }
        })
        break

      case 'DEVICE_CONNECT':
        // connected | disconnected
        emit('heartbeat') // sync with backend
        event.target.forEach(target => {
          if (connectTimes.outdated(event.timestamp, target.id)) return

          // Local connection state
          // proxyConnect owns an in-flight public connect: this host-less copy made auto launch prompt for the host,
          // and on desktop it can land after the connect result and overwrite it
          if (target.connection && !(target.connection.public && target.connection.connecting)) {
            if (target.connection.public) {
              target.connection.enabled = event.state === 'connected'
              if (event.state !== 'connected') {
                target.connection.endTime = Date.now()
                target.connection.ready = false
              }
            }
            target.connection.connected = event.state === 'connected'
            target.connection.connecting = false
            setConnection(target.connection)
          }

          // session state: in each account whose list holds the device (copiesOf), as sessions are read account by
          // account — else the account the event was found in
          if (event.state === 'connected') {
            const session: ISession = {
              id: event.sessionId,
              manufacturer: event.manufacturerType,
              reverseProxy: event.reverseProxy,
              timestamp: new Date(event.timestamp),
              source: event.source,
              platform: event.platform,
              isP2P: event.isP2P,
              user: event.actor,
              geo: event.geo,
              target: {
                id: target.id,
                accountId: target.accountId,
                deviceId: target.deviceId,
                platform: target.platform,
                name: target.name,
              },
            }
            accountsOf(target.deviceId, target.accountId).forEach(accountId =>
              dispatch.sessions.setSession({ ...session, target: { ...session.target, accountId } })
            )
          } else {
            dispatch.sessions.removeSession(event.sessionId)
          }
        })
        break

      case 'DEVICE_SHARE':
        // don't handle actions you've done
        if (event.authUserId === event.actor.id) break

        const state = store.getState()
        const accountIds = getAccountIds(state)
        const accountsTo = event.users.map(u => u.id).filter(id => accountIds.includes(id))
        const accountTo = accountsTo.length > 0

        // device unshared from me or my org: out of those accounts' lists alone — whoever else here has it (its owner,
        // another organization it is shared with) keeps it, and its connections; gone from here only when no one does
        if (accountTo && event.action === 'remove') {
          const ids = event.target.filter(target => target.typeID === DEVICE_TYPE).map(target => target.id)
          if (ids.length) dispatch.devices.cleanupFor({ ids, accountIds: accountsTo })
        }

        // device shared or updated with me or my org
        // — read into each of those accounts here, not whichever is being looked at
        else if (accountTo && ['add', 'update'].includes(event.action)) {
          event.target.forEach(target => {
            if (target.typeID === DEVICE_TYPE)
              accountsTo.forEach(accountId =>
                dispatch.devices.fetchSingleFull({ id: target.deviceId, newDevice: event.action === 'add', accountId })
              )
          })
        }
        break

      case 'JOB':
      case 'DEVICE_JOB':
        if (!event.job) break
        console.log('JOB EVENT', event.job)

        if (!event.job.target) {
          const state = store.getState()
          if (!listState(state, 'jobs', event.job.owner.id).loading)
            dispatch.jobs.fetchSingle({ accountId: event.job.owner.id, jobId: event.job.id })
          break
        }

        const jobDevice = event.job.jobDevice
        const jobDevices = event.job.target.jobDevices

        // As the event says, now: newer than every read of it sent before (models/itemCache).
        dispatch.jobs.write({
          at: writtenNow(),
          list: 'add',
          accountId: event.job.owner.id,
          jobs: [
            {
              ...event.job.target,
              status: event.job.status,
              jobDevices: jobDevice
                ? jobDevices.map(jd =>
                    jd.device.id === jobDevice.device.id ? { ...jd, status: jobDevice.status } : jd
                  )
                : jobDevices,
            },
          ],
        })

        // A run's event changes its job's counts, which only the job read again says (its runs are not all held).
        if (jobDevice) dispatch.jobs.refreshSoon({ accountId: event.job.owner.id, jobId: event.job.id })

        if (event.type === 'JOB' && event.job?.status === 'SUCCESS') {
          dispatch.jobs.fetchSingle({ accountId: event.job.owner.id, jobId: event.job.id })
        }

        break

      case 'DEVICE_REFRESH':
        // Each device, in every account's list that holds it (copiesOf): read again for each.
        const refresh: ILookup<string[]> = {}
        event.target.forEach(target => {
          // Check that it's the bulk service and that the device is loaded in the ui
          if (target.typeID !== DEVICE_TYPE || !target.device) return
          accountsOf(target.deviceId, target.accountId).forEach(accountId =>
            (refresh[accountId] ??= []).push(target.deviceId)
          )
        })
        Object.entries(refresh).forEach(([accountId, ids]) => {
          // avoid double loading device if on the device page
          const onPage = ids.filter(id => window.location.href.includes(id))
          onPage.forEach(id => dispatch.devices.fetchSingleFull({ id, hidden: true, silent: true, accountId }))
          // fetch the rest
          const rest = ids.filter(id => !onPage.includes(id))
          if (rest.length) dispatch.devices.fetchDevices({ ids: rest, accountId })
        })
        break

      case 'DEVICE_DELETE':
        const deleteIds = event.target.reduce((result: string[], target) => {
          if (target.device) result.push(target.deviceId)
          return result
        }, [])
        this.log('DEVICE DELETE EVENT', deleteIds, event)
        if (deleteIds.length) dispatch.devices.cleanup(deleteIds)
        break

      case 'DEVICE_TRANSFER': {
        const receiving = event.target.filter(target => target.owner?.id === event.authUserId)
        this.log('DEVICE TRANSFER EVENT', { receiving: receiving.length, authUserId: event.authUserId }, event)
        // Those transferred to this person, held here already — shared with them before, or in the list of an
        // organization that owned it: out of every other list, all at once with each list's count. In the new owner's
        // list it stays as it is until read again — so a failed read loses nothing: one shown is read again in place,
        // counted once; one held hidden (read for a network) is read in as a new device, shown and counted where it
        // matches the list's filter, else left hidden. The copy kept for saved connections stays too: it is what they
        // open by.
        const transfer = async () => {
          const owner = event.authUserId
          const ids = receiving.map(target => target.deviceId).filter((id): id is string => !!id)
          const shown = new Set(
            deviceRows(store.getState().devices[owner], owner)
              .filter(d => ids.includes(d.id) && !d.hidden)
              .map(d => d.id)
          )
          if (ids.length) await dispatch.accounts.removeDevices({ ids, keep: [CONNECTIONS_ACCOUNT, owner] })
          receiving.forEach(target => {
            dispatch.ui.set({ successMessage: `${target.name} was transferred to you!` })
            const newDevice = !shown.has(target.deviceId)
            dispatch.devices.fetchSingleFull({ id: target.deviceId, newDevice, accountId: owner })
          })
        }
        void transfer()
        // OLD OWNER or ORG MEMBER: Remove from local list
        event.target.forEach(target => {
          if (!receiving.includes(target) && target.device) dispatch.devices.cleanup([target.deviceId])
        })
        break
      }

      case 'LICENSE_UPDATED':
        setTimeout(
          () =>
            dispatch.plans.updated({
              owner: event.owner,
              planName: event.plan?.name,
              quantity: event.quantity,
            }),
          1000 // because event comes in before plan is fully updated
        )
        break
    }
    return event
  }
}

const cloudController = new CloudController()
export default cloudController
