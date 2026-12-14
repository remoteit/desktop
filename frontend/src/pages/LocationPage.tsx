import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useHistory, useParams } from 'react-router-dom'
import { Button, List, ListItem, ListItemIcon, ListItemText, ListSubheader, Typography } from '@mui/material'
import { UNSUPPORTED } from '../services/graphQLDaemon'
import {
  Location,
  LocationSettingsInput,
  graphQLAddLocationTag,
  graphQLDeleteLocation,
  graphQLLeaveLocationShare,
  graphQLLocation,
  graphQLRemoveLocationTag,
  graphQLRenameLocation,
  graphQLSetLocationExit,
  graphQLSetLocationPlace,
  graphQLSetLocationProxy,
  graphQLSetLocationSettings,
  graphQLSetNetworkLocation,
  asksConfirm,
  isRefused,
} from '../services/graphQLLocations'
import { ProxyOwnName as ProxyOwnNameRead, endpointAddress } from '../services/graphQLProxy'
import { expiresLine, kindLabel, madeBy, whoMayUse } from '../helpers/publicAddressWords'
import { nameTooLong, nameTooLongWords, placeOf, rolesLine } from '../helpers/locationWords'
import { useLetIn } from '../hooks/useAccountLocked'
import { useLastRead } from '../hooks/useLastRead'
import { LocationTitle } from './LocationsPage'
import { CarrierRow } from '../components/CarrierRow'
import { RunDevicePicker } from '../components/RunDevicePicker'
import { ProxyKindChoice } from '../components/ProxyKindChoice'
import { ProxyOwnName } from '../components/ProxyOwnName'
import { ProxyAccessList } from '../components/ProxyAccessList'
import { EndpointLocalAddresses } from '../components/EndpointLocalAddresses'
import { LocationShareDialog } from '../components/LocationShareDialog'
import { LocationTagEditor } from '../components/LocationTagEditor'
import { LocationMoveDialog, MoveWhat } from '../components/LocationMoveDialog'
import { InlineTextFieldSetting } from '../components/InlineTextFieldSetting'
import { ListItemLocation } from '../components/ListItemLocation'
import { ListItemSetting } from '../components/ListItemSetting'
import { LoadingMessage } from '../components/LoadingMessage'
import { SelectSetting } from '../components/SelectSetting'
import { IconButton } from '../buttons/IconButton'
import { Container } from '../components/Container'
import { Gutters } from '../components/Gutters'
import { Confirm } from '../components/Confirm'
import { Notice } from '../components/Notice'
import { Title } from '../components/Title'
import { Icon } from '../components/Icon'

// Room beside a line for its button, so a long line wraps before it, never under it.
const BUTTON_ROOM = '100px'

// A change graphql refused unless confirmed: its words, said with what confirming does, then made again confirmed.
type Asking = { title: string; action: string; reason: string; retry: () => Promise<unknown>; after?: () => void }

type Notified = { severity: 'error' | 'info' | 'warning'; text: string }

/* One location. For whoever manages it: its roles, each turned on and off — a proxy server (Internet or Local network,
   chosen as it is turned on) taking public addresses anyone can open or not, and an exit —; its devices, each with its
   state and actions, and adding one; who can use it (shares, networks, tags), unless it is offered by plan; its name,
   place and settings; its proxy server's own name, public addresses and recent visitors; moving its users or public
   addresses to another of the account's locations; and deleting it. A change graphql refuses unless confirmed is asked
   again with graphql's words and made confirmed; every other refusal is said in its words. For someone it is shared
   with: their share, and leaving it. One of Remote.It's offered to you: what it is, and how to use it. */
export const LocationPage: React.FC = () => {
  const { locationID } = useParams<{ locationID: string }>()
  // All the page holds is one location's — its dialogs, its picker, its answers —: another location starts afresh, so
  // a dialog opened on one never acts on the next.
  return <OneLocation key={locationID} locationID={locationID} />
}

