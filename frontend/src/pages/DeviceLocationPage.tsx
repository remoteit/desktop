import React, { useContext, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useLocation } from 'react-router-dom'
import { Box, Button, List, ListItem, ListItemIcon, ListItemText } from '@mui/material'
import { DeviceContext } from '../services/Context'
import { UNSUPPORTED } from '../services/graphQLDaemon'
import { LocationMember, graphQLDeviceLocation } from '../services/graphQLLocations'
import { DeviceSetting, settingOn } from '../services/graphQLDeviceSettings'
import { deviceMemberRead } from '../services/deviceCarries'
import { afterActionLine } from '../helpers/memberWords'
import { useReadOf } from '../hooks/useReadOf'
import { useDeviceSettings } from '../hooks/useDeviceSettings'
import { CONFIGURATION } from '../components/DeviceSettingRow'
import { DeviceHeaderMenu } from '../components/DeviceHeaderMenu'
import { ProxyAccessList } from '../components/ProxyAccessList'
import { ListItemSetting } from '../components/ListItemSetting'
import { LoadingMessage } from '../components/LoadingMessage'
import { AddToLocationDialog } from '../components/AddToLocationDialog'
import { MemberListItem } from '../components/MemberListItem'
import { DeviceSection } from '../components/DeviceSection'
import { Gutters } from '../components/Gutters'
import { Notice } from '../components/Notice'
import { Icon } from '../components/Icon'
import { DeviceExitFlows } from './DeviceExitFlowsPage'

// The device's membership, and with it whether it serves a location, for its tab (services/deviceCarries).
async function readMember(deviceId: string) {
  const tell = deviceMemberRead(deviceId)
  const read = await graphQLDeviceLocation(deviceId)
  if (read !== 'ERROR' && read !== UNSUPPORTED) tell(read)
  return read
}

type Said = { severity: 'error' | 'info' | 'warning'; text: string }

/* The device's Location tab (graphql-api docs/LOCATIONS.md §1 rules 13–16): the location it serves, linked to its page;
   the roles it serves there and why not the others; its one state, what it waits for and its checks; what its machine
   says of it; its local network where the exit is on, set on the location, its machine's administrator keeping the last
   word; and its actions, each saying first what it does and after where the device stands. A proxy server's member
   listens only once told to (its proxy setting): where it disagrees, it says why; and who has visited it. Then its
   connections through exits. A device that serves none is added to one here ("Add to a location"). The location its
   own traffic goes out through is chosen in its settings (Route through). Behind the device-sessions flag. */
