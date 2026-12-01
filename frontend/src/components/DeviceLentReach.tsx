import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Box, Button } from '@mui/material'
import { useDeviceLentReach } from '../hooks/useDeviceLentReach'
import { answerLent, LentAnswer, LentEntry, lentSource, shareWithMachine } from '../services/deviceLentReach'
import { ListItemSetting } from './ListItemSetting'

/* Lent reach (graphql-api docs/PROXY-GROUPS.md §15, "Lent reach"; services/deviceLentReach): on a machine you are signed
   in on, what was blocked from reaching a device through its subnet — something that is not you — for you to allow
   with your sign-in, never, or not now; your answers there, to remove; and whether you share all your access with it.
   Nothing unless you are signed in on the device. The same prompt in a browser, on a phone, and in the desktop app,
   whose main window is the portal. */
export const DeviceLentReach: React.FC<{ deviceId: string }> = ({ deviceId }) => {
  const { t } = useTranslation()
  const { lent, reload } = useDeviceLentReach(deviceId)
  const [busy, setBusy] = useState<string>()

  if (!lent) return null

  const act = async (id: string, work: () => Promise<boolean>) => {
    setBusy(id)
    await work()
    setBusy(undefined)
    reload()
  }
  const answer = (entry: LentEntry, what: LentAnswer) => act(entry.key + what, () => answerLent(deviceId, entry.key, what))

  const who = (entry: LentEntry) => {
    const { app, who, account } = lentSource(entry)
    if (who === 'none') return t('lentReach.whoNone', 'Something on this machine (file sharing, a VM or a container)')
    if (who === 'system')
      return app ? t('lentReach.whoSystemApp', '{{app}}, a system service', { app }) : t('lentReach.whoSystem', 'A system service')
    return app
      ? t('lentReach.whoAccountApp', '{{app}}, from another account on this machine ({{account}})', { app, account })
      : t('lentReach.whoAccount', 'A program from another account on this machine ({{account}})', { account })
  }
  const target = (entry: LentEntry) =>
    t('lentReach.target', '{{target}} · port {{port}}', {
      target: entry.targetName || entry.targetHost || entry.targetDevice,
      port: entry.port,
    })

  return (
    <>
      {lent.blocked.map(entry => (
        <ListItemSetting
          key={entry.key}
          icon="ban"
          label={t('lentReach.blocked', '{{who}} was blocked from reaching {{target}}', {
            who: who(entry),
            target: target(entry),
          })}
          subLabel={t(
            'lentReach.blockedWhy',
            'It runs on this machine but not as you, so it can use your remote.it access only if you allow it.'
          )}
          secondaryContentWidth="260px"
          secondaryContent={
            <Box sx={{ display: 'flex', gap: 1 }}>
              <Button size="small" variant="contained" disabled={!!busy} onClick={() => answer(entry, 'allowLent')}>
                {t('lentReach.allow', 'Allow')}
              </Button>
              <Button size="small" disabled={!!busy} onClick={() => answer(entry, 'snoozeLent')}>
                {t('lentReach.notNow', 'Not now')}
              </Button>
              <Button size="small" color="error" disabled={!!busy} onClick={() => answer(entry, 'neverLent')}>
                {t('lentReach.never', 'Never')}
              </Button>
            </Box>
          }
        />
      ))}
      <ListItemSetting
        icon="share"
        label={t('lentReach.share', 'Share all my access with this machine')}
        subLabel={t(
          'lentReach.shareWhy',
          'Other users, system services, VMs and containers on it reach every device and service you can, while you are signed in there.'
        )}
        toggle={lent.sharing}
        disabled={busy === 'share'}
        onClick={() => act('share', () => shareWithMachine(deviceId, !lent.sharing))}
      />
      {lent.grants.map(entry => (
        <ListItemSetting
          key={'grant' + entry.key}
          icon="check"
          label={t('lentReach.allowed', 'Allowed: {{who}} to {{target}}', { who: who(entry), target: target(entry) })}
          subLabel={t('lentReach.allowedWhy', 'With your sign-in, until you sign out there')}
          button={t('lentReach.remove', 'Remove')}
          buttonDisabled={!!busy}
          onButtonClick={() => answer(entry, 'removeLent')}
        />
      ))}
      {lent.nevers.map(entry => (
        <ListItemSetting
          key={'never' + entry.key}
          icon="ban"
          label={t('lentReach.nevered', 'Blocked: {{who}} to {{target}}', { who: who(entry), target: target(entry) })}
          subLabel={t('lentReach.neveredWhy', 'You will not be asked about it again')}
          button={t('lentReach.remove', 'Remove')}
          buttonDisabled={!!busy}
          onButtonClick={() => answer(entry, 'removeLent')}
        />
      ))}
    </>
  )
}
