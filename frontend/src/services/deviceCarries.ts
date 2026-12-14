import type { LocationMember } from './graphQLLocations'
import { accountCache } from '../models/accountScope'

/* Whether each device serves a location (is its member): what its page shows a Location tab and its sharing controls by
   (hooks/useDeviceCarries). Kept by device, and told in ONE place by everything that knows it: each read of its
   membership, and each change to it as graphql answers it (services/graphQLLocations: added to a location, drained,
   resumed, retired, removed) — wherever the change is made, a location's page or the device's own. A
   change answered stands over any read begun before it: that read's answer lands nowhere. Dropped with any account
   forgotten (models/accountScope), and asked again for a device still shown. */
const carried = new Map<string, boolean>()
const asked = new Set<string>()
const told = new Map<string, number>()
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(listener => listener())
let generation = 0

accountCache(() => {
  carried.clear()
  asked.clear()
  generation++
  notify()
})

export const subscribeDeviceCarries = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** How many times the cache was dropped: a device still shown is asked again after each. */
export const deviceCarriesDropped = () => generation

export const deviceCarries = (deviceId: string): boolean | undefined => carried.get(deviceId)

export const memberCarries = (member?: LocationMember | null) => !!member

/** Whether an answer to what is asked now is still current when it comes: not once the cache was dropped since. */
export function deviceCarriesSince(): () => boolean {
  const at = generation
  return () => at === generation
}

/** Whether a device serves a location, as a change to its membership answered. */
export function setDeviceCarries(deviceId: string, carries: boolean) {
  told.set(deviceId, (told.get(deviceId) || 0) + 1)
  carried.set(deviceId, carries)
  notify()
}

/** A read of a device's membership, begun now: how to tell its answer. Kept only if no change to the device was answered
 *  and the cache was not dropped since — every read is told through here, whichever page made it. */
export function deviceMemberRead(deviceId: string): (member?: LocationMember | null) => void {
  const at = generation
  const before = told.get(deviceId)
  return member => {
    if (at !== generation || told.get(deviceId) !== before) return
    carried.set(deviceId, memberCarries(member))
    notify()
  }
}

/** Asks whether a device serves a location, once, with the read given; again after one that failed. */
export async function askDeviceCarries(
  deviceId: string,
  read: (deviceId: string) => Promise<LocationMember | null | 'ERROR' | 'UNSUPPORTED'>
) {
  if (asked.has(deviceId)) return
  asked.add(deviceId)
  const at = generation
  const tell = deviceMemberRead(deviceId)
  const member = await read(deviceId)
  if (member === 'ERROR' && at === generation) asked.delete(deviceId)
  tell(typeof member === 'object' ? member : null)
}
