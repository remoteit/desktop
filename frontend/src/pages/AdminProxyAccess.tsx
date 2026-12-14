import React, { useEffect, useState } from 'react'
import { List, ListSubheader } from '@mui/material'
import { Location } from '../services/graphQLLocations'
import { memberNames, remoteitLocations } from '../services/adminRemoteitLocations'
import { ProxyAccessList } from '../components/ProxyAccessList'
import { SelectSetting } from '../components/SelectSetting'

/* Who used Remote.It's proxy servers (graphql adminProxyAccess): every visitor connection, failures and refusals with
   their reasons, the address whole — one location's, whichever of its devices served it; one device's; or all of
   them, each saying the device that served it, by its name. Admins only; English only, as the rest of /admin. */
export const AdminProxyAccess: React.FC = () => {
  const [locations, setLocations] = useState<Location[]>([])
  // A location's id, or a device's as device:<id>; none for all of them.
  const [chosen, setChosen] = useState('')

  useEffect(() => {
    remoteitLocations().then(list => {
      if (Array.isArray(list)) setLocations(list.filter(location => location.proxy))
    })
  }, [])

  const device = chosen.startsWith('device:') ? chosen.slice('device:'.length) : undefined
  const names = memberNames(locations)

  return (
    <List>
      <ListSubheader>Remote.It's proxy servers: recent access</ListSubheader>
      <SelectSetting
        icon="server"
        label="Location or device"
        value={chosen}
        values={[
          { key: '', name: 'The pool’s devices' },
          ...locations.map(location => ({ key: location.id, name: location.name })),
          ...locations.flatMap(location =>
            location.devices.map(member => ({
              key: `device:${member.device.id}`,
              name: `${member.device.name || member.device.id} (${location.name})`,
            }))
          ),
        ]}
        onChange={setChosen}
      />
      <ProxyAccessList
        scope={{ admin: true, location: chosen && !device ? chosen : undefined, deviceId: device }}
        showEndpoint
        devices={device ? undefined : names}
      />
    </List>
  )
}
