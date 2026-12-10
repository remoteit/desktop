import { useCallback, useState } from 'react'
import { graphQLDeviceLentReach, LentReach } from '../services/deviceLentReach'
import { useDeviceSessions } from './useDeviceSessions'
import { useReadEffect } from './useReadAgain'

/* Lent reach on a device (services/deviceLentReach), behind the device-sessions gate: undefined while read, null where
   the API has none, you are not signed in on it, or the gate is off. `reload` reads it again — after an answer. */
export function useDeviceLentReach(deviceId?: string): { lent: LentReach | null | undefined; reload: () => void } {
  const enabled = useDeviceSessions()
  const [lent, setLent] = useState<LentReach | null>()
  const [round, setRound] = useState(0)
  const reload = useCallback(() => setRound(r => r + 1), [])

  useReadEffect(() => {
    if (!enabled || !deviceId) {
      setLent(null)
      return
    }
    let current = true
    graphQLDeviceLentReach(deviceId).then(result => {
      if (current) setLent(result)
    })
    return () => {
      current = false
    }
  }, [enabled, deviceId, round])

  return { lent, reload }
}
