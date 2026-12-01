import React, { useContext, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSelector } from 'react-redux'
import { State } from '../store'
import { DeviceContext } from '../services/Context'
import { setDeviceUserMode } from '../services/deviceSessionInfo'
import { useDeviceSessionInfo } from '../hooks/useDeviceSessionInfo'
import { useDeviceSessions } from '../hooks/useDeviceSessions'
import { useDeviceSettings } from '../hooks/useDeviceSettings'
import { ListItemSetting } from './ListItemSetting'
import { settingNote } from './DeviceSettingRow'
import { DevicePortalUserMode } from './DevicePortalUserMode'
import { CLOUD_TREE_RE, OAUTH_GRAPHQL_RESOURCE } from '../constants'
import { DeviceSignIns } from './DeviceSignIns'
import { DeviceLentReach } from './DeviceLentReach'

export const DeviceUserModeSetting: React.FC = () => {
  const { device } = useContext(DeviceContext)
  const enabled = useDeviceSessions()
  if (!enabled || !device) return null
  const legacy = device.permissions.includes('MANAGE') ? (
    <>
      <LegacyDeviceUserModeSetting />
      <DeviceSignIns deviceId={device.id} />
    </>
  ) : null
  const stage = CLOUD_TREE_RE.exec(OAUTH_GRAPHQL_RESOURCE)?.[1]
  const command =
    stage && (stage === 'solo' || stage.startsWith('local')) ? `remoteit-device-${stage}` : 'remoteit-device'
  return (
    <>
      <DevicePortalUserMode key={device.id} deviceId={device.id} legacy={legacy} command={command} />
      <DeviceLentReach deviceId={device.id} />
    </>
  )
}

/* User mode (presence-server docs/device-principals.md §1): the device reaches everything the person who switched it
   on can, as well as what its networks grant it — a laptop's or a phone's usual mode. Not a privilege: it gives that
   person nothing they could not reach already. Only for a device you manage; switched on, it acts for you — unless the
   machine's administrator allows it none (the user_mode policy), said here and the switch greyed. Behind the
   device-sessions flag, and absent where the API does not serve device sessions. */
const LegacyDeviceUserModeSetting: React.FC = () => {
  const { t } = useTranslation()
  const { device } = useContext(DeviceContext)
  const enabled = useDeviceSessions()
  const email = useSelector((state: State) => state.user.email)
  const info = useDeviceSessionInfo(enabled ? device?.id : undefined)
  const [saving, setSaving] = useState(false)
  const userMode = useDeviceSettings(enabled ? device?.id : undefined).setting('user_mode')

  // No name means the API does not serve device sessions (or the device is not visible): nothing to switch.
  if (!enabled || !device || !info?.subnetName) return null

  const on = !!info.actsFor
  const mine = info.actsFor === email
  const refused = userMode?.control === 'off'

  return (
    <ListItemSetting
      icon="user"
      label={t('deviceUserMode.label', 'User mode')}
      subLabel={
        refused
          ? settingNote(t, userMode)
          : on
          ? mine
            ? t('deviceUserMode.onYou', 'Reaches everything you can, as well as what its networks grant it')
            : t('deviceUserMode.onOther', 'Reaches everything {{email}} can, as well as what its networks grant it', {
                email: info.actsFor,
              })
          : t('deviceUserMode.off', 'Reaches only what its networks grant it. On, it reaches everything you can too.')
      }
      toggle={on}
      disabled={saving || refused || !device.permissions.includes('MANAGE')}
      onClick={async () => {
        setSaving(true)
        await setDeviceUserMode(device.id, !on)
        setSaving(false)
      }}
    />
  )
}
