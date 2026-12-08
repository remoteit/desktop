import React, { useContext } from 'react'
import { GUIDE_START_DATE } from '../constants'
import { useTranslation } from 'react-i18next'
import { DeviceContext } from '../services/Context'
import { AddFromNetwork } from '../components/AddFromNetwork'
import { Dispatch, State } from '../store'
import { DeviceTagEditor } from '../components/DeviceTagEditor'
import { AddServiceButton } from '../buttons/AddServiceButton'
import { ListItemLocation } from '../components/ListItemLocation'
import { ServiceMiniState } from '../components/ServiceMiniState'
import { AppTerminalButton } from '../components/AppTerminal'
import { useLocation, useHistory } from 'react-router-dom'
import { useDispatch, useSelector } from 'react-redux'
import { selectDeviceModelAttributes } from '../selectors/devices'
import { Box, Typography, Stack, List, ListItemText, ListItemSecondaryAction, CircularProgress } from '@mui/material'
import { getSortOptions, SortServices } from '../components/SortServices'
import { DeviceScriptingMenu } from '../components/DeviceScriptingMenu'
import { DeviceNameLocation } from '../components/DeviceNameLocation'
import { spacing, fontSizes } from '../styling'
import { NetworksIndicator } from '../components/NetworksIndicator'
import { LicensingNotice } from '../components/LicensingNotice'
import { PlanActionChip } from '../components/PlanActionChip'
import { LinearProgress } from '../components/LinearProgress'
import { ConnectButton } from '../buttons/ConnectButton'
import { JumpIndicator } from '../components/JumpIndicator'
import { RestoreModal } from '../components/RestoreModal'
import { GuideBubble } from '../components/GuideBubble'
import { DeviceName } from '../components/DeviceName'
import { IconButton } from '../buttons/IconButton'
import { Container } from '../components/Container'
import { Notice } from '../components/Notice'
import { Title } from '../components/Title'
import { useDeviceSettings } from '../hooks/useDeviceSettings'
import { servicesClosed } from '../services/graphQLDeviceSettings'
import { useDeviceSessions } from '../hooks/useDeviceSessions'
import { useDeviceSessionInfo } from '../hooks/useDeviceSessionInfo'
import { hostedStateTooltip } from '../components/HostedBy'
import { DisabledDeviceNotice } from '../components/DisabledDeviceNotice'
import { DuplicateCopyNotice } from '../components/DuplicateCopyNotice'
import { DuplicateKeyNotice } from '../components/DuplicateKeyNotice'
import { DuplicateCopies } from '../components/DuplicateCopies'
import { useDuplicateCopies } from '../hooks/useDeviceIdentity'
import { DeviceProductNotice, ProductMark, useProductHold } from '../components/DeviceProductNotice'
import { servicesConfigurable } from '../helpers/virtualDeviceHelper'
import { ThisDeviceView } from '../components/thisDevice/ThisDeviceView'
import { readCloudExits } from '../components/thisDevice/readCloudExits'
import { useThisMachine } from '../prototype/thisDeviceOption'
import { ThemeProvider, createTheme, Theme } from '@mui/material/styles'

const narrowTheme = (outer: Theme) =>
  createTheme({ ...outer, breakpoints: { values: { xs: 0, sm: 100000, md: 100000, lg: 100000, xl: 100000 } } })

