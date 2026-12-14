import React, { useEffect, useState } from 'react'
import { List, ListItem, ListItemText, ListSubheader, Typography } from '@mui/material'
import { UNSUPPORTED } from '../services/graphQLDaemon'
import { Location, rolesOn } from '../services/graphQLLocations'
import { remoteitLocations } from '../services/adminRemoteitLocations'
import { ListItemLocation } from '../components/ListItemLocation'
import { LoadingMessage } from '../components/LoadingMessage'
import { Gutters } from '../components/Gutters'
import { Notice } from '../components/Notice'

// What a Remote.It location does and holds, in a line: its roles, its devices, its place.
export function locationLine(location: Location) {
  const roles = rolesOn(location).map(role => (role === 'PROXY' ? 'proxy server' : 'exit'))
  const devices = location.devices.length
  return [
    roles.length ? roles.join(' and ') : 'no role on',
    devices === 1 ? '1 device' : `${devices} devices`,
    location.place?.provider,
  ]
    .filter(Boolean)
    .join(' · ')
}

/* Remote.It's locations, each linking to its Location page. Its staff manage them there as members of the Remote.It
   account — roles, settings, devices and the products its machines register with —; this list only finds them.
   English only, as the rest of /admin. */
export const AdminLocations: React.FC = () => {
  const [locations, setLocations] = useState<Location[] | 'ERROR' | typeof UNSUPPORTED>()

  useEffect(() => {
    remoteitLocations().then(setLocations)
  }, [])

  if (locations === undefined) return <LoadingMessage />
  if (locations === 'ERROR')
    return (
      <Notice severity="error" fullWidth>
        Could not read Remote.It's locations.
      </Notice>
    )
  if (locations === UNSUPPORTED) return null // the page above says why

  return (
    <>
      <List>
        <ListSubheader>Remote.It's locations</ListSubheader>
        {!locations.length && (
          <ListItem>
            <ListItemText secondary="None you can see." />
          </ListItem>
        )}
        {locations.map(location => (
          <ListItemLocation
            key={location.id}
            to={`/locations/${location.id}`}
            icon="map-marker-alt"
            title={location.name}
            subtitle={locationLine(location)}
          />
        ))}
      </List>
      <Gutters>
        <Typography variant="caption" color="textSecondary" data-testid="managed-under">
          Managed under the Remote.It account: its members change them on its Locations pages.
        </Typography>
      </Gutters>
    </>
  )
}
