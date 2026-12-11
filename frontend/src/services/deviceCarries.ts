import type { DeviceRuns } from './graphQLDeviceRuns'
import { accountCache } from '../models/accountScope'

/* Whether each device carries an exit or a proxy: what its page shows an Exit tab and its sharing controls by
   (hooks/useDeviceCarries). Kept by device, and told in ONE place by everything that knows what a device runs: each
   read of its runs, and each change to them as graphql answers it (services/graphQLDeviceRuns: added to an exit or a
   proxy, drained, resumed, retired, removed) — wherever the change is made, an exit's page or the device's own. A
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

export const runsCarry = (runs?: DeviceRuns | null) => !!(runs?.exit || runs?.proxy)

/** Whether an answer to what is asked now is still current when it comes: not once the cache was dropped since. */
export function deviceCarriesSince(): () => boolean {
  const at = generation
  return () => at === generation
}

/** What a device runs, as a change to it answered. */
export function setDeviceCarries(deviceId: string, runs?: DeviceRuns | null) {
  told.set(deviceId, (told.get(deviceId) || 0) + 1)
  carried.set(deviceId, runsCarry(runs))
  notify()
}

/** A read of what a device runs, begun now: how to tell its answer. Kept only if no change to the device was answered
 *  and the cache was not dropped since — every read is told through here, whichever page made it. */
export function deviceRunsRead(deviceId: string): (runs?: DeviceRuns | null) => void {
  const at = generation
  const before = told.get(deviceId)
  return runs => {
    if (at !== generation || told.get(deviceId) !== before) return
    carried.set(deviceId, runsCarry(runs))
    notify()
  }
}

/** Asks what a device runs, once, with the read given; again after one that failed. */
export async function askDeviceCarries(
  deviceId: string,
  read: (deviceId: string) => Promise<DeviceRuns | null | 'ERROR' | 'UNSUPPORTED'>
) {
  if (asked.has(deviceId)) return
  asked.add(deviceId)
  const at = generation
  const tell = deviceRunsRead(deviceId)
  const runs = await read(deviceId)
  if (runs === 'ERROR' && at === generation) asked.delete(deviceId)
  tell(typeof runs === 'object' ? runs : null)
}
