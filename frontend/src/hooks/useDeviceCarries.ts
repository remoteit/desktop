import { useEffect, useSyncExternalStore } from 'react'
import { graphQLDeviceRuns, DeviceRuns } from '../services/graphQLDeviceRuns'
import { useDeviceSessions } from './useDeviceSessions'
import { accountCache } from '../models/accountScope'

const carried = new Map<string, boolean>()
const asked = new Set<string>()
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(listener => listener())
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
let generation = 0

accountCache(() => {
  carried.clear()
  asked.clear()
  generation++
  notify()
})

export const runsCarry = (runs?: DeviceRuns | null) => !!(runs?.exit || runs?.proxy)

// What is said of a device last stands: each telling is counted, and a read made before one lands nowhere.
const told = new Map<string, number>()

export function setDeviceCarries(deviceId: string, runs?: DeviceRuns | null) {
  told.set(deviceId, (told.get(deviceId) || 0) + 1)
  carried.set(deviceId, runsCarry(runs))
  notify()
}

async function ask(deviceId: string) {
  if (asked.has(deviceId)) return
  asked.add(deviceId)
  const read = generation
  const before = told.get(deviceId)
  const runs = await graphQLDeviceRuns(deviceId)
  if (read !== generation) return
  if (runs === 'ERROR') asked.delete(deviceId)
  // Told since by the page that reads its runs (after a change there): that is newer than this answer.
  if (told.get(deviceId) !== before) return
  carried.set(deviceId, typeof runs === 'object' && runsCarry(runs))
  notify()
}

// Whether a device carries an exit or a proxy: undefined while read; false for a virtual device or without device
// sessions, which run neither.
export function useDeviceCarries(device?: Pick<IDevice, 'id' | 'virtual'>): boolean | undefined {
  const deviceSessions = useDeviceSessions()
  const id = deviceSessions && device && !device.virtual ? device.id : undefined
  const value = useSyncExternalStore(subscribe, () => (id ? carried.get(id) : undefined))
  // Asked again whenever the cache is dropped — an account let in, left, or seen with another role
  // (models/accountScope): a device still shown would otherwise stay unread, its Exit tab gone.
  const dropped = useSyncExternalStore(subscribe, () => generation)
  useEffect(() => {
    if (id) ask(id)
  }, [id, dropped])
  if (!device) return undefined
  return id ? value : false
}
