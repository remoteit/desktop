import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { platformText } from '../platforms/text'
import { useHistory } from 'react-router-dom'
import { selectDevice } from '../selectors/devices'
import { DEMO_DEVICE_CLAIM_CODE, DEMO_DEVICE_ID } from '../constants'
import { Stack, List, ListItemButton, ListSubheader, ListItemIcon, ListItemText, Typography } from '@mui/material'
import { useDispatch, useSelector } from 'react-redux'
import { Dispatch, State } from '../store'
import { ListItemLocation } from '../components/ListItemLocation'
import { DeviceSetupItem } from '../components/DeviceSetupItem'
import { BluetoothScan } from '../components/BluetoothScan'
import { AndroidSetup } from '../components/AndroidSetup'
import { ClaimDevice } from '../components/ClaimDevice'
import { RentANodeAdd } from '../components/RentANodeAdd'
import { Container } from '../components/Container'
import { platforms } from '../platforms'
import { DEVICE_PACKAGE_PLATFORMS, devicePackagePath } from '../platforms/devicePackage'
import { useDeviceSessions } from '../hooks/useDeviceSessions'
import { useVirtualDevices } from '../hooks/useVirtualDevices'
import { virtualDeviceAddPath } from '../components/HostedDevices'
import { spacing } from '../styling'
import { Title } from '../components/Title'
import { Icon } from '../components/Icon'
import { ConveyorBeltBoxes } from '../assets/ConveyorBeltBoxes'
import { AddDeviceAheadDialog } from '../components/AddDeviceAheadDialog'
import { useDeviceIdentity } from '../hooks/useDeviceIdentity'
import { selectCanRegister } from '../selectors/organizations'
import { selectActiveAccountId } from '../selectors/accounts'

