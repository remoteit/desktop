import React, { useState } from 'react'
import { AppIcon } from './AppIcon'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import {
  Box,
  Button,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  ListSubheader,
  Switch,
  Typography,
} from '@mui/material'
import { useHistory } from 'react-router-dom'
import { DeviceApp, DeviceAppService } from '../services/graphQLDeviceApps'
import { useDeviceApps } from '../hooks/useDeviceApps'
import { useAppSwitch } from './AppRootConsent'
import { useOpenWebService, useWebAddress, useWebTarget } from '../hooks/useWebAddress'
import { AppTerminalAction } from './AppTerminal'
import {
  adminLine,
  adminRefuses,
  appName,
  appStatus,
  canAddApp,
  heldBackLine,
  managedLine,
  offered,
  oldInstallOf,
  openWord,
} from '../helpers/appsHelper'
import { Notice } from './Notice'
import { Icon } from './Icon'
import { LoadingMessage } from './LoadingMessage'

/* A device's apps on its Apps tab (pages/DeviceAppsPage; presence-server docs/device-apps-design.md, "The Apps pages",
   the device's Apps section): the device's own apps, a row each — its publisher, Runs as root or Restricted, the version it runs, its
   state in a word, held back where it is —, its Enabled switch, and the row opening the app on this device
   (/devices/:deviceID/apps/:appID), where its settings, channel, pin and Remove are. Every app is drawn from what the
   API says of it, none by its id: its icon from how its service opens, and Open terminal in its row for one whose
   service is ssh and that signs people in by certificate (components/AppTerminal). Add opens the catalogue for this device (/devices/:deviceID/apps/add), offered only where there is
   something it can add.

   Enabling runs code on the device, so it needs Scripting as well as Manage, and a root release no consent covers asks
   first (components/AppRootConsent); disabling needs Manage alone. An app its product holds says "Managed by its
   product" and its switch is held: graphql refuses a change to it. One its machine's administrator keeps local, or
   turned off, says so, and its switch is held where graphql refuses the change (adminRefuses). One being removed is
   listed until the device says it is gone, with no switch and no page. With none: "No apps yet.", and Add app or why
   there is none (the permission adding takes, or nothing here to add). A read that did not go through says so, with
   Try again.

   ScreenView installed the old way converts by itself once its daemon can run the app; where it will not, why; where
   nothing refuses it but it did not, the switch to the app, after the yes to root. */
