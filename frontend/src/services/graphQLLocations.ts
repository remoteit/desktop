import { post } from './post'
import { graphQLGetErrors, graphQLRequestWithReason } from './graphQL'
import { UNSUPPORTED, withoutDeviceSessions } from './graphQLDaemon'
import { endpointsChanged } from './endpointChanges'
import { locationsChanged } from './locationChanges'
import { setDeviceCarries, deviceCarriesSince } from './deviceCarries'
import { ENDPOINT_FIELDS, Endpoint, ProxyCertificate, ProxyOwnName, ProxyOwnNameBrief } from './graphQLProxy'

/* Locations (graphql-api docs/LOCATIONS.md): one record, owned by an account, that does up to two things — a proxy
   server (public addresses are made on it) and an exit (devices send their traffic out through it). A location is made,
   then devices are added to it as members; a member serves every role of its location it can. Each role is turned on
   and off on its own, and a location with both off is kept with its shares, tags and network offers. Its id is a
   lowercase uuid — what a device's exit choice names —, its label never changes, its name is for people (1–255 bytes).

   Whoever manages its owner account manages it. One offered by PLAN is Remote.It's to offer (remoteit is the badge),
   and takes no shares, tags or network offers. A refusal comes back in graphql's words and is shown as it is: graphql
   weighs every rule. Device-session API only: an API without it answers UNSUPPORTED, for the caller to hide itself. */

export type LocationOffer = 'GRANTS' | 'PLAN'
export type LocationDns = 'HEALTH_CHECKED' | 'DEVICE_ADDRESSES'
export type LocationActivation = 'AFTER_HEALTHY' | 'AT_ONCE'
export type LocationPolicy = 'STAGE' | 'NONE'
export type LocationRole = 'PROXY' | 'EXIT'
// Why an exit is offered to you: OWN, its account is yours; SHARED, shared with you; ROLE, your role in its account
// reaches it; NETWORK, a network the device is on offers it; PLAN, offered by your plan.
export type LocationReason = 'OWN' | 'SHARED' | 'ROLE' | 'NETWORK' | 'PLAN'
export type RunState = 'ACTIVE' | 'DRAINING' | 'RETIRED'

export type UserRef = { id: string; email: string | null }

export type LocationPlace = { latitude: number | null; longitude: number | null; provider: string }

export type LocationSettings = {
  offeredTo: LocationOffer
  dns: LocationDns
  activation: LocationActivation
  manualActivation: boolean // new members wait to be put in service by hand
  lan: boolean // the exit's users reach its members' own networks
  lanRefusal: string | null // why LAN cannot be opened, for the person asking
  policy: LocationPolicy
  pool: boolean // takes the public addresses that name no location
}

export type LocationSettingsInput = Partial<Omit<LocationSettings, 'lanRefusal'>>

export type PortRange = { first: number; last: number }

export type LocationProxy = {
  host: string // its tcp and udp public addresses are at it
  publicEndpoints: boolean
  local: boolean // reached only on its members' own network; chosen as the role is turned on
  localNetwork: string | null // a local proxy's network (192.168.1.0/24); none before it has one
  endpointCount: number // managers: all; anyone else: those they made
  certificate: ProxyCertificate | null
  ownName: ProxyOwnNameBrief | ProxyOwnName | null
  endpoints?: Endpoint[] // the page's: oldest first
  ttl?: number
  tempPorts?: PortRange
  permPorts?: PortRange
}

export type ExitServing = { devices: number; carrying: number; healthy: number; draining: number }

export type LocationExit = {
  since: string
  offered: boolean // to you, now
  reasons: LocationReason[]
  dormant: boolean // no member carries its flows: its users go their usual way until one does
  users: number // managers only: the devices choosing it
  serving: ExitServing | null
}

// One of the checks a member waiting to go into service must pass. One pending waits on what comes by itself (the
// machine turning its exit node on) rather than failed.
export type RunCheck = { name: string; passed: boolean; pending: boolean; reason: string }

