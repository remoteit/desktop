import { post } from './post'
import { graphQLGetErrors } from './graphQL'
import { UNSUPPORTED, withoutDeviceSessions } from './graphQLDaemon'

/* remote.it Protect on a device, as its engine keeps it (connectd's about.protect): on or off, and the location whose
   exit it routes through — said while Protect is off too, which the device's route (Device.route: none then) cannot
   say. Turning it on from here is choosing that location as the device's route (graphQLSetDeviceRoute): either side
   sets, the newer stands. */
export type ProtectInfo = { on: boolean | null; route: string | null; routeName: string | null }

const QUERY = `query DeviceProtect($id: [String!]!) { login { device(id: $id) { id about { protect { on route routeName } } } } }`

export async function graphQLDeviceProtect(
  deviceId: string
): Promise<ProtectInfo | null | 'ERROR' | typeof UNSUPPORTED> {
  const variables = { id: [deviceId] }
  const response = await post({ query: QUERY, variables })
  if (response === 'ERROR') return 'ERROR'
  const errors = graphQLGetErrors(response, true, { query: QUERY, variables })
  if (withoutDeviceSessions(errors, 'protect')) return UNSUPPORTED
  if (errors) return 'ERROR'
  return response.data?.data?.login?.device?.[0]?.about?.protect ?? null
}