export const DeviceApps: React.FC<{ device: IDevice }> = ({ device }) => {
  const { t } = useTranslation()
  const history = useHistory()
  const deviceApps = useDeviceApps(device.id, { accountId: device.accountId })
  const { apps, available, switching } = deviceApps
  const [refusal, setRefusal] = useState<string>()
  const { flip, consent } = useAppSwitch(
    deviceApps,
    reason => setRefusal(reason || t('apps.notChanged', 'The app was not changed.')),
    undefined,
    device.accountId
  )
  const canManage = !!device.permissions?.includes('MANAGE')
  const canRun = canManage && !!device.permissions?.includes('SCRIPTING')

  const tryAgain = (
    <Button size="small" color="inherit" onClick={deviceApps.retry} data-apps-retry>
      {t('deviceApps.tryAgain', 'Try again')}
    </Button>
  )
  if (deviceApps.failed)
    return (
      <Box data-apps-failed>
        <Notice severity="error" fullWidth button={tryAgain}>
          {t('deviceApps.readFailed', 'Couldn’t load this device’s apps.')}
        </Notice>
      </Box>
    )
  // Nothing said until it is known what there is: its apps, and with none, what it may add.
  if (apps === undefined || (apps && !apps.length && available === undefined)) return <LoadingMessage inline />
  // ScreenView installed the old way (build step 9; graphql's conversion): nothing shown while its daemon cannot run
  // the app yet (waiting), "Converting from the old install" on its row until the app runs, why where it will not
  // convert (refused), and where nothing refuses it but it did not convert by itself (switch), the switch to the app.
  const list = apps ?? []
  const old = oldInstallOf(list, available)
  const oldScreenView = old?.conversion === 'switch' ? ('settings' in old ? old : offered(old)) : undefined
  const notConverted = old?.conversion === 'refused' ? old.conversionDetail || '' : undefined
  const addable = canAddApp(available)
  // With none, why there is no Add app: the permission it takes, or nothing here to add.
  const noAdd = !canManage
    ? t('deviceApps.addNeedsManage', 'You need the Manage permission on this device to add an app.')
    : !canRun
    ? t(
        'deviceApps.addNeedsScriptingPermission',
        'Adding an app runs code on this device. You need the Scripting permission there.'
      )
    : !addable && !deviceApps.offersFailed
    ? t('deviceApps.noneToAdd', 'There are no apps to add to this device.')
    : undefined

  return (
    <List dense sx={{ paddingBottom: 1 }} data-device-apps>
      {addable && canRun && (
        <ListSubheader disableGutters sx={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
          <Button size="small" onClick={() => history.push(`/devices/${device.id}/apps/add`)} data-add-app>
            {t('deviceApps.add', 'Add app')}
          </Button>
        </ListSubheader>
      )}
      {deviceApps.offersFailed && canRun && (
        <Box data-offers-failed>
          <Notice severity="error" fullWidth button={tryAgain}>
            {t('deviceApps.offersFailed', 'Couldn’t load the apps you can add.')}
          </Notice>
        </Box>
      )}
      {refusal && (
        <Notice severity="error" fullWidth onClose={() => setRefusal(undefined)}>
          {refusal}
        </Notice>
      )}
      {oldScreenView && (
        <ListItem component="div" disableGutters data-screenview-switch>
          <ListItemIcon>
            <Icon name="android-screenview" size="md" platformIcon fixedWidth />
          </ListItemIcon>
          <ListItemText
            primary={t('deviceApps.screenviewOld', 'ScreenView was installed the old way.')}
            secondary={t(
              'deviceApps.screenviewOldHelp',
              'Switch to the ScreenView app. Remote.It keeps it up to date, with its settings here. It asks first, because it gets full control.'
            )}
          />
          <Button
            size="small"
            variant="contained"
            disabled={switching !== undefined || !canRun}
            onClick={() => flip(oldScreenView, true)}
            data-screenview-switch-action
          >
            {t('deviceApps.screenviewSwitch', 'Switch to the app')}
          </Button>
        </ListItem>
      )}
      {notConverted !== undefined && (
        <ListItem component="div" disableGutters data-screenview-not-converted>
          <ListItemIcon>
            <Icon name="android-screenview" size="md" platformIcon fixedWidth />
          </ListItemIcon>
          <ListItemText
            primary={t('deviceApps.screenviewOld', 'ScreenView was installed the old way.')}
            secondary={
              notConverted
                ? t('deviceApps.screenviewNotConverted', 'It keeps running as it is, not switched to the app: {{why}}', { why: notConverted })
                : t('deviceApps.screenviewNotConvertedNoWhy', 'It keeps running as it is, not switched to the app')
            }
          />
        </ListItem>
      )}
      {!list.length && !oldScreenView && notConverted === undefined && (
        <ListItemText
          primary={t('deviceApps.none', 'No apps yet.')}
          secondary={noAdd}
          sx={{ paddingY: 1 }}
          data-no-apps
        />
      )}
      {list.map(app => {
        const removing = app.state === 'removing'
        const enabled = switching === app.id ? !app.enabled : app.enabled
        const row = (
          <>
            <ListItemIcon>
              <AppIcon icon={app.icon} protocol={app.protocol} size="md" />
            </ListItemIcon>
            <ListItemText
              primary={appName(t, app)}
              secondaryTypographyProps={{ component: 'div' }}
              secondary={
                <>
                  <Typography variant="caption" component="div" color="textSecondary" data-app-about>
                    {about(t, app, switching === app.id)}
                  </Typography>
                  {app.locked && !removing && (
                    <Typography variant="caption" component="div" color="textSecondary" data-app-locked>
                      {managedLine(t, app.locked)}
                    </Typography>
                  )}
                  {!removing && adminLine(t, app) && (
                    <Typography variant="caption" component="div" color="textSecondary" data-app-admin={app.adminControl}>
                      {adminLine(t, app)}
                    </Typography>
                  )}
                  {app.enabled && app.heldBack && app.heldBack.reason !== 'pending' && (
                    <Typography
                      variant="caption"
                      component="div"
                      color={app.heldBack.reason === 'consent' ? 'warning.main' : 'textSecondary'}
                      data-app-held-back={app.heldBack.reason}
                    >
                      {heldBackLine(t, app.heldBack, app.pinned)}
                    </Typography>
                  )}
                </>
              }
            />
          </>
        )
        // The switch and Open terminal act alone: a click on them is not the row's.
        const actions = removing ? null : (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }} onClick={event => event.stopPropagation()}>
            {app.services.map(service => (
              <AppTerminalAction key={service.key ?? ''} device={device} app={app} service={service} />
            ))}
            <Switch
              checked={enabled}
              disabled={
                switching !== undefined ||
                !!app.locked ||
                adminRefuses(app, app.enabled ? 'disable' : 'enable') ||
                (app.enabled ? !canManage : !canRun)
              }
              onChange={e => flip(app, e.target.checked)}
              inputProps={{ 'aria-label': t('apps.onSwitch', 'Turn {{app}} on or off', { app: appName(t, app) }) }}
              data-app-switch={app.id}
            />
            <Icon name="angle-right" size="md" />
          </Box>
        )
        return (
          <ListItem key={app.id} component="div" disableGutters disablePadding data-app={app.id} data-app-state={app.state}>
            {removing ? (
              <Box sx={{ display: 'flex', alignItems: 'center', paddingY: 0.5, width: '100%' }}>{row}</Box>
            ) : (
              <ListItemButton
                onClick={() => history.push(`/devices/${device.id}/apps/${app.id}`)}
                sx={{ paddingLeft: 0, paddingRight: 0 }}
                data-app-open-page={app.id}
              >
                {row}
                {actions}
              </ListItemButton>
            )}
          </ListItem>
        )
      })}
      {consent}
    </List>
  )
}

