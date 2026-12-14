import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Box, Checkbox, FormControlLabel, MenuItem, Radio, RadioGroup, TextField, Typography } from '@mui/material'
import {
  Location,
  LocationMember,
  graphQLAccountLocations,
  graphQLAddLocationDevice,
  graphQLCreateLocation,
  graphQLDeleteLocation,
  graphQLSetLocationExit,
  graphQLSetLocationProxy,
  isRefused,
} from '../services/graphQLLocations'
import { lanAddWarning } from '../helpers/memberWords'
import { nameTooLong, rolesLine } from '../helpers/locationWords'
import { ProxyKindChoice } from './ProxyKindChoice'
import { LoadingMessage } from './LoadingMessage'
import { Confirm } from './Confirm'
import { Notice } from './Notice'

// A location's name rides in every exits list, whose parser takes 255 bytes of UTF-8.
type Props = {
  device: { id: string; name: string; ownerId: string }
  onClose: () => void
  // The member after; warning: a role asked for that was not turned on, in graphql's words.
  onDone: (member: LocationMember, location: { id: string; name: string }, warning?: string) => void
}

/* "Add to a location" (graphql-api docs/LOCATIONS.md §1 rules 13–18): the device added to one of its account's locations
   — those you manage —, or to a new one made by name, with the proxy server (Internet or Local network, for good) or the
   exit turned on if asked. A new one is made with both roles off, the device added, then each role asked for turned on:
   a role is never refused for its members, and a local proxy server takes its network from its member. A new location
   whose add is refused is deleted again, so nothing is left behind. Every refusal is graphql's, said as it is. Added to
   a location whose exit's users reach its members' local networks, the device opens its own to them: said before. */
