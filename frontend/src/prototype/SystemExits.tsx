import React, { useState } from 'react'
import { useSelector } from 'react-redux'
import {
  Box,
  Button,
  Link,
  List,
  ListItem,
  ListItemIcon,
  ListItemSecondaryAction,
  ListItemText,
  ListSubheader,
  Switch,
  Typography,
} from '@mui/material'
import { Link as RouterLink } from 'react-router-dom'
import { State } from '../store'
import { getDevices } from '../selectors/devices'
import { graphQLDeviceExit } from '../services/graphQLExits'
import { useAccountExits } from '../hooks/useAccountExits'
import { useDeviceSettings } from '../hooks/useDeviceSettings'
import { useReadEffect } from '../hooks/useReadAgain'
import { DeviceServicesSetting } from '../components/DeviceServicesSetting'
import { ListItemLocation } from '../components/ListItemLocation'
import { IconButton } from '../buttons/IconButton'
import { Icon } from '../components/Icon'
import { Gutters } from '../components/Gutters'
import { protoFlags, useThisMachine } from './thisDeviceOption'

export const AllowConnectionsRow: React.FC<{ device: IDevice; canManage: boolean }> = ({ device, canManage }) => {
  const settings = useDeviceSettings(device.virtual ? undefined : device.id)
  return (
    <DeviceServicesSetting
      settings={settings}
      canManage={canManage}
      label="Allow connections to this device"
      subLabel="People you share with can reach the services below."
    />
  )
}

const useExitNamed = (name?: string) => {
  const { value } = useAccountExits()
  if (!name || !value || typeof value !== 'object') return undefined
  return [...value.own, ...value.shared].find(e => e.name === name)
}

export const UsesExitLine: React.FC<{ device: IDevice }> = ({ device }) => {
  const machine = useThisMachine()
  const flags = protoFlags()
  const isThis = machine.uid === device.id
  const [read, setRead] = useState<{ id: string; name: string } | null>()
  const named = useExitNamed(isThis ? flags.usesExit : undefined)
  const [on, setOn] = useState(!!flags.usingNow)

  useReadEffect(() => {
    graphQLDeviceExit(device.id).then(r => setRead(r && typeof r === 'object' && r.usesExit ? r.usesExit : null))
  }, [device.id])

  const exit = named ? { id: named.id, name: named.name } : read
  if (!exit) return null
  return (
    <List disablePadding data-uses-exit>
      <ListItem dense>
        <ListItemIcon>
          <Icon name="arrow-right-from-bracket" size="md" color={on || !isThis ? 'primary' : 'grayDark'} />
        </ListItemIcon>
        <ListItemText
          primary={
            <>
              Uses exit{' '}
              <Link component={RouterLink} to={`/exits/${exit.id}`}>
                {exit.name}
              </Link>
            </>
          }
          secondary={
            isThis
              ? on
                ? 'All internet traffic from this Mac goes through it.'
                : 'Off. Traffic goes out directly.'
              : undefined
          }
        />
        {isThis && (
          <ListItemSecondaryAction>
            <Switch
              edge="end"
              checked={on}
              onChange={() => setOn(!on)}
              inputProps={{ 'aria-label': `Use ${exit.name}` }}
            />
          </ListItemSecondaryAction>
        )}
      </ListItem>
    </List>
  )
}

const FAKE_USERS: ILookup<string[]> = { Rocky: ['garage-pi'], Lab: [] }

export const ExitIntro: React.FC = () => (
  <Gutters top={null} bottom="sm">
    <Typography variant="body2" color="textSecondary" data-intro>
      Devices you add here send all their internet traffic through this exit. Exit devices carry that traffic out to
      the internet.
    </Typography>
  </Gutters>
)

export const ExitUsers: React.FC<{ exitName: string; manage: boolean }> = ({ exitName, manage }) => {
  const devices = useSelector((state: State) => getDevices(state))
  const machine = useThisMachine()
  const flags = protoFlags()
  const [removed, setRemoved] = useState<string[]>([])
  const [adding, setAdding] = useState(false)
  const names = FAKE_USERS[exitName] ?? []
  const users = devices.filter(
    d =>
      !removed.includes(d.id) &&
      (names.includes(d.name) || (flags.usesExit === exitName && machine.account?.id === d.id))
  )
  const usingNow = (d: IDevice) => (machine.account?.id === d.id ? !!flags.usingNow : true)
  return (
    <List data-users>
      <ListSubheader>
        Devices using this exit
        {manage && (
          <Button size="small" startIcon={<Icon name={adding ? 'times' : 'plus'} size="sm" />} onClick={() => setAdding(!adding)}>
            {adding ? 'Cancel' : 'Add device'}
          </Button>
        )}
      </ListSubheader>
      {users.map(d => (
        <ListItemLocation
          key={d.id}
          to={`/devices/${d.id}`}
          icon={<Icon name={machine.account?.id === d.id ? 'laptop' : 'hdd'} size="md" color="grayDarker" />}
          title={machine.account?.id === d.id ? `${d.name} (this Mac)` : d.name}
          subtitle={usingNow(d) ? 'Using it now' : 'May use it · off now'}
          dense
        >
          {manage && (
            <ListItemSecondaryAction>
              <IconButton icon="times" title="Remove from this exit" onClick={() => setRemoved([...removed, d.id])} />
            </ListItemSecondaryAction>
          )}
        </ListItemLocation>
      ))}
      {!users.length && !adding && (
        <ListItem>
          <ListItemText secondary="No device uses this exit yet." />
        </ListItem>
      )}
      {adding && (
        <ListItem>
          <ListItemText secondary="Choose a device. It may then use this exit; it is switched on from that device." />
        </ListItem>
      )}
    </List>
  )
}

export const ExitsEmpty: React.FC = () => (
  <Gutters top="sm">
    <Box display="flex" flexDirection="column" alignItems="flex-start" gap={1.5} data-empty>
      <Typography variant="body2" color="textSecondary">
        No exits yet. An exit sends your devices’ internet traffic out through one of your devices, such as a computer
        at home or in the office.
      </Typography>
      <Button variant="contained" size="small" component={RouterLink} to="/exits/new">
        Create exit
      </Button>
    </Box>
  </Gutters>
)
