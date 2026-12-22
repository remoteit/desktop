import React, { useEffect, useState } from 'react'
import { useReadOf } from '../hooks/useReadOf'
import { useTranslation } from 'react-i18next'
import { Box, Button, Switch, List, ListItem, ListItemIcon, ListItemText, TextField, Typography } from '@mui/material'
import {
  Endpoint,
  EndpointAccess,
  EndpointKind,
  EndpointLifetime,
  NewEndpoint,
  endpointAddress,
  graphQLCreateEndpoint,
  graphQLSetServicePublicProxy,
  graphQLRemoveEndpoint,
  graphQLServiceEndpoints,
} from '../services/graphQLProxy'
import { Location, graphQLOfferedLocations } from '../services/graphQLLocations'
import { UNSUPPORTED } from '../services/graphQLDaemon'
import { AccordionMenuItem } from './AccordionMenuItem'
import { SelectSetting } from './SelectSetting'
import { ConfirmIconButton } from '../buttons/ConfirmIconButton'
import { CopyIconButton } from '../buttons/CopyIconButton'
import { ProxyAccessList } from './ProxyAccessList'
import { EndpointLocalAddresses } from './EndpointLocalAddresses'
import { TransferUsageHintText, useTransferUsageHint } from './TransferUsage'
import { Timestamp } from './Timestamp'
import { Icon } from './Icon'
import { useDeviceSessionInfo } from '../hooks/useDeviceSessionInfo'
import { publicProxyChanged } from '../services/deviceSessionInfo'
import { endpointsChanged, endpointsRead, followEndpoints } from '../services/endpointChanges'
import { locationChoice, madeBy } from '../helpers/publicAddressWords'

const KIND_ICON: Record<EndpointKind, string> = { https: 'globe', tcp: 'arrow-right-arrow-left', udp: 'wave-pulse' }

type Props = { device: IDevice; service: IService }

/* A service's public addresses (presence-server docs/proxy-plan.md): each on a location's proxy server — a name for
   https, a port for tcp and udp, at graphql's address for each, under its proxy's own name once that is active; on a
   local network proxy (graphql-api docs/PROXY-GROUPS.md §14), said to be reached on its devices' own network only,
   with its .local name and, a tcp or udp one, each device's IP and port after its public name — and making one, on a
   location offered with its proxy server on, or on the nearest pool location where none is named; and, for whoever
   manages the service, who used them (components/ProxyAccessList.tsx). Its web address (services/webAddress) is said
   to be that, and is not removed here: its next visit makes it again. Device-session API only: on an API without it,
   nothing shows. */