export type ProxyOpenConnections = {
  https: number
  tcp: number
  udp: number
  exit: number
  total: number
  reported: string | null
}

// While draining or retired: whether it can be stopped with nothing dropped, and why.
export type ProxyDrain = { safeToStop: boolean; reason: string; dnsClearAt: string | null; deadline: string | null }

// The location as a member names it: enough to link to it and say what it does.
export type MemberLocation = Pick<Location, 'id' | 'name' | 'label' | 'remoteit' | 'manage'> & {
  settings: Pick<LocationSettings, 'activation' | 'manualActivation' | 'lan' | 'offeredTo'>
  proxy: Pick<LocationProxy, 'host' | 'local'> | null
  exit: Pick<LocationExit, 'dormant'> | null
}

/* A device serving a location. It has one state there — active, draining or retired — whichever roles it serves;
   serves says which of the roles on it serves now, refusals which it cannot and why (a client-only device, a daemon
   without the feature, a machine whose administrator turned the role off). */
export type LocationMember = {
  device: { id: string; name: string | null }
  location?: MemberLocation
  serves: LocationRole[]
  refusals: { role: LocationRole; reason: string }[]
  state: RunState
  joining: boolean // waiting to go into service: by itself once its checks pass, or by hand
  disabled: boolean // its device disabled (deleted, restorable): it serves nothing until restored
  activeSince: string | null
  drainingSince: string | null
  drainMaxWaitMinutes: number | null
  checks: RunCheck[]
  health: { state: string; since: string | null; reason: string | null } | null
  // Where it is, as it reports itself: its address on its network, the public address presence sees it at, its network.
  privateAddress: string | null
  publicAddress: string | null
  network: string | null
  // Tested from outside: reached, or not — out of service — and why. None where not tested or not judged yet.
  reachable: boolean | null
  reachReason: string | null
  certificate: ProxyCertificate | null
  openConnections: ProxyOpenConnections | null
  drain: ProxyDrain | null
  established: string | null // since when it carries exit flows steadily: new picks prefer it
  offering: boolean | null // its exit node on and its machine allowing exits
  refusal: string | null // why it takes no exit flows now, by its machine
  lan: boolean | null // the exit's users reach its own network through it now, as the machine has it
  lanReason: string | null // why that is not as the location says, or not the cloud's to set
}

export type LocationShare = { user: UserRef; sharedBy: UserRef | null; created: string }

export type Location = {
  id: string // lowercase uuid: the exit's wire id
  name: string
  label: string // never changes
  remoteit: boolean // its owner is the Remote.It account: the badge
  owner: UserRef
  manage: boolean
  created: string
  place: LocationPlace | null
  settings: LocationSettings
  proxy: LocationProxy | null // off, or not yours to use
  exit: LocationExit | null // off
  devices: LocationMember[] // managers only
  access: LocationShare[] // managers: every share; someone it is shared with: their own
  tags: ITag[] // managers only
  networks?: { id: string; name: string }[] | null // the page's; managers only
  products?: { id: string; name: string }[] // the page's; managers only
}

const SETTINGS_FIELDS = 'offeredTo dns activation manualActivation lan lanRefusal policy pool'
const OWN_NAME_BRIEF = 'name state via'
const OWN_NAME_FIELDS = 'name state via records { name type value found seen } certificate checked problem'
const SERVING_FIELDS = 'serving { devices carrying healthy draining }'
export const MEMBER_LOCATION_FIELDS = `id name label remoteit manage
  settings { activation manualActivation lan offeredTo } proxy { host local } exit { dormant }`
export const MEMBER_FIELDS = `device { id name } serves refusals { role reason } state joining disabled activeSince
  drainingSince drainMaxWaitMinutes checks { name passed pending reason } health { state since reason } privateAddress
  publicAddress network reachable reachReason certificate { state } openConnections { https tcp udp exit total reported }
  drain { safeToStop reason dnsClearAt deadline } established offering refusal lan lanReason`
// A device's membership: the member and its location in brief.
export const DEVICE_MEMBER_FIELDS = `${MEMBER_FIELDS} location { ${MEMBER_LOCATION_FIELDS} }`

