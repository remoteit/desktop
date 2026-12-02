import { useEffect, useState } from 'react'
import { DeviceSignIn, graphQLDeviceSignIns } from '../services/deviceSignIns'
import { useDeviceSessions } from './useDeviceSessions'
import { useLetIn } from './useAccountLocked'

/* A device's sign-ins per account (services/deviceSignIns), behind the device-sessions gate: undefined while read, null
   where the API has none (or the gate is off). */
export function useDeviceSignIns(deviceId?: string): DeviceSignIn[] | null | undefined {
  const enabled = useDeviceSessions()
  const [signIns, setSignIns] = useState<DeviceSignIn[] | null>()
  // Read again once an account is let in: refused while it was locked, the read said it had none.
  const letIn = useLetIn()

  useEffect(() => {
    if (!enabled || !deviceId) {
      setSignIns(null)
      return
    }
    let current = true
    graphQLDeviceSignIns(deviceId).then(result => {
      if (current) setSignIns(result)
    })
    return () => {
      current = false
    }
  }, [enabled, deviceId, letIn])

  return signIns
}