export const EndpointsAccordion: React.FC<Props> = ({ device, service }) => {
  const { t } = useTranslation()
  const [endpoints, load] = useReadOf(`${device.id} ${service.id}`, () =>
    graphQLServiceEndpoints(device.id, service.id)
  )
  const [locations, setLocations] = useState<Location[]>()
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState(true)
  const [busy, setBusy] = useState(false)
  const manage = device.permissions.includes('MANAGE')
  const allowed = useDeviceSessionInfo(device.id)?.publicProxy?.[service.id]
  const [proxyError, setProxyError] = useState('')
  const toggleProxy = async (enabled: boolean) => {
    if (!manage || busy || allowed === undefined) return
    if (!enabled && !window.confirm(t('endpoints.disableConfirm', 'Turn off public proxy? This removes all public addresses for this service. Direct access stays available.'))) return
    setBusy(true)
    setProxyError('')
    try {
      const answer = await graphQLSetServicePublicProxy(service.id, enabled)
      if (answer !== true) {
        setProxyError((typeof answer === 'object' && answer.reason) || t('endpoints.changeFailed', 'Could not change public proxy.'))
        return
      }
      setAdding(false)
      publicProxyChanged(device.id, service.id, enabled)
      await endpointsChanged()
    } finally {
      setBusy(false)
    }
  }
  const listed = Array.isArray(endpoints) && endpoints.length > 0
  // Public transfer is charged to the account whose service it is, and only where the location keeps the stage's
  // policy.
  const usage = useTransferUsageHint(
    device.owner?.id,
    'proxy',
    listed && (endpoints as Endpoint[]).some(endpoint => endpoint.location.settings.policy === 'STAGE')
  )

  // A public address made, removed or moved — here, by the Connect button, on another page — is listed at once.
  useEffect(() => followEndpoints(load), [load])

  // The locations offered: those to make one on. Read once something needs them.
  useEffect(() => {
    if (adding && !locations) graphQLOfferedLocations().then(list => setLocations(Array.isArray(list) ? list : []))
  }, [adding])

  if (endpoints === UNSUPPORTED || endpoints === undefined) return null

  const remove = async (id: string) => {
    setBusy(true)
    await graphQLRemoveEndpoint(id)
    await endpointsRead()
    setBusy(false)
  }

  const accessLabel = (endpoint: Endpoint) => {
    switch (endpoint.access) {
      case 'public':
        return t('endpoints.public', 'Anyone with the address')
      case 'signed-in':
        return t('endpoints.signedIn', 'People who may connect, signed in')
      case 'ip-locked':
        return t('endpoints.ipLocked', 'Only {{ip}}', { ip: endpoint.lockedIp })
      case 'latch':
        return t('endpoints.firstUserOnly', 'Only the first person to use it')
      case 'cidr':
        return t('endpoints.cidr', 'Only {{allow}}', { allow: endpoint.allow?.join(', ') })
    }
  }

  return (
    <AccordionMenuItem
      gutters
      subtitle={t('endpoints.publicAddress', 'Public address')}
      expanded={open}
      onClick={setOpen}
      elevation={0}
      action={allowed !== false && (
        <Button
          size="small"
          variant="text"
          color="primary"
          startIcon={<Icon name={adding ? 'times' : 'plus'} size="sm" />}
          aria-label={adding ? t('endpoints.cancel', 'Cancel') : t('endpoints.addPublicAddress', 'Add public address')}
          sx={{
            flexShrink: 0,
            minWidth: { xs: 0, sm: 64 },
            '& .label': { display: { xs: 'none', sm: 'inline' } },
            '& .MuiButton-startIcon': { marginRight: { xs: 0, sm: 1 } },
          }}
          onClick={event => {
            event.stopPropagation()
            setOpen(true)
            setAdding(!adding)
          }}
        >
          <span className="label">
            {adding ? t('endpoints.cancel', 'Cancel') : t('endpoints.addPublicAddress', 'Add public address')}
          </span>
        </Button>
      )}
    >
      {allowed !== undefined && manage && (
        <ListItem component="div">
          <ListItemText primary={t('endpoints.publicProxy', 'Public proxy')}
            secondary={t('endpoints.proxyHint', 'Allow public addresses for this service. Direct access is separate.')} />
          <Switch checked={allowed} disabled={busy} onChange={(_, on) => toggleProxy(on)}
            inputProps={{ 'aria-label': t('endpoints.publicProxy', 'Public proxy') }} />
        </ListItem>
      )}
      {proxyError && <Typography color="error" paddingX={2}>{proxyError}</Typography>}
      {endpoints === 'ERROR' && (
        <Typography variant="body2" color="error" paddingX={2}>
          {t('endpoints.readError', "Couldn't load public addresses. Reload the page to try again.")}
        </Typography>
      )}
      {allowed !== false && Array.isArray(endpoints) && !endpoints.length && !adding && (
        <Typography variant="body2" color="textSecondary" paddingX={2} paddingBottom={1}>
          {t('endpoints.noneYet', 'No public address yet. Add one to share this service with a web link.')}
        </Typography>
      )}
      {allowed !== false && Array.isArray(endpoints) && endpoints.length > 0 && (
        <List dense disablePadding>
          {endpoints.map(endpoint => (
            <ListItem
              key={endpoint.id}
              // Room for both its actions: its lines wrap before them, never under them.
              sx={{ paddingRight: 14 }}
              secondaryAction={
                <Box display="flex">
                  <CopyIconButton
                    value={endpointAddress(endpoint)}
                    title={t('endpoints.copyAddress', 'Copy address')}
                  />
                  {!endpoint.webAddress && (
                    <ConfirmIconButton
                      icon="trash"
                      title={t('endpoints.remove', 'Remove')}
                      disabled={busy}
                      confirm
                      confirmProps={{
                        title: t('endpoints.removeAddress', 'Remove this public address?'),
                        children: t(
                          'endpoints.removeAddressBody',
                          '{{address}} stops working for everyone who uses it.',
                          {
                            address: endpointAddress(endpoint),
                          }
                        ),
                      }}
                      onClick={() => remove(endpoint.id)}
                    />
                  )}
                </Box>
              }
            >
              <ListItemIcon>
                <Icon name={KIND_ICON[endpoint.kind]} size="md" fixedWidth />
              </ListItemIcon>
              <ListItemText
                primary={endpointAddress(endpoint)}
                primaryTypographyProps={{ sx: { wordBreak: 'break-all' } }}
                secondaryTypographyProps={{ component: 'div' }}
                secondary={
                  <>
                    {endpoint.webAddress && `${t('endpoints.webAddress', 'Web address')} · `}
                    {accessLabel(endpoint)}
                    {!endpoint.webAddress && ' · '}
                    {endpoint.webAddress ? null : endpoint.lifetime === 'permanent' ? (
                      t('endpoints.permanent', 'permanent')
                    ) : endpoint.expires ? (
                      <>
                        {t('endpoints.endsIfUnused', 'ends if unused')} <Timestamp date={new Date(endpoint.expires)} />
                      </>
                    ) : (
                      t('endpoints.temporary', 'temporary')
                    )}
                    {` · ${t('endpoints.atLocation', 'at {{location}}', { location: endpoint.location.name })}`}
                    {endpoint.location.proxy?.local && ` · ${t('proxies.localOnlyNone', 'Local network only')}`}
                    {endpoint.createdBy && ` · ${madeBy(t, endpoint)}`}
                    <EndpointLocalAddresses endpoint={endpoint} />
                  </>
                }
              />
            </ListItem>
          ))}
        </List>
      )}
      {usage && (
        <Box paddingX={2} paddingBottom={1}>
          <TransferUsageHintText hint={usage} />
        </Box>
      )}
      {allowed !== false && adding && (
        <EndpointForm
          locations={(locations ?? []).filter(location => location.proxy)}
          manage={manage}
          onCreate={async endpoint => {
            setBusy(true)
            const result = await graphQLCreateEndpoint(service.id, endpoint)
            // Busy until the list has it: the form is not sent again for an address already made.
            await endpointsRead()
            setBusy(false)
            if (result === 'ERROR') return
            setAdding(false)
          }}
          busy={busy}
        />
      )}
      {manage && (
        <>
          <Typography variant="subtitle2" paddingX={2} paddingTop={1}>
            {t('proxyAccess.title', 'Recent visitors')}
          </Typography>
          <ProxyAccessList scope={{ serviceId: service.id }} showEndpoint />
        </>
      )}
    </AccordionMenuItem>
  )
}

