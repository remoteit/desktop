import React from 'react'
import { useSelector } from 'react-redux'
import { Box, Button, Divider, List, ListItem, ListItemText, Typography } from '@mui/material'
import { State } from '../store'
import { Container } from '../components/Container'
import { Title } from '../components/Title'
import { Notice } from '../components/Notice'
import { Gutters } from '../components/Gutters'
import { useThisDeviceModel } from '../components/thisDevice/model'
import { ThisDeviceAdvanced } from '../components/thisDevice/ThisDeviceAdvanced'
import { ThisDevice } from '../services/thisDevice'
import { useThisMachine } from './thisDeviceOption'

const heading = (text: string) => (
  <Typography variant="subtitle1" paddingX={2}>
    {text}
  </Typography>
)

const ENGINE: ILookup<string> = {
  online: 'Running',
  starting: 'Starting',
  offline: 'Can’t reach Remote.It',
  signedOut: 'Signed out',
  stopped: 'Stopped',
}

const SystemSettings: React.FC<{ device: ThisDevice }> = ({ device }) => {
  const m = useThisDeviceModel(device)
  const machine = useThisMachine()
  const email = useSelector((state: State) => state.user?.email)
  const status = m.status
  const d = status?.device
  const kind = m.kind
  const versions = [d?.package && `App ${d.package}`, d?.connectd && `Agent ${d.connectd}`].filter(Boolean).join(' · ')
  return (
    <Box data-system-settings>
      <List data-section="account">
        {heading('Account')}
        {machine.signedIn ? (
          <ListItem secondaryAction={<Button size="small">Sign out</Button>}>
            <ListItemText primary={email} secondary="Signed in on this Mac" />
          </ListItem>
        ) : (
          <ListItem secondaryAction={<Button size="small" variant="contained">Sign in</Button>}>
            <ListItemText primary="Not signed in" secondary="Sign in to reach your devices from this Mac." />
          </ListItem>
        )}
        {machine.signedIn && (
          <ListItem secondaryAction={<Button size="small">Add account</Button>}>
            <ListItemText secondary="Switch between accounts from the menu bar." />
          </ListItem>
        )}
      </List>
      <List data-section="remoteit">
        {heading(`Remote.It on this ${kind}`)}
        <ListItem
          secondaryAction={
            status?.engine === 'stopped' ? (
              <Button size="small" variant="contained">Start Remote.It</Button>
            ) : !d ? (
              <Button size="small" variant="contained">Set up this {kind}</Button>
            ) : undefined
          }
        >
          <ListItemText
            primary={status ? ENGINE[status.engine] ?? status.engine : 'Unknown'}
            secondary={d ? `Set up as ${d.name}` : `This ${kind} is not set up yet.`}
          />
        </ListItem>
        {versions && (
          <ListItem>
            <ListItemText primary="Versions" secondary={versions} />
          </ListItem>
        )}
      </List>
      <Divider />
      <ThisDeviceAdvanced device={device} m={m} system />
    </Box>
  )
}

export const SystemSettingsPage: React.FC = () => {
  const machine = useThisMachine()
  return (
    <Container
      gutterBottom
      bodyProps={{ verticalOverflow: true }}
      header={
        <Typography variant="h1">
          <Title>This {machine.kind}</Title>
        </Typography>
      }
    >
      {machine.device ? (
        <SystemSettings device={machine.device} />
      ) : (
        <Gutters>
          <Notice>These settings are in the Remote.It app on your computer.</Notice>
        </Gutters>
      )}
    </Container>
  )
}