export const AddToLocationDialog: React.FC<Props> = ({ device, onClose, onDone }) => {
  const { t } = useTranslation()
  const [locations, setLocations] = useState<Location[]>()
  const [mode, setMode] = useState<'existing' | 'new'>('new')
  const [chosen, setChosen] = useState('')
  const [name, setName] = useState(device.name)
  const [proxy, setProxy] = useState(false)
  const [local, setLocal] = useState(false)
  const [exit, setExit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string>()

  // The account's own locations you manage: a member is owned by its location's owner.
  useEffect(() => {
    let live = true
    graphQLAccountLocations(device.ownerId).then(read => {
      if (!live) return
      const own = typeof read === 'object' ? read.own.filter(location => location.manage) : []
      setLocations(own)
      if (own.length) setMode('existing')
    })
    return () => {
      live = false
    }
  }, [device.ownerId])

  const long = nameTooLong(name.trim())
  const target = locations?.find(location => location.id === chosen)
  const ready = mode === 'new' ? !!name.trim() && !long : !!target

  const add = async () => {
    setBusy(true)
    setRefusal(undefined)
    const refused = (reason: string, fallback: string) => {
      setBusy(false)
      setRefusal(reason || fallback)
    }
    let location: { id: string; name: string } | undefined = target
    if (mode === 'new') {
      const created = await graphQLCreateLocation({ name: name.trim(), accountId: device.ownerId })
      if (isRefused(created))
        return refused(created.reason, t('addToLocation.notMade', 'Couldn’t create the location. Try again.'))
      location = created
    }
    if (!location) return setBusy(false)
    const added = await graphQLAddLocationDevice(location.id, device.id)
    if (isRefused(added)) {
      // Made for this device alone: not left behind without it.
      if (mode === 'new') await graphQLDeleteLocation(location.id)
      return refused(added.reason, t('addToLocation.notAdded', 'Couldn’t add the device. Try again.'))
    }
    const warnings: string[] = []
    if (mode === 'new' && proxy) {
      const on = await graphQLSetLocationProxy(location.id, true, { local })
      if (isRefused(on)) warnings.push(roleWarning(t, 'proxy', on.reason))
    }
    if (mode === 'new' && exit) {
      const on = await graphQLSetLocationExit(location.id, true)
      if (isRefused(on)) warnings.push(roleWarning(t, 'exit', on.reason))
    }
    setBusy(false)
    onDone(added, { id: location.id, name: location.name }, warnings.join(' ') || undefined)
    onClose()
  }

  return (
    <Confirm
      open
      maxWidth="sm"
      title={t('addToLocation.title', 'Add {{device}} to a location', { device: device.name })}
      action={t('addToLocation.action', 'Add to location')}
      disabled={busy || !ready || locations === undefined}
      onConfirm={add}
      onDeny={onClose}
    >
      {locations === undefined ? (
        <LoadingMessage />
      ) : (
        <RadioGroup value={mode} onChange={event => setMode(event.target.value as 'existing' | 'new')}>
          <FormControlLabel
            value="existing"
            control={<Radio />}
            disabled={!locations.length}
            label={t('addToLocation.existing', 'One of your locations')}
          />
          {mode === 'existing' && (
            <TextField
              variant="filled"
              select
              size="small"
              label={t('addToLocation.location', 'Location')}
              value={chosen}
              onChange={event => setChosen(String(event.target.value))}
              sx={{ marginLeft: 4, marginBottom: 1 }}
              data-choose-location
            >
              {locations.map(location => (
                <MenuItem key={location.id} value={location.id}>
                  {`${location.name} · ${rolesLine(t, location)}`}
                </MenuItem>
              ))}
            </TextField>
          )}
          <FormControlLabel value="new" control={<Radio />} label={t('addToLocation.new', 'A new location')} />
          {mode === 'new' && (
            <Box marginLeft={4}>
              <TextField
                variant="filled"
                size="small"
                label={t('addToLocation.name', 'Name')}
                value={name}
                error={long}
                helperText={long ? t('addToLocation.nameLong', 'This name is too long. Use a shorter one.') : undefined}
                onChange={event => setName(event.target.value)}
                data-location-name
              />
              <Box>
                <FormControlLabel
                  control={
                    <Checkbox checked={proxy} onChange={event => setProxy(event.target.checked)} data-role="proxy" />
                  }
                  label={t('addToLocation.proxy', 'Turn on its proxy server')}
                />
              </Box>
              {proxy && (
                <Box marginLeft={4} marginBottom={1}>
                  <ProxyKindChoice local={local} disabled={busy} onChange={setLocal} />
                </Box>
              )}
              <Box>
                <FormControlLabel
                  control={
                    <Checkbox checked={exit} onChange={event => setExit(event.target.checked)} data-role="exit" />
                  }
                  label={t('addToLocation.exit', 'Turn on its exit')}
                />
              </Box>
            </Box>
          )}
        </RadioGroup>
      )}
      <Typography variant="body2" color="textSecondary" marginTop={2}>
        {t('addToLocation.hint', 'The device turns on once its checks pass. It leaves any location it serves now.')}
      </Typography>
      {mode === 'existing' && target?.exit && target.settings.lan && (
        <Notice severity="warning" fullWidth gutterTop>
          <span data-lan-warning>{lanAddWarning(t, [device.name])}</span>
        </Notice>
      )}
      {refusal && (
        <Notice severity="error" fullWidth gutterTop>
          {refusal}
        </Notice>
      )}
    </Confirm>
  )
}

// A role asked for and refused: graphql's words, or where to turn it on where it gave none.
const roleWarning = (t: TFunction, role: 'proxy' | 'exit', said: string) => {
  const reason = said || t('addToLocation.turnOnThere', 'Turn it on from the location’s page.')
  return role === 'proxy'
    ? t('addToLocation.proxyNotOn', 'The proxy server wasn’t turned on: {{reason}}', { reason })
    : t('addToLocation.exitNotOn', 'The exit wasn’t turned on: {{reason}}', { reason })
}
