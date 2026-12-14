import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSelector } from 'react-redux'
import { useAccountLocked } from '../hooks/useAccountLocked'
import { useLastRead } from '../hooks/useLastRead'
import { useHistory, useLocation } from 'react-router-dom'
import {
  Button,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  MenuItem,
  Radio,
  TextField,
  Typography,
} from '@mui/material'
import { selectActiveAccountId } from '../selectors/accounts'
import { EndpointAccess, EndpointKind, EndpointLifetime, graphQLCreateEndpoint } from '../services/graphQLProxy'
import { Location, graphQLOfferedLocations } from '../services/graphQLLocations'
import { locationChoice } from '../helpers/publicAddressWords'
import { ServiceChoice, graphQLServiceChoices } from '../services/graphQLPublicAddresses'
import { graphQLGetErrors } from '../services/graphQL'
import { LoadingMessage } from '../components/LoadingMessage'
import { Container } from '../components/Container'
import { FormField, choiceListSx } from '../components/FormField'
import { Gutters } from '../components/Gutters'
import { Notice } from '../components/Notice'
import { Title } from '../components/Title'

/* A new public address: first the service, then the location (one offered with its proxy server on, or the nearest
   pool location where none is chosen), kind, who may use it (signed in by default) and how
   long it lasts, then Create public address. A service may be chosen ahead with ?service=<id>.
   The form is one account's: its services, and the one chosen, are never another's to create an address for, so it
   starts over when another account is chosen (as pages/ProxyBasePage.tsx). */
export const PublicAddressAddPage: React.FC = () => {
  const accountId = useSelector(selectActiveAccountId)
  // What is being created outlasts the form that asked: nothing more is created, under any account, until it ends.
  const [busy, setBusy] = useState(false)
  return <AccountAddressAdd key={accountId} accountId={accountId} busy={busy} setBusy={setBusy} />
}

type FormProps = { accountId: string; busy: boolean; setBusy: (busy: boolean) => void }

