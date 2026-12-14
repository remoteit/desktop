import { useEffect, useSyncExternalStore } from 'react'
import { graphQLDeviceLocation } from '../services/graphQLLocations'
import {
  askDeviceCarries,
  deviceCarries,
  deviceCarriesDropped,
  subscribeDeviceCarries,
} from '../services/deviceCarries'
import { useDeviceSessions } from './useDeviceSessions'

// Whether a device serves a location (services/deviceCarries): undefined while read; false for a virtual
// device or without device sessions, which serve none.
export function useDeviceCarries(device?: Pick<IDevice, 'id' | 'virtual'>): boolean | undefined {
  const deviceSessions = useDeviceSessions()
  const id = deviceSessions && device && !device.virtual ? device.id : undefined
  const value = useSyncExternalStore(subscribeDeviceCarries, () => (id ? deviceCarries(id) : undefined))
  // Asked again whenever the cache is dropped — an account let in, left, or seen with another role
  // (models/accountScope): a device still shown would otherwise stay unread, its Location tab gone.
  const dropped = useSyncExternalStore(subscribeDeviceCarries, deviceCarriesDropped)
  useEffect(() => {
    if (id) askDeviceCarries(id, graphQLDeviceLocation)
  }, [id, dropped])
  if (!device) return undefined
  return id ? value : false
}