export const DevicePage: React.FC = () => {
  const { t } = useTranslation()
  const { connections, device, user } = useContext(DeviceContext)
  const dispatch = useDispatch<Dispatch>()
  const location = useLocation()
  const history = useHistory()
  // A device takes services only while remote access to them is on (its services setting). A virtual device has no
  // settings of its own: its gateway's apply.
  const closed = servicesClosed(useDeviceSettings(device?.virtual ? undefined : device?.id).setting('services'))
  // A device-session device is asked what it sees: its daemon reports what it runs, as no legacy agent does. A virtual
  // device has no daemon to ask.
  const deviceSessions = useDeviceSessions()
  const machine = useThisMachine()
  const sessionDevice = !!useDeviceSessionInfo(deviceSessions && !device?.virtual ? device?.id : undefined)?.agent
    ?.running
  // Its product's services are marked; under enforced the device is exactly the product, and adds none of its own.
  const hold = useProductHold(device)

  const sort = useSelector(selectDeviceModelAttributes).sortServiceOption
  const setupAddingService = useSelector((state: State) => state.ui.setupAddingService)
  const setupDeletingService = useSelector((state: State) => state.ui.setupDeletingService)
  const connectThisDevice = useSelector((state: State) => state.ui.connectThisDevice)
  // The copies split off this device's identity, awaiting their owner's decision.
  const copies = useDuplicateCopies(device?.accountId, undefined, device ? [device] : undefined).get(device?.id || '')

  if (!device)
    return (
      <span>
        <Notice severity="warning">{t('devicePage.deviceNotFound', 'Device not found.')}</Notice>
      </span>
    )

  const editable = device.thisDevice || (servicesConfigurable(device) && device.permissions.includes('MANAGE'))
  const connection = connections?.find(c => c.deviceID === device.id && c.enabled)
  const thisDevice = device.thisDevice && device.owner.id === user.id
  const disableThisConnect = thisDevice && !connectThisDevice

  // reverse sort services by creation date
  const services = [...device.services]
  let servicePage = '/' + (location.pathname.split('/')[4] || 'connect')

  return (
    <Container
      bodyProps={{ verticalOverflow: true }}
      header={
        <>
          <List>
            <DeviceNameLocation device={device} connection={connection} editable={editable} />
            <Stack flexWrap="wrap" flexDirection="row" marginLeft={9} marginRight={3}>
              <DeviceTagEditor device={device} />
              {!device.virtual && <DeviceScriptingMenu device={device} />}
            </Stack>
          </List>
          <LinearProgress loading={!device.loaded} />
        </>
      }
    >
      {device.disabled ? (
        device.duplicateOf ? (
          <DuplicateCopyNotice device={device} />
        ) : (
          <DisabledDeviceNotice device={device} />
        )
      ) : device.license === 'UNLICENSED' ? (
        <Notice severity="warning" button={<PlanActionChip color="warning" sx={{ marginTop: 1.4 }} />} gutterTop>
          {t('devicePage.deviceUnlicensed', 'Device unlicensed')}
        </Notice>
      ) : device.virtual ? (
        device.state === 'inactive' && (
          <Notice
            gutterTop
            severity={device.hostedBy ? 'info' : 'warning'}
            button={
              !device.hostedBy &&
              device.permissions.includes('MANAGE') && (
                <IconButton
                  icon="sliders"
                  title={t('devicePage.chooseGateway', 'Choose a gateway')}
                  to={`/devices/${device.id}/settings`}
                />
              )
            }
          >
            {hostedStateTooltip(t, device)}
          </Notice>
        )
      ) : (
        device.state === 'inactive' && (
          <Notice
            gutterTop
            severity="info"
            button={
              device.permissions.includes('MANAGE') && (
                <IconButton
                  icon="wave-pulse"
                  title={t('devicePage.recoverDevice', 'Recover device')}
                  onClick={() => dispatch.ui.set({ showRestoreModal: true })}
                />
              )
            }
          >
            {t('devicePage.deviceOffline', 'Device offline')}
          </Notice>
        )
      )}
      {device.duplicate && <DuplicateKeyNotice device={device} />}
      {copies && <DuplicateCopies variant="notice" original={device} copies={copies} accountId={device.accountId} />}
      <DeviceProductNotice device={device} />
      {machine.option === 'B' && machine.device && machine.uid === device.id && (
        <ThemeProvider theme={narrowTheme}>
          <Box marginX={-1} data-local>
            <ThisDeviceView device={machine.device} part="main" headerless deviceHeadings readExits={readCloudExits} />
          </Box>
        </ThemeProvider>
      )}
      <Typography variant="subtitle1">
        <Title>{t('devicePage.services', 'Services')}</Title>
        <SortServices />
        {!device.virtual && (
          <AddFromNetwork
            allowScanning={device.thisDevice}
            discover={sessionDevice && device.permissions.includes('MANAGE')}
            button
          />
        )}
        <AddServiceButton
          device={device}
          editable={editable && !closed && !hold.enforced}
          link={`/devices/${device.id}/add`}
        />
      </Typography>
      <List sx={{ '& .MuiListItem-root': { paddingRight: spacing.sm } }}>
        {editable && closed && (
          <ListItemLocation to={`/devices/${device.id}/settings/services`} icon="network-wired" dense>
            <ListItemText
              primary={t('deviceServices.sharingOff', 'Sharing is off')}
              secondary={t('deviceServices.sharingOffNote', 'Turn on Share this device to add services.')}
            />
          </ListItemLocation>
        )}
        {editable && <LicensingNotice instance={device} />}
        {editable && setupAddingService && (
          <ListItemLocation to="" disableIcon disabled dense>
            <ListItemText primary={t('devicePage.registeringEllipsis', 'Registering...')} />
            <ListItemSecondaryAction>
              <CircularProgress color="primary" size={fontSizes.md} />
            </ListItemSecondaryAction>
          </ListItemLocation>
        )}
        <GuideBubble
          guide="availableServices"
          enterDelay={400}
          placement="bottom"
          startDate={GUIDE_START_DATE}
          added={GUIDE_START_DATE}
          instructions={
            <>
              <Typography variant="h3" gutterBottom>
                <b>{t('devicePage.availableServices', 'Available services')}</b>
              </Typography>
              <Typography variant="body2" gutterBottom>
                {t(
                  'devicePage.availableServicesNote',
                  "This device's services are listed here."
                )}
              </Typography>
              <Typography variant="body2" gutterBottom>
                {t('devicePage.selectServiceInstruction', 'Select a service to configure it or to start a connection.')}
              </Typography>
            </>
          }
        >
          {services.sort(getSortOptions(sort).sortService).map(s => {
            const c = connections?.find(c => c.id === s.id)
            let pathname = `/devices/${device.id}/${s.id}${servicePage}`
            if (pathname === location.pathname) pathname = `/devices/${device.id}/${s.id}/connect`
            return (
              <ListItemLocation
                key={s.id}
                to={pathname}
                match={`/devices/${device.id}/${s.id}`}
                onClick={() => dispatch.ui.setDefaultService({ deviceId: device.id, serviceId: s.id })}
                disabled={setupDeletingService === s.id}
                inset={1.5}
                dense
              >
                <ConnectButton
                  size="icon"
                  iconSize="base"
                  iconType="solid"
                  connection={c}
                  service={s}
                  loading={setupDeletingService === s.id}
                  color={setupDeletingService === s.id ? 'danger' : 'primary'}
                  sx={{ marginLeft: 0.375, marginRight: 0.75 }}
                  permissions={device.permissions}
                  disabled={s.state !== 'active' || disableThisConnect}
                  onClick={() => history.push(`/devices/${device.id}/${s.id}`)}
                />
                <ListItemText primary={<DeviceName service={s} connection={c} />} />
                {hold.product && hold.services.includes(s.id) && <ProductMark product={hold.product} />}
                <NetworksIndicator instance={device} service={s} />
                <JumpIndicator service={s} device={device} />
                <AppTerminalButton device={device} service={s} />
                <ServiceMiniState service={s} connection={c} />
              </ListItemLocation>
            )
          })}
        </GuideBubble>
        {!services.length && !(editable && closed) && !setupAddingService && (
          <ListItemText
            sx={{ paddingLeft: 4.5, paddingY: 1 }}
            secondary={t('deviceServices.none', 'No services yet.')}
          />
        )}
      </List>
      {!device.virtual && <RestoreModal device={device} />}
    </Container>
  )
}
