import { useEffect, useState } from 'react'
import type { ExitServing } from '../../services/graphQLLocations'

/* What the account knows of the exits this machine's engine lists (the page's, signed in): each one's devices counted
   (LocationExit.serving) — the engine names a location by its id, and Remote.It picks which of its members carries
   each new connection — and the member its traffic goes through now (DeviceRoute.through). The bridge says neither;
   This device reads them through the page (pages/ThisDevicePage.tsx), and shows the engine's list alone without them. */

export type CloudExits = {
  serving: Map<string, ExitServing | null | undefined>
  // The location the account says the machine routes through, with the member of it in use (none while Protect is off).
  inUse: { id: string; through: { id: string; name: string | null } | null; serving?: ExitServing | null } | null
  // The locations whose exit traffic is charged as the stage's (settings.policy STAGE), by id: where the usage shows.
  charged?: Set<string>
}

export type ReadCloudExits = (deviceId: string) => Promise<CloudExits | null>

// Read as the device is known and again whenever `key` changes (the route, Protect on or off): the device in use moves
// with them. Nothing without a reader or a device.
export function useCloudExits(read: ReadCloudExits | undefined, deviceId: string | undefined, key: string) {
  const [exits, setExits] = useState<CloudExits | null>(null)
  useEffect(() => {
    if (!read || !deviceId) return setExits(null)
    let current = true
    read(deviceId).then(
      next => current && setExits(next),
      () => current && setExits(null)
    )
    return () => {
      current = false
    }
  }, [read, deviceId, key])
  return exits
}
