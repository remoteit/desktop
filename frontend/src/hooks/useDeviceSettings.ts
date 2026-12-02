import { useCallback, useEffect, useState } from 'react'
import {
  DeviceSetting,
  DeviceSettingName,
  graphQLDeviceSettings,
  graphQLSetDeviceSetting,
} from '../services/graphQLDeviceSettings'
import { useDeviceSessions } from './useDeviceSessions'
import { useLockedAccounts } from './useAccountLocked'

type Read = ReturnType<typeof graphQLDeviceSettings>

// One read per device for every row that asks in the same moment: a page shows several of its settings. One asked
// once an account is let in (locks, the accounts locked) is a new read, not the one made before.
const reading = new Map<string, Read>()
function read(deviceId: string, locks = ''): Read {
  const key = `${deviceId} ${locks}`
  let answer = reading.get(key)
  if (!answer) {
    answer = graphQLDeviceSettings(deviceId).finally(() => reading.delete(key))
    reading.set(key, answer)
  }
  return answer
}

// Every part of a page showing a device's settings, told to read them again after graphql changed them by something
// else: the device moved to another product, or detached from one.
const watchers = new Set<(deviceId: string) => void>()
export const refreshDeviceSettings = (deviceId: string) => watchers.forEach(watcher => watcher(deviceId))

export type DeviceSettings = {
  // undefined while read; null where the API has no settings (or could not say), for the caller's own controls
  settings: DeviceSetting[] | null | undefined
  setting: (name: DeviceSettingName) => DeviceSetting | undefined
  set: (name: DeviceSettingName, value: any) => Promise<boolean>
  reload: () => Promise<void> // after a change graphql makes to a setting with something else (a proxy's listening)
}

/* A device's settings (services/graphQLDeviceSettings), behind the device-sessions gate: null with the gate off, as
   for an API without them. A change here is the answer's to show — each row owns its own setting. */
export function useDeviceSettings(deviceId?: string): DeviceSettings {
  const enabled = useDeviceSessions()
  const [settings, setSettings] = useState<DeviceSetting[] | null>()
  // Read again once an account is let in: refused while it was locked, the read said it had none.
  const locks = useLockedAccounts()

  useEffect(() => {
    setSettings(enabled && deviceId ? undefined : null)
  }, [enabled, deviceId])

  // Those shown stay while read again for an account let in.
  useEffect(() => {
    if (!enabled || !deviceId) return
    let current = true
    read(deviceId, locks).then(result => {
      if (current) setSettings(Array.isArray(result) ? result : null)
    })
    return () => {
      current = false
    }
  }, [enabled, deviceId, locks])

  const setting = useCallback((name: DeviceSettingName) => settings?.find(s => s.name === name), [settings])

  const set = useCallback(
    async (name: DeviceSettingName, value: any) => {
      if (!deviceId) return false
      const result = await graphQLSetDeviceSetting(deviceId, name, value)
      if (result === 'ERROR') return false
      setSettings(list => (list ? [...list.filter(s => s.name !== name), result] : list))
      return true
    },
    [deviceId]
  )

  const reload = useCallback(async () => {
    if (!enabled || !deviceId) return
    const result = await read(deviceId, locks)
    setSettings(Array.isArray(result) ? result : null)
  }, [enabled, deviceId, locks])

  useEffect(() => {
    const watcher = (changed: string) => changed === deviceId && reload()
    watchers.add(watcher)
    return () => {
      watchers.delete(watcher)
    }
  }, [deviceId, reload])

  return { settings, setting, set, reload }
}
