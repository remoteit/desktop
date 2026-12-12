import { graphQLDeviceRoute, graphQLOfferedLocations } from '../../services/graphQLLocations'
import { CloudExits } from './cloudExits'

// What the account knows of the exits the machine's engine lists, joined to them by id (a location's): each one's
// devices counted, as the locations offered for the device say them, and the member of the location in use. Null where
// the API has neither. Apart from cloudExits.ts, which This device's parts import: they stay the bridge's, and the page
// (signed in) hands them this reader.
export async function readCloudExits(deviceId: string): Promise<CloudExits | null> {
  const [offered, read] = await Promise.all([graphQLOfferedLocations(deviceId), graphQLDeviceRoute(deviceId)])
  const route = read && typeof read === 'object' ? read : null
  if (!Array.isArray(offered) && !route) return null
  const serving: CloudExits['serving'] = new Map(
    Array.isArray(offered) ? offered.filter(each => each.exit).map(each => [each.id, each.exit!.serving]) : []
  )
  const location = route?.location
  if (location && !serving.has(location.id)) serving.set(location.id, location.exit?.serving)
  const charged = new Set(
    [...(Array.isArray(offered) ? offered : []), ...(location ? [location] : [])]
      .filter(each => each.settings.policy === 'STAGE')
      .map(each => each.id)
  )
  return {
    serving,
    charged,
    inUse: location ? { id: location.id, through: route.through, serving: location.exit?.serving } : null,
  }
}