// A list's: the proxy's own name in brief and no endpoints. A location's page: its endpoints, own name, networks and
// products.
const BASE_FIELDS = `id name label remoteit manage created owner { id email } place { latitude longitude provider }
  settings { ${SETTINGS_FIELDS} } exit { since offered reasons dormant users ${SERVING_FIELDS} }
  devices { ${MEMBER_FIELDS} } access { user { id email } sharedBy { id email } created } tags { name color created }`
const PROXY_FIELDS = 'host publicEndpoints local localNetwork endpointCount certificate { state }'
export const LOCATION_FIELDS = `${BASE_FIELDS} proxy { ${PROXY_FIELDS} ownName { ${OWN_NAME_BRIEF} } }`
const PAGE_FIELDS = `${BASE_FIELDS} networks { id name } products { id name }
  proxy { ${PROXY_FIELDS} ttl tempPorts { first last } permPorts { first last } ownName { ${OWN_NAME_FIELDS} }
    endpoints { ${ENDPOINT_FIELDS} } }`

// graphql's certificate is { state }: one word here, as every reader says it.
const certificateOf = (certificate: any): ProxyCertificate | null => certificate?.state ?? null

export const parseMember = (member: any): LocationMember =>
  member && { ...member, certificate: certificateOf(member.certificate) }

// A location as read: its certificate's and members' certificates in a word, its tags' dates as dates.
export const parseLocation = (location: any): Location =>
  location && {
    ...location,
    proxy: location.proxy && { ...location.proxy, certificate: certificateOf(location.proxy.certificate) },
    devices: (location.devices ?? []).map(parseMember),
    tags: (location.tags ?? []).map((tag: ITag) => ({ ...tag, created: tag.created && new Date(tag.created) })),
  }

async function read<T>(query: string, variables: ILookup<any>, marker: string, pick: (data: any) => T) {
  const response = await post({ query, variables })
  if (response === 'ERROR') return 'ERROR' as const
  const errors = graphQLGetErrors(response, true, { query, variables })
  if (withoutDeviceSessions(errors, marker)) return UNSUPPORTED
  if (errors) return 'ERROR' as const
  return pick(response.data?.data)
}

// A change's answer: the field it returns, or graphql's refusal in its words ('' where it said none, or failed).
export type Refused = { reason: string }

async function change<T>(field: string, document: string, variables: ILookup<any>, pick = (value: any): T => value) {
  try {
    const result = await graphQLRequestWithReason(document, variables)
    if (result === 'ERROR') return { reason: '' } as Refused
    if ('reason' in result) return { reason: result.reason } as Refused
    return pick(result.data?.data?.[field])
  } finally {
    // A mutation answered, whatever it answered, may have changed what a list of locations shows.
    if (/^\s*mutation\b/.test(document)) void locationsChanged()
  }
}

// A refusal graphql lifts with confirm: it says what the change takes away and ends "… with confirm" (proxies.ts,
// exits.ts, location-records.ts). Any other refusal stands, confirmed or not.
export const asksConfirm = (reason: string) => /\bwith confirm$/.test(reason.trim())

export const isRefused = (value: unknown): value is Refused =>
  !!value && typeof value === 'object' && 'reason' in (value as object)

// A change to endpoints, answered — made, refused or failed, its answer lost perhaps: every list of them reads again
// (services/endpointChanges). Not waited for.
async function changingEndpoints<T>(request: Promise<T>) {
  try {
    return await request
  } finally {
    void endpointsChanged()
  }
}

/* Reads */

// An account's locations you see, and those other accounts share with it.
export const graphQLAccountLocations = (accountId: string) =>
  read<{ own: Location[]; shared: Location[] }>(
    `query AccountLocations($accountId: String) {
      login { id account(id: $accountId) { id locations { ${LOCATION_FIELDS} } sharedLocations { ${LOCATION_FIELDS} } } }
    }`,
    { accountId },
    'locations',
    data => ({
      own: (data?.login?.account?.locations ?? []).map(parseLocation),
      shared: (data?.login?.account?.sharedLocations ?? []).map(parseLocation),
    })
  )

