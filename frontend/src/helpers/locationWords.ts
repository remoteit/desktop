import type { TFunction } from 'i18next'
import type { Location } from '../services/graphQLLocations'
import { carrying as memberCarrying } from './memberWords'

/* How the Locations pages say a location: its roles, how many devices serve it, and its place. Shared by the list
   (pages/LocationsPage.tsx), its page (pages/LocationPage.tsx) and the form that makes one (pages/LocationAddPage.tsx). */

// A location's name rides in every device's exits list, whose parser takes 255 bytes: graphql refuses a longer one.
export const NAME_BYTES = 255

export const nameTooLong = (name: string) => new TextEncoder().encode(name).length > NAME_BYTES

export const nameTooLongWords = (t: TFunction) =>
  t('locations.nameTooLong', 'Use a shorter name. A name can be at most 255 bytes.')

export function rolesLine(t: TFunction, location: Pick<Location, 'proxy' | 'exit'>): string {
  if (location.proxy && location.exit) return t('locations.rolesBoth', 'Proxy server and exit')
  if (location.proxy) return t('locations.rolesProxy', 'Proxy server')
  if (location.exit) return t('locations.rolesExit', 'Exit')
  return t('locations.rolesNone', 'No roles on')
}

export function membersLine(t: TFunction, count: number): string {
  if (!count) return t('locations.membersNone', 'No devices')
  return t('locations.members', {
    count,
    defaultValue_one: '{{count}} device',
    defaultValue_other: '{{count}} devices',
  })
}

// Roles on · how many devices serve it (seen by whoever manages it) · its place.
export function locationLine(t: TFunction, location: Location): string {
  return [rolesLine(t, location), location.manage ? membersLine(t, location.devices.length) : '', placeOf(location)]
    .filter(Boolean)
    .join(' · ')
}

export const placeOf = (location: Pick<Location, 'place'>) => location.place?.provider || ''

// Its exit carried now: some member takes its traffic. Whether it is offered to the person looking (LocationExit.offered)
// is another thing: a device may route through an exit its network offers, which its manager holds no grant to.
export const exitCarried = (exit: Pick<NonNullable<Location['exit']>, 'dormant' | 'serving'> | null | undefined) =>
  !!exit && !exit.dormant && (exit.serving ? exit.serving.carrying > 0 : true)

// Some device of it carries its traffic now.
export const carrying = (location: Pick<Location, 'devices'>) => location.devices.some(memberCarrying)

export const tagged = (location: Pick<Location, 'tags'>, tag: ITag): boolean =>
  location.tags.some(carried => carried.name.toLowerCase() === tag.name.toLowerCase())
