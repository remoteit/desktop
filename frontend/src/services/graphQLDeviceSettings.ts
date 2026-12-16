import { post } from './post'
import { graphQLBasicRequest, graphQLGetErrors } from './graphQL'
import { UNSUPPORTED, withoutDeviceSessions } from './graphQLDaemon'
import { settingLockOf, settingPolicyFields, SettingLock } from './productPolicy'
import { PersonRef, SETTING_SIGN_IN_FIELDS } from './deviceSignIns'

/* A device's settings (device-package docs/device-settings.md): each one value, set from either side — here, or on
   the machine, where it is recorded who set it — and the machine administrator's override of it (`control`), which no
   change here passes. graphql's Device.settings and setDeviceSetting. An API without them answers UNSUPPORTED, for
   the caller to keep its own controls. Where the API has product policy (services/productPolicy), a setting the
   device's product sets is marked so, and locked under a synced or enforced product. */

export type DeviceSettingName =
  | 'exit_node'
  | 'subnet'
  | 'proxy'
  | 'websocket' // the reflector: 'auto', 'on' or 'off'
  | 'services' // whether it serves its services (and its ports beyond them, and its apps): on but on a phone
  | 'printers' // a Mac's or an iPhone's
  | 'scripts' // running scripts on it: a daemon that serves scripts has it
  | 'updates' // policy only: no value, a control of on or off
  | 'user_mode'
  | 'initiators'
  | 'exit' // the machine's route, {via: <location id>} or null: set with setDeviceRoute (graphQLLocations)
  | 'protect' // the machine's traffic through its exit

// cloud+local: either side sets it; local: the machine only; cloud: here only; off, on: fixed by the machine's
// administrator — and, for a setting whose value is a choice, any of its values (websocket's auto).
export type DeviceSettingControl = 'cloud+local' | 'local' | 'cloud' | 'off' | 'on' | 'auto'

// What a setting's row reads of a setting, a device setting's or an app's (services/graphQLDeviceApps): its value, who
// set it from which side, the machine administrator's control and its product's lock.
export type SettingState = {
  name: string
  value: any
  at: string | null
  by: PersonRef | null // the person who set it in the portal
  onDeviceBy: string | null // the OS user who set it on the device, or configuration
  onDevice: boolean
  control: string // an app setting's may also be a choice its administrator fixed
  locked?: SettingLock | null // held by a synced or enforced product
  // Set on the machine (services/deviceSignIns): the person signed in on the device it was set under, which ends at
  // their sign-out; or its administrator, which no sign-in made.
  signedIn?: PersonRef | null
  admin?: boolean
}

export type DeviceSetting = SettingState & {
  name: DeviceSettingName
  value: any // the setting's JSON: a boolean; exit_node {on, lan}; websocket a mode
  control: DeviceSettingControl
  fromProduct?: boolean // its product sets it
}

const FIELDS = 'name value at by { id email } onDeviceBy onDevice control'

// Settings no product sets: the route a device goes out through, and Protect, are each device's own at every level, so
// never shown as its product's.
const NOT_PRODUCTS = ['exit', 'protect']

// The machine's, every account's on it (graphql-api docs/PROXY-GROUPS.md §15): chosen there only by a signed-in person
// who manages the device, or its administrator; one a signed-in person chose ends at their sign-out.
export const MACHINE_WIDE: string[] = ['exit', 'protect']

// A setting as read: held by its product where graphql marks it so (fromProduct: its synced or enforced product sets
// it), named with its level where graphql says (locked); an API that marks it without naming them leaves them unknown.
function parsed(setting: any): DeviceSetting {
  if (!setting || setting.fromProduct === undefined) return setting
  const held = !!setting.fromProduct && !NOT_PRODUCTS.includes(setting.name)
  return { ...setting, fromProduct: held, locked: held ? settingLockOf(setting.locked) : null }
}

// A setting's fields: its own, who set it on the machine, and what product policy adds where the API has it.
const settingFields = async () =>
  [FIELDS, SETTING_SIGN_IN_FIELDS, await settingPolicyFields()].filter(Boolean).join(' ')