/* The locations offered to you — exits offered to you, and proxies you may make public addresses on with a member in
   service — or, with a device you manage, the exits that device may route through (never its own location). */
export const graphQLOfferedLocations = (deviceId?: string) =>
  read<Location[]>(
    `query OfferedLocations($deviceId: String) { locations(deviceId: $deviceId) { ${LOCATION_FIELDS} } }`,
    { deviceId },
    'locations',
    data => (data?.locations ?? []).map(parseLocation)
  )

// One location, as its page shows it: none for one you do not see.
export const graphQLLocation = (id: string) =>
  read<Location | null>(`query Location($id: ID!) { location(id: $id) { ${PAGE_FIELDS} } }`, { id }, 'location', data =>
    data?.location ? parseLocation(data.location) : null
  )

// A device's membership, for whoever manages it: none where it serves no location.
export const graphQLDeviceLocation = (deviceId: string) =>
  read<LocationMember | null>(
    `query DeviceLocation($id: [String!]!) { login { device(id: $id) { id location { ${DEVICE_MEMBER_FIELDS} } } } }`,
    { id: [deviceId] },
    'location',
    data => {
      const member = data?.login?.device?.[0]?.location
      return member ? parseMember(member) : null
    }
  )

// A device that could be added to a location, or why not in the words adding it would refuse with; and the location it
// serves now (added, it leaves that one).
export type LocationCandidate = {
  device: { id: string; name: string | null }
  fit: boolean
  refusal: string | null
  location: { id: string; name: string } | null
}

// The devices weighed: the owner's you manage, or those named (an account of more than 1,000 devices).
export const graphQLLocationCandidates = (location: string, deviceIds?: string[]) =>
  change<LocationCandidate[]>(
    'locationCandidates',
    `query LocationCandidates($location: ID!, $deviceIds: [String!]) {
      locationCandidates(location: $location, deviceIds: $deviceIds) {
        device { id name } fit refusal location { id name }
      }
    }`,
    { location, deviceIds },
    value => value ?? []
  )

export type DeviceAction = 'DRAIN' | 'UNDRAIN' | 'RETIRE' | 'REMOVE' | 'DELETE' | 'DECOMMISSION'

// What an action on a device does to one role of its location, said before it is done. id and name are the location's.
export type DeviceActionEffect = {
  kind: 'proxy' | 'exit'
  id: string
  name: string
  state: RunState
  after: string // active, draining, retired; gone for one it leaves; disabled for a delete
  sessions: number | null
  ends: boolean
  endpoints: number // the proxy's
  users: number // the exit's
  moved: number
  inService: number
  dormant: boolean
  lanCloses: boolean
  refusal: string | null
}

const EFFECT_FIELDS = 'kind id name state after sessions ends endpoints users moved inService dormant lanCloses refusal'

export const graphQLActionEffects = (deviceId: string, action: DeviceAction, force = false) =>
  read<DeviceActionEffect[]>(
    `query DeviceActionEffects($id: [String!]!, $action: DeviceAction!, $force: Boolean) {
      login { device(id: $id) { id actionEffects(action: $action, force: $force) { ${EFFECT_FIELDS} } } }
    }`,
    { id: [deviceId], action, force },
    'actionEffects',
    data => data?.login?.device?.[0]?.actionEffects ?? []
  )

/* Making and changing a location */

// Made in your account, or one you manage, with both roles off: turn them on after. The label is made from the name
// where none is given.
export const graphQLCreateLocation = (set: {
  name: string
  label?: string
  accountId?: string
  place?: Partial<LocationPlace>
  settings?: LocationSettingsInput
}) =>
  change<Location>(
    'createLocation',
    ` mutation CreateLocation($name: String!, $label: String, $accountId: String, $place: LocationPlaceInput,
      $settings: LocationSettingsInput) {
      createLocation(name: $name, label: $label, accountId: $accountId, place: $place, settings: $settings) {
        ${LOCATION_FIELDS}
      }
    }`,
    set,
    parseLocation
  )