/* Open, for one of an app's services while the app runs and the service is served (serviceId): its connection,
   started and launched as its application type launches (graphql makes the type from the manifest's protocol: http and
   https open in the browser, vnc and rdp in a viewer, udp nothing: a port for the person's own UDP client), as any
   service's Connect page does — a multi-port service's on its first port, its launch port; said by its protocol (Open
   page, Open screen, Connect). A web one opens at its web address instead where the new proxies are enabled (services/
   webAddress), on this click, with no connection. One that opens as a terminal (helpers/sshHelper opensTerminal) has Open terminal
   instead (components/AppTerminal). */
export const AppOpen: React.FC<{ device: IDevice; app: DeviceApp; service: DeviceAppService }> = ({
  device,
  app,
  service,
}) => {
  const { t } = useTranslation()
  const history = useHistory()
  const target = useWebTarget(device.services?.find(s => s.id === service.serviceId))
  const webAddress = useWebAddress(target)
  const web = useOpenWebService(target)
  if (!app.enabled || app.state !== 'running' || !service.serviceId) return null
  return (
    <Button
      size="small"
      variant="contained"
      data-app-open
      disabled={webAddress === undefined || web.opening}
      onClick={() => {
        if (webAddress === true || webAddress === 'DIRECT') return web.open()
        if (webAddress === 'UNCHECKED') return web.recheck()
        history.push({
          pathname: `/devices/${device.id}/${service.serviceId}/connect`,
          // A udp service's connection is all it has: its port is for the person's own UDP client.
          state: service.protocol === 'udp' ? { autoConnect: true } : { autoConnect: true, autoLaunch: true },
        })
      }}
    >
      {openWord(t, service.protocol)}
    </Button>
  )
}

// One line: its state in a word or two, then who publishes it.
function about(t: TFunction, app: DeviceApp, switching: boolean) {
  const state = switching
    ? t('deviceApps.switching', 'Waiting for the device…')
    : app.conversion === 'converting'
    ? t('deviceApps.converting', 'Converting from the old install')
    : appStatus(t, app).word
  return [state, t('deviceApps.publisher', 'By {{publisher}}', { publisher: app.publisher })].join(' · ')
}