type FormProps = {
  locations: Location[] // offered, with their proxy server on
  manage: boolean
  busy: boolean
  onCreate: (endpoint: NewEndpoint) => void
}

const EndpointForm: React.FC<FormProps> = ({ locations, manage, busy, onCreate }) => {
  const { t } = useTranslation()
  const [kind, setKind] = useState<EndpointKind>('https')
  const [access, setAccess] = useState<EndpointAccess>('signed-in')
  const [lifetime, setLifetime] = useState<EndpointLifetime>('temporary')
  const [locationId, setLocationId] = useState('')
  const [lockedIp, setLockedIp] = useState('')
  const [allow, setAllow] = useState('')

  // Who may use it: public only for whoever manages the service; signed-in only on https, where there is a page to
  // sign in on. Open to anyone is listed last and never chosen for the person.
  const accesses: { key: EndpointAccess; name: string }[] = [
    ...(kind === 'https'
      ? [{ key: 'signed-in' as const, name: t('endpoints.signedIn', 'People who may connect, signed in') }]
      : []),
    { key: 'latch', name: t('endpoints.firstUserChoice', 'Only the first person to use it') },
    { key: 'ip-locked', name: t('endpoints.oneIpChoice', 'One IP address') },
    { key: 'cidr', name: t('endpoints.listedIpsChoice', 'IP addresses I list') },
    ...(manage ? [{ key: 'public' as const, name: t('endpoints.public', 'Anyone with the address') }] : []),
  ]
  const chosenAccess = accesses.some(a => a.key === access) ? access : accesses[0].key
  const usable = locations.filter(location => location.proxy?.publicEndpoints || chosenAccess !== 'public')

  return (
    <Box paddingX={2} paddingBottom={2}>
      <List disablePadding>
        <SelectSetting
          icon="map-marker-alt"
          label={t('endpoints.location', 'Location')}
          value={locationId}
          values={[
            { key: '', name: t('endpoints.nearestPool', 'The nearest shared location') },
            ...usable.map(location => ({ key: location.id, name: locationChoice(t, location) })),
          ]}
          onChange={setLocationId}
        />
        <SelectSetting
          icon="plug"
          label={t('endpoints.kind', 'Kind')}
          value={kind}
          values={[
            { key: 'https', name: t('endpoints.httpsAddress', 'HTTPS (a web address)') },
            { key: 'tcp', name: t('endpoints.tcpPort', 'TCP (a port)') },
            { key: 'udp', name: t('endpoints.udpPort', 'UDP (a port)') },
          ]}
          onChange={value => setKind(value as EndpointKind)}
        />
        <SelectSetting
          icon="user-lock"
          label={t('endpoints.access', 'Who may use it')}
          value={chosenAccess}
          values={accesses}
          onChange={value => setAccess(value as EndpointAccess)}
        />
        <SelectSetting
          icon="clock"
          label={t('endpoints.lifetime', 'Lifetime')}
          value={lifetime}
          values={[
            { key: 'temporary', name: t('endpoints.temporaryIdle', 'Temporary (ends after 15 idle minutes)') },
            { key: 'permanent', name: t('endpoints.permanentKept', 'Permanent (kept until you remove it)') },
          ]}
          helpMessage={t('endpoints.lifetimeFixed', "A temporary address can't be made permanent later.")}
          onChange={value => setLifetime(value as EndpointLifetime)}
        />
      </List>
      {chosenAccess === 'ip-locked' && (
        <TextField
          fullWidth
          size="small"
          label={t('endpoints.allowedIp', 'The IP address allowed')}
          value={lockedIp}
          onChange={event => setLockedIp(event.target.value.trim())}
          sx={{ marginTop: 1 }}
        />
      )}
      {chosenAccess === 'cidr' && (
        <TextField
          fullWidth
          size="small"
          label={t('endpoints.allowedIps', 'IP addresses allowed, like 203.0.113.0/24, separated by commas')}
          value={allow}
          onChange={event => setAllow(event.target.value)}
          sx={{ marginTop: 1 }}
        />
      )}
      <Button
        variant="contained"
        size="small"
        sx={{ marginTop: 2 }}
        disabled={busy || (chosenAccess === 'ip-locked' && !lockedIp) || (chosenAccess === 'cidr' && !allow.trim())}
        onClick={() =>
          onCreate({
            kind,
            access: chosenAccess,
            lifetime,
            location: locationId || undefined,
            lockedIp: chosenAccess === 'ip-locked' ? lockedIp : undefined,
            allow:
              chosenAccess === 'cidr'
                ? allow
                    .split(',')
                    .map(s => s.trim())
                    .filter(Boolean)
                : undefined,
          })
        }
      >
        {t('endpoints.createPublicAddress', 'Create public address')}
      </Button>
    </Box>
  )
}
