import { post } from './post'
import { graphQLGetErrors } from './graphQL'
import { forgettings } from '../models/accountScope'
import type { PersonRef } from '../helpers/personHelper'

/* Who is signed in on a device (graphql-api docs/PROXY-GROUPS.md §15): a sign-in belongs to the OS account that made
   it, several at once — each the account (its OS id, and its name there), the person, since when, and whether they
   manage the device. graphql's Device.signIns, for whoever manages the device.

   The route and Protect are the machine's, chosen on it by a signed-in person who manages it or by its administrator.
   A choice a signed-in person made there lasts while their sign-in does: it is withdrawn at their sign-out, and the
   portal's value stands again. graphql says who stands behind each: Device.route (setOnDeviceSignedIn,
   setOnDeviceAdmin, throughPerson) for the route, DeviceSetting.signedIn and admin for Protect.

   Choosing user mode per account in the portal (Device.portalUserMode, userModeEligibility) is offered where the API
   has it, read from its schema once: the portal meets graphqls without it, where a query naming it would fail. */

export type DeviceSignIn = {
  account: string | null // the OS's id for it: a UID, or a SID on Windows; none for an older daemon's one sign-in
  name: string | null // the account's name on the machine
  person: PersonRef
  since: string
  manages: boolean
}

export type { PersonRef } from '../helpers/personHelper'

// A setting's fields for who set it on the machine: the person signed in there, or its administrator.
export const SETTING_SIGN_IN_FIELDS = 'signedIn { id email } admin'

const PROBE = `query DevicePortalUserModeFields { device: __type(name: "Device") { fields { name } } }`

let schema: Promise<boolean | 'ERROR'> | undefined

function served(): Promise<boolean | 'ERROR'> {
  if (!schema)
    schema = post({ query: PROBE }).then(response => {
      const fields: { name: string }[] | undefined =
        response === 'ERROR' ? undefined : response.data?.data?.device?.fields
      if (!fields) {
        schema = undefined
        return 'ERROR' as const
      }
      const names = new Set(fields.map(field => field.name))
      return names.has('portalUserMode') && names.has('userModeEligibility')
    })
  return schema
}

// Whether this API chooses user mode per account in the portal. Read once; asked again after a failed request.
export const portalUserModeServed = () => served()

// One read per device for every part of a page that asks in the same moment. One asked after an account is forgotten
// (models/accountScope) is a new read, not the one still out from before.
const reading = new Map<string, Promise<DeviceSignIn[] | null>>()

// A device's sign-ins, by account; null where the device is not one the caller manages, or it failed.
export function graphQLDeviceSignIns(deviceId: string): Promise<DeviceSignIn[] | null> {
  const key = `${deviceId} ${forgettings()}`
  let answer = reading.get(key)
  if (!answer) {
    answer = readSignIns(deviceId).finally(() => reading.delete(key))
    reading.set(key, answer)
  }
  return answer
}

async function readSignIns(deviceId: string): Promise<DeviceSignIn[] | null> {
  const query = `query DeviceSignIns($id: [String!]!) {
    login { device(id: $id) { id signIns { account name person { id email } since manages } } }
  }`
  const variables = { id: [deviceId] }
  const response = await post({ query, variables })
  if (response === 'ERROR') return null
  if (graphQLGetErrors(response, true, { query, variables })) return null
  const signIns = response.data?.data?.login?.device?.[0]?.signIns
  return Array.isArray(signIns) ? signIns : null
}

// For tests, and for a change of API or sign-in.
export function resetDeviceSignIns() {
  schema = undefined
  reading.clear()
}