export const graphQLRenameLocation = (location: string, name: string) =>
  change<{ id: string }>(
    'renameLocation',
    ` mutation RenameLocation($location: ID!, $name: String!) { renameLocation(location: $location, name: $name) { id } }`,
    { location, name }
  )

export const graphQLSetLocationPlace = (location: string, place: Partial<LocationPlace>) =>
  change<{ id: string }>(
    'setLocationPlace',
    ` mutation SetLocationPlace($location: ID!, $place: LocationPlaceInput!) {
      setLocationPlace(location: $location, place: $place) { id }
    }`,
    { location, place }
  )

// What setLocationSettings takes besides: publicEndpoints, the proxy role's (LocationProxy.publicEndpoints), set only
// while the role is on — it never turns it on. A location is made without it.
export type LocationSettingsChange = LocationSettingsInput & { publicEndpoints?: boolean }

/* Only the settings named change. Some values are Remote.It staff's to set: graphql refuses them to anyone else.
   publicEndpoints turned off where the proxy has public addresses is refused unless confirmed: confirmed, they are
   removed — a change to endpoints then. */
export const graphQLSetLocationSettings = (location: string, settings: LocationSettingsChange, confirm?: boolean) => {
  const request = change<{ id: string; settings: LocationSettings }>(
    'setLocationSettings',
    ` mutation SetLocationSettings($location: ID!, $settings: LocationSettingsInput!, $confirm: Boolean) {
      setLocationSettings(location: $location, settings: $settings, confirm: $confirm) {
        id settings { ${SETTINGS_FIELDS} }
      }
    }`,
    { location, settings, confirm }
  )
  return confirm ? changingEndpoints(request) : request
}

/* The proxy role on or off. On: local (Local network, for good) chosen as it is first turned on; it takes public
   addresses as it is turned on, changed after with graphQLSetLocationSettings (publicEndpoints). Off with public
   addresses on it is refused unless confirmed: confirmed, they are removed — a change to endpoints then. */
export const graphQLSetLocationProxy = (
  location: string,
  on: boolean,
  options: { local?: boolean; confirm?: boolean } = {}
) => {
  const request = change<{ id: string }>(
    'setLocationProxy',
    ` mutation SetLocationProxy($location: ID!, $on: Boolean!, $local: Boolean, $confirm: Boolean) {
      setLocationProxy(location: $location, on: $on, local: $local, confirm: $confirm) { id }
    }`,
    { location, on, ...options }
  )
  return options.confirm ? changingEndpoints(request) : request
}

// The exit role on or off. Off while devices route through it is refused unless confirmed: their choices are kept, and
// used again once it is back on.
export const graphQLSetLocationExit = (location: string, on: boolean, confirm?: boolean) =>
  change<{ id: string }>(
    'setLocationExit',
    ` mutation SetLocationExit($location: ID!, $on: Boolean!, $confirm: Boolean) {
      setLocationExit(location: $location, on: $on, confirm: $confirm) { id }
    }`,
    { location, on, confirm }
  )

// Refused while a device is a member. With public addresses, or devices routing through it, refused unless confirmed.
export const graphQLDeleteLocation = (location: string, confirm?: boolean) => {
  const request = change<boolean>(
    'deleteLocation',
    ` mutation DeleteLocation($location: ID!, $confirm: Boolean) { deleteLocation(location: $location, confirm: $confirm) }`,
    { location, confirm }
  )
  return confirm ? changingEndpoints(request) : request
}

/* Members */

// Every change to a device's membership is told here (services/deviceCarries): whether it serves a location now.
async function memberChange<T>(deviceId: string, request: Promise<T | Refused>, serves: (value: T) => boolean) {
  const current = deviceCarriesSince()
  const result = await request
  if (!isRefused(result) && current()) setDeviceCarries(deviceId, serves(result))
  return result
}

