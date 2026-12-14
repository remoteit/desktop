import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import {
  Box,
  Button,
  ListItem,
  ListItemIcon,
  ListItemText,
  ListSubheader,
  MenuItem,
  TextField,
  Typography,
} from '@mui/material'
import type { DeviceNetwork } from '../services/graphQLDeviceNetworks'
import {
  Location,
  NetworkLocation,
  graphQLAccountLocations,
  graphQLNetworkLocations,
  graphQLSetNetworkLocation,
  isRefused,
} from '../services/graphQLLocations'
import { IconButton } from '../buttons/IconButton'
import { Gutters } from './Gutters'
import { Icon } from './Icon'
import { Notice } from './Notice'
import { useAccountLocked } from '../hooks/useAccountLocked'
import { exitCarried } from '../helpers/locationWords'

/* A network's locations: those whose exit its devices that can reach may route through, whichever of the location's
   devices takes the traffic. Its managers add one of the account's own locations, and remove one; one another account
   added says whose it is. An offer counts only while the location's exit is on. A location offered by plan takes no
   network offers, so it is never offered here. A refusal is said in graphql's words. Never on a link. */
export const NetworkLocations: React.FC<{ network: DeviceNetwork; accountId: string }> = ({ network, accountId }) => {
  const { t } = useTranslation()
  const [locations, setLocations] = useState<NetworkLocation[] | null>(null)
  const [choices, setChoices] = useState<Location[]>([])
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string>()
  const manage = network.permissions.includes('MANAGE')
  const locked = useAccountLocked(accountId)

  // Only the last read asked for lands: one made while the account was locked may answer after it was let in.
  const reads = useRef(0)
  const load = useCallback(async () => {
    const read = ++reads.current
    const all = await graphQLNetworkLocations(accountId)
    if (read !== reads.current) return
    setLocations(all instanceof Map ? all.get(network.id) ?? [] : null)
    if (!(all instanceof Map) || !manage) return
    const account = await graphQLAccountLocations(accountId)
    if (read !== reads.current) return
    setChoices(
      account && typeof account === 'object'
        ? account.own.filter(location => location.manage && location.settings.offeredTo !== 'PLAN')
        : []
    )
  }, [accountId, network.id, manage])

  useEffect(() => {
    load()
  }, [load, locked])

  if (!locations || network.kind === 'LINK') return null

  const offered = new Set(locations.map(location => location.id))
  const addable = choices.filter(location => !offered.has(location.id))
  const set = async (location: string, on: boolean) => {
    setBusy(true)
    setAdding(false)
    const result = await graphQLSetNetworkLocation(network.id, location, on)
    setRefusal(
      isRefused(result)
        ? result.reason || t('networkLocations.failed', 'Couldn’t change the locations. Try again.')
        : undefined
    )
    await load()
    setBusy(false)
  }

  // Under the network's devices, in their list.
  return (
    <>
      <ListSubheader
        sx={{ display: 'flex', alignItems: 'center', marginTop: 2, borderTop: 1, borderColor: 'grayLight.main' }}
      >
        {t('networkLocations.title', 'Route through')}
        {manage && !!addable.length && (
          <Box sx={{ marginLeft: 'auto' }}>
            <Button size="small" data-add-location disabled={busy} onClick={() => setAdding(!adding)}>
              {t('networkLocations.add', 'Add location')}
            </Button>
          </Box>
        )}
      </ListSubheader>
      {!!locations.length && (
        <Gutters top="xs" bottom="xs">
          <Typography variant="caption" component="p" color="textSecondary">
            {t('networkLocations.intro', 'Devices in this network can route through these locations.')}
          </Typography>
        </Gutters>
      )}
      {adding && (
        <Gutters>
          <TextField
            variant="filled"
            select
            fullWidth
            size="small"
            label={t('networkLocations.choose', 'Location')}
            value=""
            onChange={event => set(String(event.target.value), true)}
          >
            {addable.map(location => (
              <MenuItem key={location.id} value={location.id}>
                {!location.exit
                  ? t('networkLocations.chooseOff', '{{location}} · exit off', { location: location.name })
                  : location.exit.dormant
                  ? t('networkLocations.chooseDormant', '{{location}} · waiting for a device', {
                      location: location.name,
                    })
                  : location.name}
              </MenuItem>
            ))}
          </TextField>
        </Gutters>
      )}
      {locations.map(location => (
        <ListItem
          key={location.id}
          dense
          data-network-location={location.id}
          secondaryAction={
            manage && (
              <IconButton
                icon="times"
                title={t('networkLocations.remove', 'Remove {{location}}', { location: location.name })}
                size="sm"
                disabled={busy}
                onClick={() => set(location.id, false)}
              />
            )
          }
        >
          <ListItemIcon>
            <Icon name="door-open" size="md" color={exitCarried(location.exit) ? undefined : 'grayDark'} />
          </ListItemIcon>
          <ListItemText primary={location.name} secondary={locationLine(t, location, network.owner.id)} />
        </ListItem>
      ))}
      {!locations.length && (
        <Gutters top="xs" bottom="sm">
          <Typography variant="caption" component="p" color="textSecondary">
            {t('networkLocations.none', 'No locations yet. Add one so devices in this network can route through it.')}
          </Typography>
        </Gutters>
      )}
      {refusal && (
        <Gutters>
          <Notice severity="warning" fullWidth>
            {refusal}
          </Notice>
        </Gutters>
      )}
    </>
  )
}

// What a location's exit is now, for the network's devices — and whose it is, when not the network's account's.
export function locationLine(t: TFunction, location: NetworkLocation, networkOwner: string): string {
  // Carried or not, as the network's devices meet it: not whether it is offered to the person looking.
  const state = !location.exit
    ? t('networkLocations.exitOff', 'Exit off')
    : exitCarried(location.exit)
    ? t('networkLocations.offered', 'Ready')
    : location.exit.dormant
    ? t('networkLocations.dormant', 'Waiting for a device')
    : t('networkLocations.notOffered', 'Not available now')
  return location.owner && location.owner.id !== networkOwner && location.owner.email
    ? t('networkLocations.whose', '{{state}} · from {{email}}', { state, email: location.owner.email })
    : state
}