export async function graphQLDeviceSettings(deviceId: string): Promise<DeviceSetting[] | 'ERROR' | typeof UNSUPPORTED> {
  const fields = await settingFields()
  const query = `query DeviceSettings($id: [String!]!) { login { device(id: $id) { id settings { ${fields} } } } }`
  const variables = { id: [deviceId] }
  const response = await post({ query, variables })
  if (response === 'ERROR') return 'ERROR'
  const errors = graphQLGetErrors(response, true, { query, variables })
  if (withoutDeviceSessions(errors, 'settings')) return UNSUPPORTED
  if (errors) return 'ERROR'
  return (response.data?.data?.login?.device?.[0]?.settings ?? []).map(parsed)
}

export async function graphQLSetDeviceSetting(
  deviceId: string,
  name: DeviceSettingName,
  value: any
): Promise<DeviceSetting | 'ERROR'> {
  const fields = await settingFields()
  const response = await graphQLBasicRequest(
    ` mutation SetDeviceSetting($deviceId: String!, $name: String!, $value: Any) {
        setDeviceSetting(deviceId: $deviceId, name: $name, value: $value) { ${fields} }
      }`,
    { deviceId, name, value }
  )
  const setting = response === 'ERROR' ? undefined : response?.data?.data?.setDeviceSetting
  return setting ? parsed(setting) : 'ERROR'
}

// The controls that leave a setting to be set here: either side's, or the cloud's alone.
const SET_HERE = ['cloud+local', 'cloud']

// Fixed by the machine's administrator (off, on, a choice), set only on the machine, or held by its product: not to be
// changed here.
export const settingLocked = (setting?: SettingState) =>
  !!setting && ((!!setting.control && !SET_HERE.includes(setting.control)) || !!setting.locked)

// Whether a device keeps services from being added: its services setting is there and off (graphql refuses addService
// then). An API without it is as before.
export const servicesClosed = (services?: DeviceSetting) => !!services && !settingOn(services)

// Whether a setting is on: what its control fixes, else its value (exit_node's `on`; another object is on).
export function settingOn(setting?: SettingState): boolean {
  if (!setting) return false
  if (setting.control === 'off') return false
  if (setting.control === 'on') return true
  const value = setting.value
  if (value && typeof value === 'object') return 'on' in value ? !!value.on : true
  return !!value
}

/* The websocket setting (device-package docs/device-settings.md, "The websocket setting"): whether the device uses
   remote.it's reflector, which carries its traffic over a websocket when its UDP is blocked. auto (the default) only
   while its UDP to presence fails; on, all its traffic; off, never — and with its UDP blocked it stays offline.
   Device.about.websocket is the reflector's state as the device reports it: `using` while its own traffic goes through
   the reflector, when turning it off would strand it. */

export type WebsocketMode = 'auto' | 'on' | 'off'
export const WEBSOCKET_MODES: WebsocketMode[] = ['auto', 'on', 'off']

export type DeviceWebsocket = { mode: WebsocketMode | null; using: boolean | null; since: string | null }

// The mode standing: what the administrator's control fixes, else the value, else the default.
export function websocketMode(setting?: DeviceSetting): WebsocketMode {
  const fixed = setting?.control as WebsocketMode
  if (WEBSOCKET_MODES.includes(fixed)) return fixed
  return WEBSOCKET_MODES.includes(setting?.value) ? setting!.value : 'auto'
}

// Null where the device has not reported it; UNSUPPORTED from an API without it (no about, or no websocket in it).
export async function graphQLDeviceWebsocket(
  deviceId: string
): Promise<DeviceWebsocket | null | 'ERROR' | typeof UNSUPPORTED> {
  const query = `query DeviceWebsocket($id: [String!]!) {
    login { device(id: $id) { id about { websocket { mode using since } } } }
  }`
  const variables = { id: [deviceId] }
  const response = await post({ query, variables })
  if (response === 'ERROR') return 'ERROR'
  const errors = graphQLGetErrors(response, true, { query, variables })
  if (withoutDeviceSessions(errors, 'about') || withoutDeviceSessions(errors, 'websocket')) return UNSUPPORTED
  if (errors) return 'ERROR'
  return response.data?.data?.login?.device?.[0]?.about?.websocket ?? null
}