// Added, it joins out of service and goes into service as the location's activation says.
export const graphQLAddLocationDevice = (location: string, deviceId: string) =>
  memberChange<LocationMember>(
    deviceId,
    change<LocationMember>(
      'addLocationDevice',
      ` mutation AddLocationDevice($location: ID!, $deviceId: String!) {
        addLocationDevice(location: $location, deviceId: $deviceId) { ${DEVICE_MEMBER_FIELDS} }
      }`,
      { location, deviceId },
      parseMember
    ),
    () => true
  )

// A member in service where it serves others is refused unless confirmed: it is retired first, and only when nothing is
// open through it.
export const graphQLRemoveLocationDevice = (deviceId: string, confirm?: boolean) =>
  memberChange<boolean>(
    deviceId,
    change<boolean>(
      'removeLocationDevice',
      ` mutation RemoveLocationDevice($deviceId: String!, $confirm: Boolean) {
        removeLocationDevice(deviceId: $deviceId, confirm: $confirm)
      }`,
      { deviceId, confirm }
    ),
    () => false
  )

export type MemberAction = 'DRAIN' | 'UNDRAIN' | 'RETIRE'
export type MemberActionOptions = { maxWaitMinutes?: number; force?: boolean }

// A member drained (out of service, its open connections kept), undrained, or retired (force: ending what is open).
export function graphQLMemberAction(
  deviceId: string,
  action: MemberAction,
  { maxWaitMinutes, force }: MemberActionOptions = {}
) {
  const request =
    action === 'DRAIN'
      ? change<LocationMember>(
          'drainDevice',
          ` mutation DrainDevice($deviceId: String!, $maxWaitMinutes: Int) {
            drainDevice(deviceId: $deviceId, maxWaitMinutes: $maxWaitMinutes) { ${DEVICE_MEMBER_FIELDS} }
          }`,
          { deviceId, maxWaitMinutes },
          parseMember
        )
      : action === 'RETIRE'
      ? change<LocationMember>(
          'retireDevice',
          ` mutation RetireDevice($deviceId: String!, $force: Boolean) {
            retireDevice(deviceId: $deviceId, force: $force) { ${DEVICE_MEMBER_FIELDS} }
          }`,
          { deviceId, force: !!force },
          parseMember
        )
      : change<LocationMember>(
          'undrainDevice',
          ` mutation UndrainDevice($deviceId: String!) { undrainDevice(deviceId: $deviceId) { ${DEVICE_MEMBER_FIELDS} } }`,
          { deviceId },
          parseMember
        )
  return memberChange<LocationMember>(deviceId, request, () => true)
}

/* Who may use it: shares, tags, networks. Not for one offered by plan. */

export const graphQLShareLocation = (location: string, emails: string[]) =>
  change<boolean>(
    'shareLocation',
    ` mutation ShareLocation($location: ID!, $email: [String!]!) { shareLocation(location: $location, email: $email) }`,
    { location, email: emails }
  )

export const graphQLUnshareLocation = (location: string, emails: string[]) =>
  change<boolean>(
    'unshareLocation',
    ` mutation UnshareLocation($location: ID!, $email: [String!]!) { unshareLocation(location: $location, email: $email) }`,
    { location, email: emails }
  )

// A location shared with you, left: a device of yours routing through it goes its usual way.
export const graphQLLeaveLocationShare = (location: string) =>
  change<boolean>(
    'leaveLocationShare',
    ` mutation LeaveLocationShare($location: ID!) { leaveLocationShare(location: $location) }`,
    { location }
  )

export const graphQLAddLocationTag = (location: string, names: string[]) =>
  change<boolean>(
    'addLocationTag',
    ` mutation AddLocationTag($location: ID!, $name: [String!]!) { addLocationTag(location: $location, name: $name) }`,
    { location, name: names }
  )

export const graphQLRemoveLocationTag = (location: string, names: string[]) =>
  change<boolean>(
    'removeLocationTag',
    ` mutation RemoveLocationTag($location: ID!, $name: [String!]!) { removeLocationTag(location: $location, name: $name) }`,
    { location, name: names }
  )