const OneLocation: React.FC<{ locationID: string }> = ({ locationID }) => {
  const { t } = useTranslation()
  const history = useHistory()
  const [location, setLocation] = useState<Location | null | 'ERROR' | typeof UNSUPPORTED>()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notified>()
  const [asking, setAsking] = useState<Asking>()
  const [adding, setAdding] = useState(false)
  const [proxyOn, setProxyOn] = useState<{ local: boolean }>()
  const [sharing, setSharing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [leaving, setLeaving] = useState(false)
  // Opening its members' local networks to its users, asked first: by turning LAN on, or the exit on with LAN on.
  const [openingLan, setOpeningLan] = useState<() => unknown>()
  const [moving, setMoving] = useState<MoveWhat>()
  const letIn = useLetIn()
  // Only the last read asked for is shown (hooks/useLastRead).
  const latest = useLastRead(locationID)

  const load = useCallback(() => latest(() => graphQLLocation(locationID), setLocation), [latest, locationID])
  // The location read again after a change (the list beside it reads again by itself: services/locationChanges).
  const refresh = () => load()

  useEffect(() => {
    load()
  }, [load, letIn])

  if (location === undefined) return <LoadingMessage />
  if (location === UNSUPPORTED || location === 'ERROR' || location === null)
    return (
      <Gutters>
        <Notice severity={location === 'ERROR' ? 'error' : 'info'} fullWidth>
          {location === 'ERROR'
            ? t('locationPage.failed', 'Couldn’t load this location. Try again.')
            : location === UNSUPPORTED
            ? t('locations.unsupported', 'Locations aren’t available on this server.')
            : t('locationPage.none', 'This location doesn’t exist, or you can’t see it.')}
        </Notice>
      </Gutters>
    )

  const { manage, proxy, exit, settings } = location
  const devices = location.devices ?? []
  const byPlan = settings.offeredTo === 'PLAN'
  const share = !manage ? location.access[0] : undefined
  const failed = t('locationPage.notChanged', 'Couldn’t save the change. Try again.')

  const said = (result: unknown, failedText = failed) => {
    const refused = isRefused(result)
    setNotice(refused ? { severity: 'error', text: result.reason || failedText } : undefined)
    return !refused
  }

  // A change made, then the location read again; refused, graphql's words.
  const change = async (run: () => Promise<unknown>, failedText = failed) => {
    setBusy(true)
    const done = said(await run(), failedText)
    await refresh()
    setBusy(false)
    return done
  }

  // A change graphql may refuse unless confirmed: asked first as it is, and refused with words, asked again (Asking).
  const confirmable = async (
    run: (confirm: boolean) => Promise<unknown>,
    ask: Pick<Asking, 'title' | 'action'>,
    after?: () => void
  ) => {
    setBusy(true)
    const result = await run(false)
    if (isRefused(result) && asksConfirm(result.reason)) {
      setBusy(false)
      return setAsking({ ...ask, reason: result.reason, retry: () => run(true), after })
    }
    if (said(result) && after) return after()
    await refresh()
    setBusy(false)
  }

  const confirmAsked = async () => {
    if (!asking) return
    setAsking(undefined)
    setBusy(true)
    const done = said(await asking.retry())
    if (done && asking.after) return asking.after()
    await refresh()
    setBusy(false)
  }

  // Gone from here: the list opens, read again, and the location is not.
  const gone = () => {
    setBusy(false)
    history.push('/locations')
  }

  const setProxy = (on: boolean) =>
    on
      ? setProxyOn({ local: false })
      : confirmable(confirm => graphQLSetLocationProxy(location.id, false, { confirm }), {
          title: t('locationPage.proxyOffTitle', 'Turn off the proxy server of {{location}}?', {
            location: location.name,
          }),
          action: t('locationPage.turnOff', 'Turn off'),
        })

  // The proxy role's setting, set among the location's settings: it never turns the role on.
  const setPublic = (on: boolean) =>
    on
      ? change(() => graphQLSetLocationSettings(location.id, { publicEndpoints: true }))
      : confirmable(confirm => graphQLSetLocationSettings(location.id, { publicEndpoints: false }, confirm), {
          title: t('locationPage.publicOffTitle', 'Stop allowing public addresses anyone can open?'),
          action: t('locationPage.publicOff', 'Remove them'),
        })

  const exitOn = () => change(() => graphQLSetLocationExit(location.id, true))
  const setExit = (on: boolean) =>
    on
      ? location.settings.lan
        ? setOpeningLan(() => exitOn)
        : exitOn()
      : confirmable(confirm => graphQLSetLocationExit(location.id, false, confirm), {
          title: t('locationPage.exitOffTitle', 'Turn off the exit of {{location}}?', { location: location.name }),
          action: t('locationPage.turnOff', 'Turn off'),
        })

  const setSettings = (set: LocationSettingsInput) => change(() => graphQLSetLocationSettings(location.id, set))

  const remove = () => {
    setDeleting(false)
    confirmable(
      confirm => graphQLDeleteLocation(location.id, confirm),
      {
        title: t('locationPage.deleteAnyway', 'Delete {{location}} anyway?', { location: location.name }),
        action: t('locationPage.deleteButton', 'Delete'),
      },
      gone
    )
  }

  const leave = async () => {
    setLeaving(false)
    setBusy(true)
    if (said(await graphQLLeaveLocationShare(location.id), t('locationPage.notLeft', 'Couldn’t leave it. Try again.')))
      return gone()
    setBusy(false)
  }

  // A name saved as it was is no change, and is not sent.
  const rename = (name: string) =>
    name === location.name ? undefined : change(() => graphQLRenameLocation(location.id, name))
  const place = (provider: string) =>
    provider === placeOf(location)
      ? undefined
      : change(() =>
          graphQLSetLocationPlace(location.id, {
            provider,
            latitude: location.place?.latitude ?? null,
            longitude: location.place?.longitude ?? null,
          })
        )
  // Its coordinates, "latitude, longitude": what the pool's nearest-first picks weigh (graphql never reads the provider
  // line). Empty clears them.
  const coordinates = (text: string) => {
    const read = coordinatesOf(text)
    if (read === undefined || coordinatesLine(location.place) === text) return
    return change(() => graphQLSetLocationPlace(location.id, { provider: placeOf(location), ...read }))
  }

  const underOwnName = proxy?.ownName?.state === 'active' || proxy?.ownName?.state === 'broken'

  return (
    <Container
      gutterBottom
      bodyProps={{ verticalOverflow: true }}
      header={
        <>
          <Typography variant="h1">
            <Title>
              <LocationTitle location={location} />
            </Title>
          </Typography>
          <Gutters top={null} bottom="sm">
            <Typography variant="body2" color="textSecondary" data-summary>
              {[
                location.label,
                rolesLine(t, location),
                share?.sharedBy?.email || (share && location.owner.email)
                  ? t('locationPage.sharedBy', 'Shared with you by {{email}}', {
                      email: share?.sharedBy?.email || location.owner.email,
                    })
                  : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </Typography>
          </Gutters>
        </>
      }
    >
      <Gutters size={null}>
        {notice && (
          <Gutters>
            <Notice severity={notice.severity} fullWidth onClose={() => setNotice(undefined)}>
              {notice.text}
            </Notice>
          </Gutters>
        )}
        {manage && exit?.dormant && !!devices.length && (
          <Gutters>
            <Notice severity="warning" fullWidth data-dormant>
              {t(
                'locationPage.dormant',
                'No device is carrying this exit right now. Devices routing through it go direct.'
              )}
            </Notice>
          </Gutters>
        )}

        <List data-roles>
          <ListSubheader>{t('locationPage.roles', 'Roles')}</ListSubheader>
          {(manage || proxy) && (
            <ListItemSetting
              icon="server"
              label={t('locationPage.proxy', 'Proxy server')}
              subLabel={
                proxy ? proxyLine(t, proxy) : t('locationPage.proxyHint', 'Serves public addresses for your services.')
              }
              toggle={manage ? !!proxy : undefined}
              disabled={busy}
              onClick={manage ? () => setProxy(!proxy) : undefined}
              data-role="proxy"
            />
          )}
          {manage && proxy && (
            <ListItemSetting
              icon="users"
              label={t('locationPage.publicEndpoints', 'Allow public addresses anyone can open')}
              subLabel={t(
                'locationPage.publicEndpointsHint',
                'When off, people must sign in or use an allowed address.'
              )}
              toggle={proxy.publicEndpoints}
              disabled={busy}
              onClick={() => setPublic(!proxy.publicEndpoints)}
              data-role="public"
            />
          )}
          {manage && proxy?.certificate && !underOwnName && (
            <ListItemSetting
              icon="certificate"
              iconColor={proxy.certificate === 'pending' ? 'warning' : 'success'}
              label={
                proxy.certificate === 'ready'
                  ? t('locationPage.certificateReady', 'Ready')
                  : t('locationPage.certificatePending', 'Not issued yet. HTTPS addresses work once it is.')
              }
              subLabel={t('locationPage.certificate', 'HTTPS certificate')}
            />
          )}
          {(manage || exit) && (
            <ListItemSetting
              icon="door-open"
              label={t('locationPage.exit', 'Exit')}
              subLabel={
                exit
                  ? exitLine(t, exit, manage)
                  : t('locationPage.exitHint', 'Devices routed through it send their internet traffic out from here.')
              }
              toggle={manage ? !!exit : undefined}
              disabled={busy}
              onClick={manage ? () => setExit(!exit) : undefined}
              data-role="exit"
            />
          )}
          {!manage && location.remoteit && (
            <ListItemSetting
              icon="shield-check"
              label={t('locationPage.remoteitRuns', 'Remote.It runs and looks after this location')}
              subLabel={placeOf(location) || undefined}
            />
          )}
          {!manage && exit?.offered && (
            <ListItemSetting
              icon="arrow-right-from-bracket"
              label={t('locationPage.howToUse', 'To use it, choose it under Route through on a device')}
            />
          )}
        </List>

        {manage && (
          <List data-devices>
            <ListSubheader>
              {t('locationPage.devices', 'Devices')}
              <Button
                size="small"
                startIcon={<Icon name={adding ? 'times' : 'plus'} size="sm" />}
                disabled={busy}
                onClick={() => setAdding(!adding)}
                data-add
              >
                {adding ? t('locationPage.cancelAdd', 'Cancel') : t('locationPage.addDevice', 'Add device')}
              </Button>
            </ListSubheader>
            {adding && (
              <RunDevicePicker
                location={location}
                // Open until Done: the devices refused in a batch stay said there.
                onAdded={() => refresh()}
                onClose={() => setAdding(false)}
              />
            )}
            {devices.map(member => (
              <CarrierRow key={member.device.id} member={member} location={location} onChanged={() => refresh()} />
            ))}
            {!devices.length && !adding && (
              <ListItem>
                <ListItemText
                  secondary={t('locationPage.devicesNone', 'No device yet. Add one to put this location to work.')}
                />
              </ListItem>
            )}
          </List>
        )}

        {manage && !byPlan && (
          <List data-who>
            <ListSubheader>{t('locationPage.who', 'Who can use it')}</ListSubheader>
            <ListItemSetting
              icon="user-group"
              label={
                location.access.length
                  ? t('locationPage.sharedWith', 'Shared with {{emails}}', {
                      emails: location.access.map(each => each.user.email || each.user.id).join(', '),
                    })
                  : t('locationPage.sharedWithNone', 'Only your account')
              }
              subLabel={t('locationPage.sharingHint', 'People you share it with can route their devices through it.')}
              button={t('locationPage.share', 'Share')}
              secondaryContentWidth={BUTTON_ROOM}
              buttonDisabled={busy}
              onButtonClick={() => setSharing(true)}
              data-shares
            />
            {location.networks?.map(network => (
              <ListItemLocation
                key={network.id}
                to={`/networks/${network.id}`}
                icon="chart-network"
                title={network.name}
                subtitle={t('locationPage.networkHint', 'Devices on this network can use it')}
              >
                <IconButton
                  icon="times"
                  title={t('locationPage.networkRemove', 'Remove from {{network}}', { network: network.name })}
                  size="sm"
                  disabled={busy}
                  onClick={event => {
                    event.stopPropagation()
                    change(() => graphQLSetNetworkLocation(network.id, location.id, false))
                  }}
                />
              </ListItemLocation>
            ))}
            {location.networks && !location.networks.length && (
              <ListItemSetting
                icon="chart-network"
                label={t('locationPage.networksNone', 'Not on any network')}
                subLabel={t(
                  'locationPage.networksHint',
                  'Add it from a network’s page to let that network’s devices use it.'
                )}
              />
            )}
            <ListItem data-tags sx={{ paddingRight: 2 }}>
              <ListItemIcon>
                <Icon name="tags" size="md" fixedWidth />
              </ListItemIcon>
              <ListItemText
                primary={t('locationPage.tags', 'Tags')}
                secondary={t('locationPage.tagsHint', 'Roles limited to these tags can use it.')}
              />
              <LocationTagEditor
                location={location}
                disabled={busy}
                onAdd={tag => change(() => graphQLAddLocationTag(location.id, [tag.name]))}
                onRemove={tag => change(() => graphQLRemoveLocationTag(location.id, [tag.name]))}
              />
            </ListItem>
          </List>
        )}

        {manage && (
          <List data-settings>
            <ListSubheader>{t('locationPage.settings', 'Settings')}</ListSubheader>
            <InlineTextFieldSetting
              icon="tag"
              label={t('locationPage.name', 'Name')}
              value={location.name}
              disabled={busy}
              validate={value => (nameTooLong(value.trim()) ? nameTooLongWords(t) : undefined)}
              onSave={name => rename(String(name).trim())}
            />
            <InlineTextFieldSetting
              icon="location-dot"
              label={t('locationPage.place', 'Place')}
              value={placeOf(location)}
              placeholder={t('locationPage.placePlaceholder', 'City, or provider and region')}
              disabled={busy}
              onSave={provider => place(String(provider).trim())}
            />
            <InlineTextFieldSetting
              icon="globe"
              label={t('locationPage.coordinates', 'Coordinates')}
              value={coordinatesLine(location.place)}
              placeholder={t('locationPage.coordinatesPlaceholder', 'Latitude, longitude')}
              disabled={busy}
              validate={value =>
                coordinatesOf(value) === undefined
                  ? t('locationPage.coordinatesWrong', 'Enter a latitude and a longitude, such as 45.52, -122.68.')
                  : undefined
              }
              onSave={value => coordinates(String(value).trim())}
            />
            <SettingsSelects
              location={location}
              busy={busy}
              onChange={set => (set.lan ? setOpeningLan(() => () => setSettings(set)) : setSettings(set))}
            />
          </List>
        )}

        {manage && proxy && (
          <ProxyOwnName
            // A location's page reads its own name whole (graphQLLocation), records and all.
            location={{ ...location, proxy: { ownName: proxy.ownName as ProxyOwnNameRead | null } }}
            busy={busy}
            onBusy={setBusy}
            onChanged={refresh}
          />
        )}

        {proxy && (
          <List data-endpoints>
            <ListSubheader>{t('locationPage.addresses', 'Public addresses')}</ListSubheader>
            {(proxy.endpoints ?? []).map(endpoint => (
              <ListItem key={endpoint.id} data-endpoint={endpoint.id}>
                <ListItemText
                  primary={endpointAddress(endpoint)}
                  secondaryTypographyProps={{ component: 'div' }}
                  secondary={
                    <>
                      {[
                        kindLabel(t, endpoint.kind),
                        whoMayUse(t, endpoint),
                        expiresLine(t, endpoint),
                        madeBy(t, endpoint),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                      <EndpointLocalAddresses endpoint={endpoint} />
                    </>
                  }
                />
              </ListItem>
            ))}
            <ListItemLocation
              to="/public-addresses/new"
              icon="plus"
              title={t('publicAddresses.add', 'Add public address')}
              subtitle={
                proxy.endpoints?.length ? undefined : t('locationPage.addressesNone', 'No public addresses yet.')
              }
              dense
              data-add-address
            />
          </List>
        )}

        {manage && proxy && (
          <List data-visitors>
            <ListSubheader>{t('proxyAccess.title', 'Recent visitors')}</ListSubheader>
            <ProxyAccessList
              scope={{ location: location.id }}
              showEndpoint
              devices={Object.fromEntries(
                devices.map(member => [member.device.id, member.device.name || member.device.id])
              )}
            />
          </List>
        )}

        {manage && (
          <List data-manage>
            {(!exit || !!exit.users) && (
              <ListItemSetting
                icon="arrow-right-arrow-left"
                label={t('locationPage.moveUsers', 'Move the devices routing through it to another location')}
                subLabel={exit ? routedLine(t, exit.users) : undefined}
                button={t('locationPage.moveButton', 'Move')}
                secondaryContentWidth={BUTTON_ROOM}
                buttonDisabled={busy}
                onButtonClick={() => setMoving('users')}
                data-move="users"
              />
            )}
            {!!proxy?.endpointCount && (
              <ListItemSetting
                icon="arrow-right-arrow-left"
                label={t('locationPage.moveEndpoints', 'Move its public addresses to another location')}
                subLabel={
                  devices.length
                    ? t('locationPage.moveEndpointsMembers', 'Remove its devices first.')
                    : t(
                        'locationPage.moveEndpointsAddresses',
                        'Their addresses can change: the move shows each before it’s made.'
                      )
                }
                button={t('locationPage.moveButton', 'Move')}
                secondaryContentWidth={BUTTON_ROOM}
                // graphql moves the public addresses only of a location with no devices.
                buttonDisabled={busy || !!devices.length}
                onButtonClick={() => setMoving('endpoints')}
                data-move="endpoints"
              />
            )}
            <ListItemSetting
              icon="trash"
              iconColor="danger"
              label={t('locationPage.delete', 'Delete location')}
              button={t('locationPage.deleteButton', 'Delete')}
              secondaryContentWidth={BUTTON_ROOM}
              buttonDisabled={busy}
              onButtonClick={() => setDeleting(true)}
              data-delete
            />
          </List>
        )}

        {share && (
          <List data-share>
            <ListItemSetting
              icon="arrow-right-from-bracket"
              label={t('locationPage.leave', 'Leave location')}
              subLabel={t('locationPage.leaveHint', 'Your devices routing through it go direct.')}
              button={t('locationPage.leaveButton', 'Leave')}
              secondaryContentWidth={BUTTON_ROOM}
              buttonDisabled={busy}
              onButtonClick={() => setLeaving(true)}
            />
          </List>
        )}
      </Gutters>

      {sharing && (
        <LocationShareDialog location={location} open onClose={() => setSharing(false)} onChanged={refresh} />
      )}
      {moving && (
        <LocationMoveDialog
          location={location}
          what={moving}
          onClose={() => setMoving(undefined)}
          onMoved={async () => {
            setMoving(undefined)
            await refresh()
          }}
        />
      )}
      <Confirm
        open={!!proxyOn}
        title={t('locationPage.proxyOnTitle', 'Turn on the proxy server of {{location}}?', { location: location.name })}
        action={t('locationPage.turnOn', 'Turn on')}
        disabled={busy}
        onConfirm={() => {
          const local = !!proxyOn?.local
          setProxyOn(undefined)
          change(() => graphQLSetLocationProxy(location.id, true, { local }))
        }}
        onDeny={() => setProxyOn(undefined)}
      >
        <ProxyKindChoice local={!!proxyOn?.local} disabled={busy} onChange={local => setProxyOn({ local })} />
      </Confirm>
      <Confirm
        open={!!asking}
        title={asking?.title}
        action={asking?.action}
        color="error"
        disabled={busy}
        onConfirm={confirmAsked}
        onDeny={() => setAsking(undefined)}
      >
        <Typography variant="body2" data-asking>
          {asking?.reason}
        </Typography>
      </Confirm>
      <Confirm
        open={!!openingLan}
        title={t('locationPage.lanTitle', 'Open the devices’ local networks?')}
        action={t('locationPage.turnOn', 'Turn on')}
        disabled={busy}
        onConfirm={() => {
          setOpeningLan(undefined)
          openingLan?.()
        }}
        onDeny={() => setOpeningLan(undefined)}
      >
        <Typography variant="body2" gutterBottom>
          {t(
            'locationPage.lanSays',
            'Everyone who can use {{location}} can then reach printers and files on its devices’ networks.',
            {
              location: location.name,
            }
          )}
        </Typography>
        <Typography variant="body2">
          {t('locationPage.lanMachines', 'An administrator of each device can still turn this off there.')}
        </Typography>
      </Confirm>
      <Confirm
        open={deleting}
        title={t('locationPage.deleteTitle', 'Delete {{location}}?', { location: location.name })}
        action={t('locationPage.delete', 'Delete location')}
        color="error"
        disabled={busy}
        onConfirm={remove}
        onDeny={() => setDeleting(false)}
      >
        <Typography variant="body2">
          {t('locationPage.deleteSays', 'Its shares, tags and network offers go with it. This can’t be undone.')}
        </Typography>
      </Confirm>
      <Confirm
        open={leaving}
        title={t('locationPage.leaveTitle', 'Leave {{location}}?', { location: location.name })}
        action={t('locationPage.leaveButton', 'Leave')}
        color="error"
        disabled={busy}
        onConfirm={leave}
        onDeny={() => setLeaving(false)}
      >
        <Typography variant="body2">
          {t(
            'locationPage.leaveBody',
            'You can no longer route through it. Your devices routing through it go direct.'
          )}
        </Typography>
      </Confirm>
    </Container>
  )
}

/* One SelectSetting per setting. Only what saves a round trip is weighed here: pool is offered only with offeredTo
   PLAN, and neither HEALTH_CHECKED nor pool for a local proxy server. Values only Remote.It staff may set are offered to
   every manager: graphql refuses anyone else, in its words. */
const SettingsSelects: React.FC<{
  location: Location
  busy: boolean
  onChange: (set: LocationSettingsInput) => void
}> = ({ location, busy, onChange }) => {
  const { t } = useTranslation()
  const { settings, proxy } = location
  const local = !!proxy?.local
  const onOff = [
    { key: 'on', name: t('locationPage.on', 'On') },
    { key: 'off', name: t('locationPage.off', 'Off') },
  ]
  const lanRefused = !settings.lan && !!settings.lanRefusal
  return (
    <>
      <SelectSetting
        icon="users"
        label={t('locationPage.offeredTo', 'Offered to')}
        value={settings.offeredTo}
        values={[
          { key: 'GRANTS', name: t('locationPage.offeredGrants', 'Your account and who you share it with') },
          { key: 'PLAN', name: t('locationPage.offeredPlan', 'Every account whose plan includes it') },
        ]}
        disabled={busy}
        onChange={offeredTo => onChange({ offeredTo: offeredTo as Location['settings']['offeredTo'] })}
        data-setting="offeredTo"
      />
      <SelectSetting
        icon="signs-post"
        label={t('locationPage.dns', 'Its addresses lead to')}
        value={settings.dns}
        values={[
          ...(!local || settings.dns === 'HEALTH_CHECKED'
            ? [{ key: 'HEALTH_CHECKED', name: t('locationPage.dnsChecked', 'Its healthy devices only') }]
            : []),
          { key: 'DEVICE_ADDRESSES', name: t('locationPage.dnsAddresses', 'Each device’s own address') },
        ]}
        disabled={busy}
        onChange={dns => onChange({ dns: dns as Location['settings']['dns'] })}
        data-setting="dns"
      />
      <SelectSetting
        icon="right-to-bracket"
        label={t('locationPage.activation', 'New devices start')}
        value={settings.activation}
        values={[
          { key: 'AFTER_HEALTHY', name: t('locationPage.activationHealthy', 'Once their checks pass') },
          { key: 'AT_ONCE', name: t('locationPage.activationAtOnce', 'As soon as they sign in') },
        ]}
        disabled={busy}
        onChange={activation => onChange({ activation: activation as Location['settings']['activation'] })}
        data-setting="activation"
      />
      <SelectSetting
        icon="user-check"
        label={t('locationPage.manualActivation', 'New devices wait for you')}
        value={settings.manualActivation ? 'on' : 'off'}
        values={[
          { key: 'on', name: t('locationPage.manualOn', 'Yes, you approve each one') },
          { key: 'off', name: t('locationPage.manualOff', 'No') },
        ]}
        disabled={busy}
        onChange={value => onChange({ manualActivation: value === 'on' })}
        data-setting="manualActivation"
      />
      <SelectSetting
        icon="network-wired"
        label={t('locationPage.lan', 'Reach the devices’ local networks')}
        value={settings.lan ? 'on' : 'off'}
        values={onOff.map(each => (each.key === 'on' ? { ...each, disabled: lanRefused } : each))}
        disabled={busy}
        onChange={value => onChange({ lan: value === 'on' })}
        data-setting="lan"
      />
      {lanRefused && (
        <ListItem>
          <ListItemIcon />
          <ListItemText
            secondary={t('locationPage.lanRefused', 'You can’t turn this on. {{reason}}', {
              reason: settings.lanRefusal,
            })}
            data-lan-refusal
          />
        </ListItem>
      )}
      <SelectSetting
        icon="scale-balanced"
        label={t('locationPage.policy', 'Remote.It rules, logs and charges')}
        value={settings.policy}
        values={[
          { key: 'STAGE', name: t('locationPage.policyApply', 'Apply') },
          { key: 'NONE', name: t('locationPage.policyNone', 'Don’t apply') },
        ]}
        disabled={busy}
        onChange={policy => onChange({ policy: policy as Location['settings']['policy'] })}
        data-setting="policy"
      />
      {(settings.pool || (settings.offeredTo === 'PLAN' && !local)) && (
        <SelectSetting
          icon="water"
          label={t('locationPage.pool', 'Takes public addresses that name no location')}
          value={settings.pool ? 'on' : 'off'}
          values={onOff}
          disabled={busy}
          onChange={value => onChange({ pool: value === 'on' })}
          data-setting="pool"
        />
      )}
    </>
  )
}

// Its host, and whether it is reached from the internet or its devices' local network only.
export function proxyLine(t: TFunction, proxy: NonNullable<Location['proxy']>): string {
  return [
    proxy.host,
    proxy.local
      ? proxy.localNetwork
        ? t('locationPage.localOn', 'Local network {{network}}', { network: proxy.localNetwork })
        : t('locationPage.localFirst', 'Local network: its first device sets the network')
      : t('locationPage.internet', 'Internet'),
  ].join(' · ')
}

// How many of its devices carry it, and, for whoever manages it, how many devices route through it.
export function exitLine(t: TFunction, exit: NonNullable<Location['exit']>, manage: boolean): string {
  return [
    exit.serving
      ? t('locationPage.carrying', '{{carrying}} of {{devices}} devices carrying', {
          carrying: exit.serving.carrying,
          devices: exit.serving.devices,
        })
      : exit.offered
      ? t('locationPage.ready', 'Ready')
      : t('locationPage.notReady', 'Not ready'),
    manage ? routedLine(t, exit.users) : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

export function routedLine(t: TFunction, users: number): string {
  if (!users) return t('locationPage.routedNone', 'No device routes through it')
  return t('locationPage.routed', {
    count: users,
    defaultValue_one: '{{count}} device routes through it',
    defaultValue_other: '{{count}} devices route through it',
  })
}

// A place's coordinates in a line, "45.52, -122.68"; none while it has none.
export const coordinatesLine = (place: Location['place']) =>
  place?.latitude != null && place?.longitude != null ? `${place.latitude}, ${place.longitude}` : ''

// Coordinates typed: a latitude (-90 to 90) and a longitude (-180 to 180), or none at all; undefined for anything else.
export function coordinatesOf(text: string): { latitude: number | null; longitude: number | null } | undefined {
  if (!text.trim()) return { latitude: null, longitude: null }
  const parts = text.split(',').map(part => part.trim())
  if (parts.length !== 2 || parts.some(part => !/^-?\d+(\.\d+)?$/.test(part))) return undefined
  const [latitude, longitude] = parts.map(Number)
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : undefined
}