export const AddPage: React.FC = () => {
  const { t } = useTranslation()
  const dispatch = useDispatch<Dispatch>()
  const accountId = useSelector(selectActiveAccountId)
  const allApplicationTypes = useSelector((state: State) => state.applicationTypes.all)
  const claiming = useSelector((state: State) => state.ui.claiming)
  const hasDemo = useSelector((state: State) => selectDevice(state, state.user.id, DEMO_DEVICE_ID) !== undefined)
  const history = useHistory()
  const devicePackage = useDeviceSessions()
  const virtualDevices = useVirtualDevices()
  // A device added ahead of its first boot: a Control Link device, where the API serves addDevice.
  const identity = useDeviceIdentity()
  const canRegister = useSelector(selectCanRegister)
  const addAhead = !!identity?.addDevice && devicePackage && canRegister
  const [addingAhead, setAddingAhead] = useState(false)
  // Where the stage has the device package, the classic agent's installs are legacy: folded away until asked for.
  const [showLegacy, setShowLegacy] = useState(false)
  const legacy = devicePackage ? ` · ${t('addPage.legacyAgent', 'legacy agent')}` : ''

  useEffect(() => {
    if (!allApplicationTypes.length) dispatch.applicationTypes.fetchAll()
  }, [])

  // The classic agent's installs: where they always were on a stage without the device package; on one with it, last,
  // behind the legacy tile.
  const legacyInstalls = (
    <>
      <List className="addList addIcons" dense disablePadding>
        <ListSubheader disableGutters>
          {t('addPage.addInstance', 'Add an instance')}
          {legacy}
        </ListSubheader>
        {['docker-jumpbox', 'aws', 'azure', 'gcp', 'arm'].map(p => {
          const platform = platforms.get(p)
          return (
            <ListItemLocation
              key={p}
              iconPlatform
              iconSize="xxl"
              icon={platform.id}
              to={`/add/${platform.id}`}
              title={platformText(t, platform).name}
              subtitle={platform.subtitle}
              disableGutters
            />
          )
        })}
      </List>
      <List className="addList addIcons" dense disablePadding>
        <ListSubheader disableGutters>
          {t('addPage.addDevice', 'Add a device')}
          {legacy}
        </ListSubheader>
        {[
          'raspberrypi',
          'linux',
          'docker',
          'android',
          'nas',
          'openwrt',
          'firewalla',
          'tinkerboard',
          'ubiquiti',
          'nvidia',
          'alpine',
          'axis',
          'advantech',
          'idy',
          'teltonika',
          'ubuntu',
          'windows',
          'mac',
        ].map(p => {
          const platform = platforms.get(p)
          return (
            <ListItemLocation
              key={p}
              iconPlatform
              iconSize="xxl"
              icon={platform.id}
              to={platform.route || `/add/${platform.id}`}
              title={<>{platform.listItemTitle || platformText(t, platform).name}</>}
              subtitle={platform.subtitle}
              disableGutters
            />
          )
        })}
      </List>
    </>
  )

  return (
    <Container
      integrated
      bodyProps={{ verticalOverflow: true }}
      gutterBottom
      header={
        <Typography variant="h1" sx={{ marginRight: 4 }}>
          <Title>{t('addPage.title', 'What do you want to connect to?')}</Title>
        </Typography>
      }
    >
      <Stack
        flexWrap="wrap"
        alignItems="flex-start"
        flexDirection="row"
        width="100%"
        paddingX={{ xs: 1, sm: 4 }}
        sx={theme => ({
          '& .addList': {
            minWidth: 175,
            display: 'flex',
            justifyContent: 'flex-start',
            alignItems: 'flex-start',
            flexWrap: 'wrap',
            marginTop: `${spacing.md}px`,
            paddingRight: `${spacing.xs}px`,
            paddingLeft: `${spacing.md}px`,
            '& .MuiListItemButton-root': {
              display: 'block',
              paddingLeft: `${spacing.md}px`,
              paddingTop: `${spacing.lg}px`,
              paddingRight: `${spacing.md}px`,
              flexGrow: 'initial',
            },
            '& .MuiListItemText-root': { marginTop: `${spacing.sm}px`, marginBottom: `${spacing.sm}px` },
            '& .MuiListItemSecondaryAction-root': { right: `${spacing.xs}px`, top: 45 },
            '& .MuiListSubheader-root': {
              width: '100%',
              borderBottom: `1px solid ${theme.palette.grayLight.main}`,
              marginBottom: `${spacing.xs}px`,
            },
          },
          '& .addSmall': {
            width: '50%',
            [theme.breakpoints.up('sm')]: { width: 200 },
          },
          '& .addIcons': {
            '& .MuiListItemButton-root, & .MuiListItem-root': {
              width: 140,
              minWidth: 140,
              minHeight: 100,
              margin: '1px',
              textAlign: 'center',
            },
            '& .MuiListItemIcon-root': { display: 'flex' },
            [theme.breakpoints.down('sm')]: {
              '& .MuiListItemButton-root, & .MuiListItem-root': { width: 110, minWidth: 110 },
            },
          },
        })}
      >
        <RentANodeAdd className="addList addSmall" />
        <List className="addList addSmall" dense disablePadding>
          <ListSubheader disableGutters>{t('addPage.tryDevice', 'Try a device')}</ListSubheader>
          <ListItemButton
            disableGutters
            disabled={claiming}
            onClick={() => {
              if (hasDemo) history.push(`/devices/${DEMO_DEVICE_ID}`)
              else dispatch.devices.claimDevice({ code: DEMO_DEVICE_CLAIM_CODE, redirect: true, accountId })
            }}
          >
            <ListItemIcon>
              <Icon name="remoteit" size="xxl" platformIcon fixedWidth />
            </ListItemIcon>
            <ListItemText
              primary={t('addPage.demoDevice', 'Demo device')}
              secondary={hasDemo && t('addPage.alreadyShared', 'Already shared')}
            />
          </ListItemButton>
        </List>
        <AndroidSetup className="addList addSmall" />
        <DeviceSetupItem className="addList addSmall" />
        <BluetoothScan className="addList addSmall" />
        {devicePackage && (
          <List className="addList addIcons" dense disablePadding>
            <ListSubheader disableGutters>{t('addPage.devicePackage', 'remote.it device package')}</ListSubheader>
            {DEVICE_PACKAGE_PLATFORMS.map(p => {
              const platform = platforms.get(p)
              return (
                <ListItemLocation
                  key={p}
                  iconPlatform
                  iconSize="xxl"
                  icon={platform.id}
                  to={devicePackagePath(platform.id)}
                  title={platformText(t, platform).name}
                  subtitle={
                    ['mac', 'windows', 'ios', 'android'].includes(p) ? undefined : t('addPage.oneLineInstall', 'One-line install')
                  }
                  disableGutters
                />
              )
            })}
          </List>
        )}
        {!devicePackage && legacyInstalls}
        {virtualDevices && (
          <List className="addList addSmall" dense disablePadding>
            <ListSubheader disableGutters>{t('addPage.virtualDevice', 'Virtual device')}</ListSubheader>
            <ListItemButton disableGutters onClick={() => history.push(virtualDeviceAddPath())}>
              <ListItemIcon>
                <Icon name="plc" size="xxl" platformIcon fixedWidth />
              </ListItemIcon>
              <ListItemText
                primary={t('addPage.virtualDeviceTitle', 'Through a gateway')}
                secondary={t('addPage.virtualDeviceHint', 'A NAS, printer or PLC that runs nothing itself')}
              />
            </ListItemButton>
          </List>
        )}
        {addAhead && (
          <List className="addList addSmall" dense disablePadding>
            <ListSubheader disableGutters>{t('addPage.addAhead', 'Before it boots')}</ListSubheader>
            <ListItemButton disableGutters onClick={() => setAddingAhead(true)}>
              <ListItemIcon>
                <Icon name="calendar-plus" size="xxl" fixedWidth />
              </ListItemIcon>
              <ListItemText
                primary={t('addPage.addAheadTitle', 'Add a device ahead')}
                secondary={t('addPage.addAheadHint', 'Its key, for one that starts fresh every boot')}
              />
            </ListItemButton>
          </List>
        )}
        <ClaimDevice className="addList addSmall" />
        <List className="addList addSmall" dense disablePadding>
          <ListSubheader disableGutters>{t('addPage.addMany', 'Add many')}</ListSubheader>
          <ListItemButton disableGutters onClick={() => history.push('/products')}>
            <ListItemIcon>
              <ConveyorBeltBoxes style={{ height: '2.25rem', width: 'auto' }} />
            </ListItemIcon>
            <ListItemText
              primary={t('addPage.products', 'Products')}
              secondary={t('addPage.provisionInBulk', 'Provision in bulk')}
            />
          </ListItemButton>
        </List>
        {devicePackage && (
          <List className="addList addSmall" dense disablePadding>
            <ListSubheader disableGutters>{t('addPage.legacyTitle', 'Legacy agent')}</ListSubheader>
            <ListItemButton disableGutters onClick={() => setShowLegacy(!showLegacy)}>
              <ListItemIcon>
                <Icon name={showLegacy ? 'chevron-up' : 'chevron-down'} size="xxl" fixedWidth />
              </ListItemIcon>
              <ListItemText
                primary={
                  showLegacy
                    ? t('addPage.hideLegacy', 'Hide the legacy installs')
                    : t('addPage.showLegacy', 'Show the legacy installs')
                }
                secondary={t(
                  'addPage.legacyHint',
                  "The classic remote.it agent, for devices that can't run the device package"
                )}
              />
            </ListItemButton>
          </List>
        )}
        {devicePackage && showLegacy && legacyInstalls}
      </Stack>
      {addingAhead && <AddDeviceAheadDialog onClose={() => setAddingAhead(false)} />}
    </Container>
  )
}