// Offered on a network you manage, or no longer, from the network's side or the location's.
export const graphQLSetNetworkLocation = (networkId: string, location: string, available: boolean) =>
  change<boolean>(
    'setNetworkLocation',
    ` mutation SetNetworkLocation($networkId: String!, $location: ID!, $available: Boolean!) {
      setNetworkLocation(networkId: $networkId, location: $location, available: $available)
    }`,
    { networkId, location, available }
  )

// Each of the account's networks' locations, by network.
export type NetworkLocation = Pick<Location, 'id' | 'name' | 'remoteit' | 'owner'> & {
  exit: Pick<LocationExit, 'dormant' | 'serving'> | null
}

export async function graphQLNetworkLocations(
  accountId?: string
): Promise<Map<string, NetworkLocation[]> | 'ERROR' | typeof UNSUPPORTED> {
  const result = await read<{ id: string; locations?: NetworkLocation[] }[]>(
    `query NetworkLocations($accountId: String) {
      login { account(id: $accountId) { networks { id locations { id name remoteit owner { id email }
        exit { dormant ${SERVING_FIELDS} } } } } }
    }`,
    { accountId },
    'locations',
    data => data?.login?.account?.networks ?? []
  )
  if (!Array.isArray(result)) return result
  return new Map(result.map(network => [network.id, network.locations ?? []]))
}

/* Products whose new devices join it: each device the product registers is added as addLocationDevice adds one. A
   product's devices join one location. */
export const graphQLSetLocationProduct = (location: string, productId: string, joined: boolean) =>
  joined
    ? change<{ id: string }>(
        'addLocationProduct',
        ` mutation AddLocationProduct($location: ID!, $productId: ID!) {
          addLocationProduct(location: $location, productId: $productId) { id }
        }`,
        { location, productId }
      )
    : change<{ id: string }>(
        'removeLocationProduct',
        ` mutation RemoveLocationProduct($location: ID!, $productId: ID!) {
          removeLocationProduct(location: $location, productId: $productId) { id }
        }`,
        { location, productId }
      )

/* Moves, between two of an account's locations: said first, done with apply. */

export const graphQLMoveLocationUsers = (from: string, to: string, apply: boolean) =>
  change<{ users: number; applied: boolean }>(
    'moveLocationUsers',
    ` mutation MoveLocationUsers($from: ID!, $to: ID!, $apply: Boolean) {
      moveLocationUsers(from: $from, to: $to, apply: $apply) { users applied }
    }`,
    { from, to, apply }
  )

export type AddressMove = { endpoint: string; kind: string; from: string; to: string }
export type EndpointsMove = { addresses: AddressMove[]; applied: boolean }

export const graphQLMoveLocationEndpoints = (from: string, to: string, apply: boolean) => {
  const request = change<EndpointsMove>(
    'moveLocationEndpoints',
    ` mutation MoveLocationEndpoints($from: ID!, $to: ID!, $apply: Boolean) {
      moveLocationEndpoints(from: $from, to: $to, apply: $apply) { addresses { endpoint kind from to } applied }
    }`,
    { from, to, apply }
  )
  return apply ? changingEndpoints(request) : request
}

/* The proxy's own name: claimed (pending until its records are found), checked — verified, its addresses move under it —
   and given up. */

export const graphQLSetLocationOwnName = (location: string, name: string) =>
  change<ProxyOwnName>(
    'setLocationOwnName',
    ` mutation SetLocationOwnName($location: ID!, $name: String!) {
      setLocationOwnName(location: $location, name: $name) { ${OWN_NAME_FIELDS} }
    }`,
    { location, name }
  )

export const graphQLVerifyLocationOwnName = (location: string) =>
  changingEndpoints(
    change<ProxyOwnName>(
      'verifyLocationOwnName',
      ` mutation VerifyLocationOwnName($location: ID!) { verifyLocationOwnName(location: $location) { ${OWN_NAME_FIELDS} } }`,
      { location }
    )
  )

