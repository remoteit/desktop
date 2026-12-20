import React, { useState } from 'react'
import { Box, ButtonBase, FormControlLabel, Switch, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import type { DeviceAppSetting as Setting } from '../services/graphQLDeviceApps'
import { settingLocked } from '../services/graphQLDeviceSettings'
import { appSettingNote } from './DeviceAppSetting'
import { ExpandIcon } from './ExpandIcon'

// Recognize the declared screen settings, not an app id, protocol or version. Never synthesize
// a missing option or write a second field when someone changes one. Keep unknown rows editable.
export const hasScreenAccess = (settings: Setting[]) =>
  ['screen_viewer_access', 'screen_viewer_consent', 'screen_viewer_control'].every(name =>
    settings.some(s => s.name === name && s.type === 'choice' && !s.deprecated)
  )

const Group: React.FC<{ title: string; summary: string; children: React.ReactNode }> = ({
  title,
  summary,
  children,
}) => {
  const [open, setOpen] = useState(false)
  return (
    <Box component="li" sx={{ listStyle: 'none', ml: 1, mt: 1, borderTop: 1, borderColor: 'divider' }}>
      <ButtonBase
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        sx={{ width: '100%', py: 1.5, pr: 1, textAlign: 'left', justifyContent: 'space-between' }}
      >
        <Typography component="span" variant="body2" sx={{ fontWeight: 600 }}>
          {title}
        </Typography>
        <Box component="span" sx={{ display: 'flex', alignItems: 'center', ml: 1, textAlign: 'right' }}>
          <Typography component="span" variant="body2" color="textSecondary">
            {summary}
          </Typography>
          <ExpandIcon open={open} />
        </Box>
      </ButtonBase>
      {open && (
        <Box component="ul" sx={{ pl: 0, ml: -1, pb: 1, listStyle: 'none' }}>
          {children}
        </Box>
      )}
    </Box>
  )
}

type Props = {
  settings: Setting[]
  row: (setting: Setting) => React.ReactNode
  disabled: boolean
  save: (name: string, next: string) => void
}

export const ScreenAccessSettings: React.FC<Props> = ({ settings, row, disabled, save }) => {
  const { t } = useTranslation()
  const fields = new Map(settings.filter(s => s.type === 'choice' && !s.deprecated).map(s => [s.name, s]))
  const field = (key: string) => fields.get('screen_' + key)
  const value = (key: string) => {
    const s = field(key)
    return s?.choices?.find(c => c.value === s.control)?.value ?? s?.value
  }
  const off = t('screenAccess.off', 'Off')
  const words: Record<string, string> = {
    disabled: off,
    enabled: t('screenAccess.on', 'On'),
    view: t('screenAccess.view', 'View only'),
    guide: t('screenAccess.guide', 'View and draw'),
    control: t('screenAccess.control', 'Full control'),
    attended: t('screenAccess.required', 'Permission required'),
    unattended: t('screenAccess.notRequired', 'No local approval needed'),
    'same-user-console': t('screenAccess.throughLock', 'Include lock screen for the same user'),
    'linux-console': t('screenAccess.linux', 'All Linux sessions'),
  }
  const display = (key: string) => {
    const v = value(key)
    return Object.hasOwn(words, v) ? words[v] : field(key)?.choices?.find(c => c.value === v)?.label ?? String(v ?? '')
  }
  const used = new Set<string>()
  const show = (key: string, label: string, help?: string, choices: Record<string, string> = {}) => {
    const s = field(key)
    if (!s) return null
    used.add(s.name)
    return row({
      ...s,
      label,
      help: help ?? s.help,
      choices:
        s.choices?.map(c => ({
          ...c,
          label: Object.hasOwn(choices, c.value)
            ? choices[c.value]
            : Object.hasOwn(words, c.value)
            ? words[c.value]
            : c.label,
        })) ?? null,
    })
  }
  // A switch changes only the matching approval choice, never the role, another
  // audience, or a special lock-screen grant. Unrecognized values keep the original editor.
  const permission = (key: string, label: string, prerequisite = false) => {
    const s = field(key)
    if (!s) return null
    const current = value(key)
    const supported = ['attended', 'unattended']
    if (!supported.includes(current) || !supported.every(v => s.choices?.some(c => c.value === v))) {
      return show(key, label)
    }
    used.add(s.name)
    const note = appSettingNote(t, s)
    const reason = prerequisite
      ? current === 'attended'
        ? t('screenAccess.bothRequired', 'Control still requires permission if you turn off permission to view.')
        : t('screenAccess.followsView', 'Turning off permission to view will also remove this requirement.')
      : undefined
    return (
      <Box component="li" sx={{ listStyle: 'none', ml: 1, py: 0.5 }} key={s.name}>
        <FormControlLabel
          sx={{ m: 0, width: '100%', justifyContent: 'space-between', gap: 1 }}
          labelPlacement="start"
          label={<Typography variant="body1">{label}</Typography>}
          control={
            <Switch
              checked={prerequisite || current === 'attended'}
              disabled={disabled || prerequisite || settingLocked(s)}
              inputProps={{ 'aria-label': label }}
              onChange={e => save(s.name, e.target.checked ? 'attended' : 'unattended')}
            />
          }
        />
        {(reason || note) && (
          <Typography component="div" variant="caption" color="textSecondary">
            {[reason, note].filter(Boolean).join(' · ')}
          </Typography>
        )}
      </Box>
    )
  }

  const role = value('viewer_access')
  const control = value('viewer_control')
  const active = role !== 'disabled'
  const full = role === 'control'
  const special = control === 'same-user-console'
  const viewKey = field('viewer_view') && value('viewer_view') !== 'inherit' ? 'viewer_view' : 'viewer_consent'
  const requireView = value(viewKey) === 'attended'
  const input = full && (control === 'attended' || control === 'unattended')
  const viewLabel = t('screenAccess.requireView', 'Require permission to view')
  const controlLabel = t('screenAccess.requireControl', 'Require permission to control')
  // An explicit view rule takes precedence over the default. Leave the default
  // intact, including when the administrator holds the override.
  const viewer = (
    <>
      {active && permission(viewKey, viewLabel)}
      {input && permission('viewer_control', controlLabel, requireView)}
      {active && (
        <Typography component="li" variant="caption" color="textSecondary" sx={{ listStyle: 'none', ml: 1, mb: 1 }}>
          {t('screenAccess.local', 'When a switch is on, someone at this device must approve the session.')}
        </Typography>
      )}
    </>
  )
  const viewerDetails = (
    <>
      {show(
        'viewer_access',
        t('screenAccess.peopleLevel', 'What people can do'),
        active
          ? t('screenAccess.drawExplain', 'Drawing lets people point things out without using your keyboard or mouse.')
          : t('screenAccess.saved', 'Turning access back on restores the saved approval rules.')
      )}
      {active &&
        viewKey === 'viewer_view' &&
        show(
          'viewer_consent',
          t('screenAccess.base', 'Default permission'),
          t('screenAccess.override', 'Viewing uses a separate rule. The switch above changes that rule.')
        )}
      {active &&
        (viewKey === 'viewer_view' || role === 'guide' || special) &&
        show('viewer_view', t('screenAccess.viewRule', 'Viewing rule'), undefined, {
          inherit: t('screenAccess.follow', 'Use default ({{rule}})', { rule: display('viewer_consent') }),
        })}
      {active &&
        (full || control !== 'disabled') &&
        (!input || field('viewer_control')?.choices?.some(c => c.value === 'same-user-console')
          ? show(
              'viewer_control',
              t('screenAccess.input', 'Keyboard and mouse'),
              !full
                ? t('screenAccess.turnOff', 'Turn this off for view-only or drawing access.')
                : special
                ? t(
                    'screenAccess.sameUser',
                    'Windows and macOS can stay connected through lock and unlock for the same user. Viewing must not require approval.'
                  )
                : input
                ? t('screenAccess.lockHelp', 'Choose whether control can continue through lock and unlock.')
                : t(
                    'screenAccess.noInput',
                    'Keyboard and mouse input is off. Choose how to approve control to allow input.'
                  )
            )
          : null)}
    </>
  )
  const viewerSummary =
    full && control === 'disabled'
      ? words.view
      : special && full
      ? words['same-user-console']
      : display('viewer_access')
  const apiRole = value('api_access')
  const api = field('api_access') && (
    <>
      {show(
        'api_access',
        t('screenAccess.apiLevel', 'API permissions'),
        t('screenAccess.apiSeparate', 'These rules apply to authorized apps and scripts, not people using ScreenView.'),
        { control: t('screenAccess.windows', 'Full control (Windows)') }
      )}
      {apiRole !== 'disabled' && (
        <>
          {show('api_consent', t('screenAccess.default', 'Default approval'))}
          {(apiRole === 'control' || apiRole === 'guide-control' || value('api_control') !== 'disabled') &&
            show(
              'api_control',
              t('screenAccess.input', 'Keyboard and mouse'),
              apiRole !== 'control' && apiRole !== 'guide-control'
                ? t('screenAccess.turnOff', 'Turn this off for view-only or drawing access.')
                : value('api_control') === 'unattended' && value('api_consent') === 'attended'
                ? t(
                    'screenAccess.apiConflict',
                    'To allow control, require approval here or change the default approval rule.'
                  )
                : undefined
            )}
          {show('api_view', t('screenAccess.apiView', 'Viewing'), undefined, {
            inherit: t('screenAccess.follow', 'Use default ({{rule}})', { rule: display('api_consent') }),
          })}
          {show(
            'api_guide',
            t('screenAccess.drawing', 'Drawing sessions'),
            t('screenAccess.guideHelp', 'Drawing also requires permission to view the screen.'),
            { inherit: t('screenAccess.follow', 'Use default ({{rule}})', { rule: display('api_consent') }) }
          )}
        </>
      )}
    </>
  )
  // Keep inactive choices saved but out of the way. Unrelated or newer settings
  // are still rendered by the generic editor.
  for (const key of [
    'viewer_consent',
    'viewer_view',
    'viewer_control',
    ...(api ? ['api_consent', 'api_control', 'api_view', 'api_guide'] : []),
  ]) {
    const s = field(key)
    if (s) used.add(s.name)
  }
  const login = show(
    'login_access',
    t('screenAccess.signIn', 'Sign-in and lock screens'),
    value('login_access') === 'linux-console'
      ? t(
          'screenAccess.linuxHelp',
          'Includes other users’ sessions on Linux. Requires browser control without approval.'
        )
      : t(
          'screenAccess.signInHelp',
          'Requires browser control without approval. The operating system still checks your password.'
        ),
    { enabled: t('screenAccess.single', 'One screen per connection') }
  )
  const device = show(
    'device_access',
    t('screenAccess.devices', 'Linked devices'),
    t(
      'screenAccess.devicesHelp',
      'Allow a linked device to connect without a signed-in Remote.It user. Existing permissions and approval rules still apply.'
    )
  )
  return (
    <>
      {viewer}
      <Group title={t('screenAccess.limits', 'Viewer access')} summary={viewerSummary}>
        {viewerDetails}
      </Group>
      {api && (
        <Group title={t('screenAccess.api', 'Apps and scripts (API)')} summary={display('api_access')}>
          {api}
        </Group>
      )}
      {login && (
        <Group
          title={t('screenAccess.signIn', 'Sign-in and lock screens')}
          summary={
            value('login_access') === 'enabled'
              ? t('screenAccess.single', 'One screen per connection')
              : display('login_access')
          }
        >
          {login}
        </Group>
      )}
      {device && (
        <Group title={t('screenAccess.devices', 'Linked devices')} summary={display('device_access')}>
          {device}
        </Group>
      )}
      {settings.filter(s => !used.has(s.name)).map(row)}
    </>
  )
}