const AccountAddressAdd: React.FC<FormProps> = ({ accountId, busy, setBusy }) => {
  // Whether this is still the form shown: one left for another account's goes nowhere when its create ends.
  const here = useRef(true)
  useEffect(
    () => () => {
      here.current = false
    },
    []
  )
  const { t } = useTranslation()
  const history = useHistory()
  const location = useLocation()
  const [services, setServices] = useState<ServiceChoice[] | 'ERROR'>()
  const [locations, setLocations] = useState<Location[]>([])
  const [search, setSearch] = useState('')
  const [serviceId, setServiceId] = useState(new URLSearchParams(location.search).get('service') ?? '')
  const [locationId, setLocationId] = useState('')
  const [kind, setKind] = useState<EndpointKind>('https')
  const [access, setAccess] = useState<EndpointAccess>('signed-in')
  const [lifetime, setLifetime] = useState<EndpointLifetime>('permanent')
  const [lockedIp, setLockedIp] = useState('')
  const [allow, setAllow] = useState('')
  const [refusal, setRefusal] = useState<string>()

  // Read again once the account is let in; an answer from a read made before — another account's, or one refused
  // while this one was locked — lands nowhere (hooks/useLastRead).
  const locked = useAccountLocked(accountId)
  const latestServices = useLastRead(accountId)
  const latestLocations = useLastRead(accountId)
  useEffect(() => {
    latestServices(() => graphQLServiceChoices(accountId), setServices)
    latestLocations(
      () => graphQLOfferedLocations(),
      list => Array.isArray(list) && setLocations(list.filter(each => each.proxy))
    )
  }, [latestServices, latestLocations, accountId, locked])

  const list = Array.isArray(services) ? services : []
  const service = list.find(each => each.id === serviceId)
  const query = search.trim().toLowerCase()
  const shown = query ? list.filter(each => `${each.name} ${each.device.name}`.toLowerCase().includes(query)) : list
  const accesses = accessChoices(t, kind, !!service?.manage)
  const chosenAccess = accesses.some(each => each.key === access) ? access : accesses[0].key
  const usable = locations.filter(each => each.proxy?.publicEndpoints || chosenAccess !== 'public')

  const create = async () => {
    if (!service) return
    setBusy(true)
    setRefusal(undefined)
    const result = await graphQLCreateEndpoint(service.id, {
      kind,
      access: chosenAccess,
      lifetime,
      location: locationId || undefined,
      lockedIp: chosenAccess === 'ip-locked' ? lockedIp : undefined,
      allow:
        chosenAccess === 'cidr'
          ? allow
              .split(',')
              .map(each => each.trim())
              .filter(Boolean)
          : undefined,
    })
    setBusy(false)
    const errors = result === 'ERROR' ? true : graphQLGetErrors(result)
    if (errors) return setRefusal(t('publicAddressAdd.failed', 'Couldn’t create the public address. Try again.'))
    if (here.current) history.push('/public-addresses')
  }

  return (
    <Container
      gutterBottom
      bodyProps={{ verticalOverflow: true }}
      header={
        <>
          <Typography variant="h1">
            <Title>{t('publicAddressAdd.title', 'Add public address')}</Title>
          </Typography>
          <Gutters top={null} bottom="sm">
            <Typography variant="body2" color="textSecondary">
              {t('publicAddressAdd.intro', 'Choose the service, then who may use its address.')}
            </Typography>
          </Gutters>
        </>
      }
    >
      <Typography variant="subtitle1">{t('publicAddressAdd.service', 'Service')}</Typography>
      {services === undefined ? (
        <LoadingMessage />
      ) : services === 'ERROR' ? (
        <Gutters top={null}>
          <Notice severity="error" fullWidth>
            {t('publicAddressAdd.servicesFailed', 'Couldn’t load your services. Try again.')}
          </Notice>
        </Gutters>
      ) : !list.length ? (
        <Gutters top={null}>
          <Typography variant="body2" color="textSecondary">
            {t('publicAddressAdd.noServices', 'You have no services yet. Add one to a device first.')}
          </Typography>
        </Gutters>
      ) : (
        <>
          {list.length > 6 && (
            <FormField>
              <TextField
                variant="filled"
                label={t('publicAddressAdd.search', 'Find a service or device')}
                value={search}
                onChange={event => setSearch(event.target.value)}
              />
            </FormField>
          )}
          <List dense disablePadding sx={{ ...choiceListSx, maxHeight: 280, overflowY: 'auto' }} data-services>
            {shown.map(each => (
              <ListItemButton
                key={each.id}
                dense
                selected={each.id === serviceId}
                onClick={() => setServiceId(each.id)}
                data-service={each.id}
              >
                <ListItemIcon>
                  <Radio size="small" checked={each.id === serviceId} tabIndex={-1} disableRipple />
                </ListItemIcon>
                <ListItemText primary={each.name} secondary={each.device.name} />
              </ListItemButton>
            ))}
          </List>
        </>
      )}
      {service && (
        <List data-form>
          <FormField>
            <TextField
              select
              variant="filled"
              label={t('publicAddressAdd.who', 'Who may use it')}
              value={chosenAccess}
              onChange={event => setAccess(event.target.value as EndpointAccess)}
            >
              {accesses.map(each => (
                <MenuItem key={each.key} value={each.key}>
                  {each.name}
                </MenuItem>
              ))}
            </TextField>
          </FormField>
          {chosenAccess === 'ip-locked' && (
            <FormField>
              <TextField
                variant="filled"
                label={t('publicAddressAdd.lockedIp', 'Allowed address')}
                value={lockedIp}
                onChange={event => setLockedIp(event.target.value.trim())}
              />
            </FormField>
          )}
          {chosenAccess === 'cidr' && (
            <FormField>
              <TextField
                variant="filled"
                label={t('publicAddressAdd.allow', 'Allowed addresses, like 203.0.113.0/24, comma separated')}
                value={allow}
                onChange={event => setAllow(event.target.value)}
              />
            </FormField>
          )}
          <FormField>
            <TextField
              select
              variant="filled"
              label={t('publicAddressAdd.kind', 'Kind')}
              value={kind}
              onChange={event => setKind(event.target.value as EndpointKind)}
            >
              <MenuItem value="https">{t('publicAddressAdd.https', 'Web (HTTPS), opens in a browser')}</MenuItem>
              <MenuItem value="tcp">{t('publicAddressAdd.tcp', 'TCP, a port for apps')}</MenuItem>
              <MenuItem value="udp">{t('publicAddressAdd.udp', 'UDP, a port for apps')}</MenuItem>
            </TextField>
          </FormField>
          <FormField help={t('publicAddressAdd.lifetimeHint', 'You can’t change this later.')}>
            <TextField
              select
              variant="filled"
              label={t('publicAddressAdd.lifetime', 'How long it lasts')}
              value={lifetime}
              onChange={event => setLifetime(event.target.value as EndpointLifetime)}
            >
              <MenuItem value="permanent">{t('publicAddressAdd.permanent', 'Until you remove it')}</MenuItem>
              <MenuItem value="temporary">{t('publicAddressAdd.temporary', 'Until unused for 15 minutes')}</MenuItem>
            </TextField>
          </FormField>
          <FormField>
            <TextField
              select
              variant="filled"
              label={t('publicAddressAdd.location', 'Location')}
              value={locationId}
              SelectProps={{ displayEmpty: true }}
              InputLabelProps={{ shrink: true }}
              onChange={event => setLocationId(event.target.value)}
              inputProps={{ 'data-location': true }}
            >
              <MenuItem value="">{t('publicAddressAdd.nearestPool', 'The nearest shared location')}</MenuItem>
              {usable.map(each => (
                <MenuItem key={each.id} value={each.id}>
                  {locationChoice(t, each)}
                </MenuItem>
              ))}
            </TextField>
          </FormField>
        </List>
      )}
      {refusal && (
        <Gutters>
          <Notice severity="error" fullWidth>
            {refusal}
          </Notice>
        </Gutters>
      )}
      <Gutters top="lg">
        <Button
          variant="contained"
          disabled={
            busy ||
            !service ||
            (chosenAccess === 'ip-locked' && !lockedIp) ||
            (chosenAccess === 'cidr' && !allow.trim())
          }
          onClick={create}
          data-create
        >
          {t('publicAddressAdd.create', 'Create public address')}
        </Button>
        <Button disabled={busy} onClick={() => history.push('/public-addresses')}>
          {t('publicAddressAdd.cancel', 'Cancel')}
        </Button>
      </Gutters>
    </Container>
  )
}

// Who may use a new address: signed in only on HTTPS, where there is a page to sign in on; anyone only for whoever
// manages the service.
export function accessChoices(
  t: (key: string, text: string) => string,
  kind: EndpointKind,
  manage: boolean
): { key: EndpointAccess; name: string }[] {
  return [
    ...(kind === 'https'
      ? [{ key: 'signed-in' as const, name: t('publicAddress.signedIn', 'People who may connect, signed in') }]
      : []),
    { key: 'latch', name: t('publicAddressAdd.latch', 'Its first user only') },
    { key: 'ip-locked', name: t('publicAddressAdd.ipLocked', 'One address') },
    { key: 'cidr', name: t('publicAddressAdd.cidr', 'Addresses I list') },
    ...(manage ? [{ key: 'public' as const, name: t('publicAddress.anyone', 'Anyone with the address') }] : []),
  ]
}
