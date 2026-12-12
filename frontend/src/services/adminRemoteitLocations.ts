import { UNSUPPORTED } from './graphQLDaemon'
import { Location, graphQLAccountLocations, graphQLOfferedLocations } from './graphQLLocations'

/* Remote.It's locations, for the admin pages. Its staff are members of the Remote.It account and manage its locations
   on the ordinary Locations pages; here they are read to list them and to name what the stage-wide logs saw. Those
   offered to the staff member say which account is Remote.It's (remoteit: the badge); that account's own list, read
   where the staff member can, adds those with both roles off. Where it cannot be read, the offered ones stand. */
export async function remoteitLocations(): Promise<Location[] | 'ERROR' | typeof UNSUPPORTED> {
  const offered = await graphQLOfferedLocations()
  if (!Array.isArray(offered)) return offered
  const theirs = offered.filter(location => location.remoteit)
  const owner = theirs[0]?.owner.id
  if (!owner) return theirs
  const account = await graphQLAccountLocations(owner)
  if (account === 'ERROR' || account === UNSUPPORTED) return theirs
  const own = account.own.filter(location => location.remoteit)
  return [...own, ...theirs.filter(location => !own.some(each => each.id === location.id))].sort((a, b) =>
    a.name.localeCompare(b.name)
  )
}

// Each member device of those locations by its name, for a log that names devices by id.
export const memberNames = (locations: Location[]): ILookup<string> =>
  Object.fromEntries(
    locations.flatMap(location =>
      location.devices.map(member => [member.device.id, member.device.name || member.device.id])
    )
  )