export const DeviceLocationPage: React.FC = () => {
  const { t } = useTranslation()
  const { device } = useContext(DeviceContext)
  const [member, load] = useReadOf(device?.id, readMember)
  const [said, setSaid] = useState<Said[]>([])
  const [adding, setAdding] = useState(false)
  const settings = useDeviceSettings(device?.id)
  const listening = settings.setting('proxy')
  // A warning handed on by whatever opened the tab: a role asked for as the device was added, and refused.
  const handed = useLocation<{ warning?: string } | undefined>().state?.warning

  useEffect(() => setSaid(handed ? [{ severity: 'warning', text: handed }] : []), [device?.id, handed])

  if (!device) return null
  const manage = device.permissions.includes('MANAGE') && !device.shared

  // After a change: where the device stands, said, and its settings read again — a proxy server's listening follows it.
  const changed = async (lines: Said[]) => {
    setSaid(lines)
    await Promise.all([load(), settings.reload()])
  }

  const body = () => {
    if (member === undefined) return <LoadingMessage />
    if (member === UNSUPPORTED)
      return (
        <Notice severity="info" fullWidth>
          {t('deviceLocation.unsupported', 'This server doesn’t have locations.')}
        </Notice>
      )
    if (member === 'ERROR')
      return (
        <Notice severity="error" fullWidth>
          {t('deviceLocation.readFailed', 'Couldn’t load this device’s location. Try again later.')}
        </Notice>
      )
    if (!member)
      return (
        <DeviceSection list={false} id="member" title={t('deviceLocation.title', 'Location')}>
          <List disablePadding data-no-location>
            <ListItem alignItems="flex-start">
              <ListItemIcon>
                <Icon name="map-marker-alt" size="md" color="grayDark" />
              </ListItemIcon>
              <ListItemText
                primary={
                  manage
                    ? t('deviceLocation.none', 'This device serves no location')
                    : t('deviceLocation.managersOnly', 'Only people who manage this device see its location.')
                }
                secondaryTypographyProps={{ component: 'div' }}
                secondary={
                  manage && (
                    <>
                      {t(
                        'deviceLocation.noneNote',
                        'Added to a location, it can carry traffic for other devices or serve public addresses.'
                      )}
                      <Box marginTop={0.5} marginLeft={-2}>
                        <Button size="small" data-add-to-location onClick={() => setAdding(true)}>
                          {t('deviceLocation.add', 'Add to a location')}
                        </Button>
                      </Box>
                    </>
                  )
                }
              />
            </ListItem>
          </List>
        </DeviceSection>
      )

    const location = member.location
    const name = location?.name ?? ''
    const listeningLine = proxyListeningLine(t, servesProxy(member), listening)
    return (
      <>
        <DeviceSection list={false} id="member" title={t('deviceLocation.title', 'Location')}>
          <List disablePadding data-member-of={location?.id}>
            <MemberListItem
              member={member}
              place={location ?? NO_PLACE}
              title={name}
              to={location && `/locations/${location.id}`}
              locationName={name}
              manage={manage}
              lanSetOn={location && `/locations/${location.id}`}
              onChanged={after => changed([{ severity: 'info', text: afterActionLine(t, device.name, name, after) }])}
            />
            {listeningLine && <ListItemSetting icon="tower-broadcast" iconColor="warning" label={listeningLine} />}
          </List>
        </DeviceSection>
        {manage && location?.proxy && (
          <DeviceSection list={false} id="visitors" title={t('proxyAccess.title', 'Recent visitors')}>
            <ProxyAccessList scope={{ deviceId: device.id }} showEndpoint />
          </DeviceSection>
        )}
        <DeviceExitFlows device={device} />
      </>
    )
  }

  return (
    <DeviceHeaderMenu>
      <Gutters size={null}>
        {said.map(line => (
          <Gutters key={line.text}>
            <Notice
              severity={line.severity}
              fullWidth
              onClose={() => setSaid(lines => lines.filter(each => each !== line))}
            >
              {line.text}
            </Notice>
          </Gutters>
        ))}
        {body()}
      </Gutters>
      {adding && device.owner && (
        <AddToLocationDialog
          device={{ id: device.id, name: device.name, ownerId: device.owner.id }}
          onClose={() => setAdding(false)}
          onDone={(_member, location, warning) =>
            changed([
              {
                severity: 'info',
                text: t('deviceLocation.added', '{{device}} was added to {{name}}.', {
                  device: device.name,
                  name: location.name,
                }),
              },
              ...(warning ? [{ severity: 'warning' as const, text: warning }] : []),
            ])
          }
        />
      )}
    </DeviceHeaderMenu>
  )
}

// A member whose location says nothing of itself: no role, nothing set.
const NO_PLACE = { settings: { manualActivation: false, lan: false }, proxy: null, exit: null }

// Whether it should listen as a proxy server: its location's proxy server on, and nothing on its machine refusing it.
const servesProxy = (member: LocationMember) =>
  !!member.location?.proxy && !member.refusals.some(refusal => refusal.role === 'PROXY')

// Where the device's listening disagrees with its running a proxy, and why: the machine's administrator, its setting
// kept on the device, or a change made there. None where they agree.
export function proxyListeningLine(t: TFunction, proxy: boolean, listening?: DeviceSetting): string | undefined {
  if (!listening || settingOn(listening) === proxy) return undefined
  if (proxy) {
    if (listening.control === 'off')
      return t('deviceProxy.notListeningAdmin', 'Not listening: turned off on the device by its administrator')
    if (listening.control === 'local')
      return t('deviceProxy.notListeningLocal', 'Not listening: set only on the device, which keeps it off')
    if (!listening.onDevice) return t('deviceProxy.notListening', 'Not listening: its proxy setting is off')
    if (listening.onDeviceBy === CONFIGURATION)
      return t('deviceProxy.notListeningConfiguration', "Not listening: turned off in the device's configuration")
    return listening.onDeviceBy
      ? t('deviceProxy.notListeningBy', 'Not listening: turned off on the device by {{by}}', {
          by: listening.onDeviceBy,
        })
      : t('deviceProxy.notListeningOnDevice', 'Not listening: turned off on the device')
  }
  if (listening.control === 'on')
    return t(
      'deviceProxy.listeningAdmin',
      'Listening, though not a proxy: turned on on the device by its administrator'
    )
  if (listening.control === 'local')
    return t('deviceProxy.listeningLocal', 'Listening, though not a proxy: set only on the device, which keeps it on')
  if (!listening.onDevice) return t('deviceProxy.listening', 'Listening, though not a proxy: its proxy setting is on')
  if (listening.onDeviceBy === CONFIGURATION)
    return t(
      'deviceProxy.listeningConfiguration',
      "Listening, though not a proxy: turned on in the device's configuration"
    )
  return listening.onDeviceBy
    ? t('deviceProxy.listeningBy', 'Listening, though not a proxy: turned on on the device by {{by}}', {
        by: listening.onDeviceBy,
      })
    : t('deviceProxy.listeningOnDevice', 'Listening, though not a proxy: turned on on the device')
}