export const graphQLRemoveLocationOwnName = (location: string) =>
  changingEndpoints(
    change<boolean>(
      'removeLocationOwnName',
      ` mutation RemoveLocationOwnName($location: ID!) { removeLocationOwnName(location: $location) }`,
      { location }
    )
  )

/* A device's route: the location its traffic goes out through while Protect is on, kept while it is off; the member it
   goes through now; who chose it — on the device (the person signed in there, or its administrator) or in the portal —;
   and what the machine's administrator allows there (policy cloud+local, local or never; the locations allowed, none
   meaning every one; one pinned). */
export type RouteLocation = Pick<Location, 'id' | 'name' | 'label' | 'remoteit' | 'owner'> & {
  settings: Pick<LocationSettings, 'policy'> // STAGE: the device's exit traffic is charged as the stage's
  exit: Pick<LocationExit, 'offered' | 'dormant' | 'serving'> | null
}

export type DeviceExitError = { code: string; message: string; at: string | null }

export type DeviceRoute = {
  location: RouteLocation | null
  through: { id: string; name: string | null } | null
  dormant: boolean
  error: DeviceExitError | null
  setOnDevice: boolean
  setOnDeviceBy: string | null
  setOnDeviceSignedIn: UserRef | null
  setOnDeviceAdmin: boolean
  throughPerson: UserRef | null
  setBy: UserRef | null
  policy: 'cloud+local' | 'local' | 'never' | null
  allowed: { id: string; name: string }[] | null
  pinned: { id: string; name: string } | null
}

const ROUTE_FIELDS = `location { id name label remoteit owner { id email } settings { policy }
    exit { offered dormant ${SERVING_FIELDS} } }
  through { id name } dormant error { code message at } setOnDevice setOnDeviceBy setOnDeviceSignedIn { id email }
  setOnDeviceAdmin throughPerson { id email } setBy { id email } policy allowed { id name } pinned { id name }`

export const graphQLDeviceRoute = (deviceId: string) =>
  read<DeviceRoute | null>(
    `query DeviceRoute($id: [String!]!) { login { device(id: $id) { id route { ${ROUTE_FIELDS} } } } }`,
    { id: [deviceId] },
    'route',
    data => data?.login?.device?.[0]?.route ?? null
  )

// The route a device list marks a device with Protect on by: read in the list's own query.
export const ROUTE_LIST_FIELDS = 'route { location { id name } }'

// Protect on, as a list read it: the location the device goes out through; null with Protect off.
export function routeAdaptor(d: any): Partial<IDevice> {
  if (d?.route === undefined) return {}
  const location = d.route?.location
  return { protectExit: location?.id ? { id: location.id, name: location.name || location.id } : null }
}

/* A device's traffic sent out through a location — Protect on —, or none: Protect off, the choice kept for when it is on
   again. keepProtect: the route alone, Protect left as it is. Never the device's own location. */
export const graphQLSetDeviceRoute = (deviceId: string, location: string | null, keepProtect?: boolean) =>
  change<DeviceRoute>(
    'setDeviceRoute',
    ` mutation SetDeviceRoute($deviceId: String!, $location: ID, $keepProtect: Boolean) {
      setDeviceRoute(deviceId: $deviceId, location: $location, keepProtect: $keepProtect) { ${ROUTE_FIELDS} }
    }`,
    { deviceId, location, keepProtect }
  )

// The choice the person signed in on the device made there, kept as the portal's after their sign-out.
export const graphQLKeepDeviceRoute = (deviceId: string) =>
  change<DeviceRoute>(
    'keepDeviceRoute',
    ` mutation KeepDeviceRoute($deviceId: String!) { keepDeviceRoute(deviceId: $deviceId) { ${ROUTE_FIELDS} } }`,
    { deviceId }
  )

/* Words every page shares */

export const rolesOn = (location: Pick<Location, 'proxy' | 'exit'>): LocationRole[] =>
  [location.proxy && ('PROXY' as const), location.exit && ('EXIT' as const)].filter(Boolean) as LocationRole[]
