import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  DeviceSetting,
  DeviceSettingName,
  graphQLDeviceSettings,
  graphQLSetDeviceSetting,
} from '../services/graphQLDeviceSettings'
import { useDeviceSessions } from './useDeviceSessions'
import { useLetIn } from './useAccountLocked'
import { forgettings, readSince, subscribeForgettings } from '../models/accountScope'

type Read = ReturnType<typeof graphQLDeviceSettings>

// One read per device for every row that asks in the same moment: a page shows several of its settings. One asked
// once an account is let in (letIn), or after one is forgotten (models/accountScope), is a new read, not the one still
// out from before.
const reading = new Map<string, Read>()
function read(deviceId: string, letIn = 0): Read {
  const key = `${deviceId} ${letIn} ${forgettings()}`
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
  const letIn = useLetIn()
  // A read asked for before a change here went through answers what was before it: not shown.
  const saves = useRef(0)
  const shown = useRef(deviceId)
  shown.current = deviceId

  // An account forgotten (models/accountScope): what was read may have been under access that ended — none shown, and
  // read anew; a read out from before lands nowhere.
  const forgets = useSyncExternalStore(subscribeForgettings, forgettings)

  useEffect(() => {
    setSettings(enabled && deviceId ? undefined : null)
  }, [enabled, deviceId, forgets])

  // Those shown stay while read again for an account let in.
  useEffect(() => {
    if (!enabled || !deviceId) return
    let current = true
    const saved = saves.current
    read(deviceId, letIn).then(result => {
      if (current && saved === saves.current) setSettings(Array.isArray(result) ? result : null)
    })
    return () => {
      current = false
    }
  }, [enabled, deviceId, letIn, forgets])

  const setting = useCallback((name: DeviceSettingName) => settings?.find(s => s.name === name), [settings])

  const set = useCallback(
    async (name: DeviceSettingName, value: any) => {
      if (!deviceId) return false
      const at = readSince()
      const result = await graphQLSetDeviceSetting(deviceId, name, value)
      if (result === 'ERROR') return false
      // An account forgotten meanwhile: the settings shown were cleared and are read anew — read once more, after the
      // save, rather than voiding the read out.
      if (!at()) {
        refreshDeviceSettings(deviceId)
        return true
      }
      if (shown.current === deviceId) saves.current++
      setSettings(list => (list ? [...list.filter(s => s.name !== name), result] : list))
      return true
    },
    [deviceId]
  )

  const reload = useCallback(async () => {
    if (!enabled || !deviceId) return
    const saved = saves.current
    // A device's read is of whichever account lists it: one out as any account is forgotten answers nothing.
    const current = readSince()
    const result = await read(deviceId, letIn)
    if (saved === saves.current && current()) setSettings(Array.isArray(result) ? result : null)
  }, [enabled, deviceId, letIn])

  useEffect(() => {
    const watcher = (changed: string) => changed === deviceId && reload()
    watchers.add(watcher)
    return () => {
      watchers.delete(watcher)
    }
  }, [deviceId, reload])

  return { settings, setting, set, reload }
}
