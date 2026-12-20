import React, { useState } from 'react'
import { Box, ButtonBase, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import type { DeviceAppSetting as Setting } from '../services/graphQLDeviceApps'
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

type Props = { settings: Setting[]; row: (setting: Setting) => React.ReactNode }

export const ScreenAccessSettings: React.FC<Props> = ({ settings, row }) => {
  const { t } = useTranslation()
  const fields = new Map(settings.filter(s => s.type === 'choice' && !s.deprecated).map(s => [s.name, s]))
  const field = (key: string) => fields.get('screen_' + key)
  const value = (key: string) => {
    const s = field(key)
    return s?.choices?.find(c => c.value === s.control)?.value ?? s?.value
  }
  const off = t('screenAccess.off', 'Off')
  const ask = t('screenAccess.ask', 'Ask before sharing')
  const notify = t('screenAccess.notify', 'Notify without asking')
  const words: Record<string, string> = {
    disabled: off,
    enabled: t('screenAccess.on', 'On'),
    view: t('screenAccess.view', 'View only'),
    guide: t('screenAccess.guide', 'View and draw'),
    control: t('screenAccess.control', 'Full control'),
    attended: ask,
    unattended: notify,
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
  const path = (kind: 'viewer' | 'api') => {
    const api = kind === 'api'
    const access = kind + '_access'
    const consent = kind + '_consent'
    const control = kind + '_control'
    const view = kind + '_view'
    const guide = kind + '_guide'
    const role = value(access)
    const full = role === 'control' || role === 'guide-control'
    const active = role !== 'disabled'
    // These settings still exist when inactive. Never reset them or show them as independent grants.
    for (const key of [consent, control, view, ...(api ? [guide] : [])]) {
      const s = field(key)
      if (s) used.add(s.name)
    }
    const customView = field(view) && value(view) !== 'inherit'
    const customGuide = api && field(guide) && value(guide) !== 'inherit'
    const inherit = { inherit: t('screenAccess.follow', 'Use default ({{rule}})', { rule: display(consent) }) }
    const exceptions = (
      <>
        {show(
          view,
          t('screenAccess.viewOnly', 'View-only sessions'),
          t('screenAccess.viewHelp', 'Choose a different approval rule for viewing without control.'),
          inherit
        )}
        {api &&
          show(
            guide,
            t('screenAccess.drawing', 'Drawing sessions'),
            t('screenAccess.guideHelp', 'Drawing also requires permission to view the screen.'),
            inherit
          )}
      </>
    )
    const controlHelp =
      full && value(control) === 'disabled'
        ? t('screenAccess.noInput', 'Keyboard and mouse input is off. Choose how to approve control to allow input.')
        : !full && value(control) !== 'disabled'
        ? t('screenAccess.turnOff', 'Turn this off for view-only or drawing access.')
        : value(control) === 'same-user-console'
        ? t(
            'screenAccess.sameUser',
            'Windows and macOS can stay connected through lock and unlock for the same user. Viewing must not require approval.'
          )
        : api && value(control) === 'unattended' && value(consent) === 'attended'
        ? t('screenAccess.apiConflict', 'To allow control, require approval here or change the default approval rule.')
        : t('screenAccess.controlHelp', 'You can ask before allowing control even if people can already watch.')
    return (
      <>
        {show(
          access,
          api ? t('screenAccess.apiLevel', 'API permissions') : t('screenAccess.level', 'Browser permissions'),
          !active
            ? t('screenAccess.saved', 'Turning access back on restores the saved approval rules.')
            : api
            ? t('screenAccess.apiHelp', 'For authorized apps and scripts, separate from people using a browser.')
            : t(
                'screenAccess.levelHelp',
                'View only lets people watch. Drawing lets them point things out. Full control adds the keyboard and mouse.'
              ),
          api ? { control: t('screenAccess.windows', 'Full control (Windows)') } : {}
        )}
        {active &&
          show(
            consent,
            !api && !customView
              ? t('screenAccess.viewApproval', 'Approval to view')
              : t('screenAccess.default', 'Default approval'),
            customView || customGuide
              ? t('screenAccess.custom', 'A separate rule below overrides this default.')
              : t(
                  'screenAccess.askHelp',
                  'Ask waits for someone at this device to approve. Notify starts sharing immediately.'
                )
          )}
        {active &&
          (full || value(control) !== 'disabled') &&
          show(control, t('screenAccess.input', 'Keyboard and mouse'), controlHelp, {
            attended: t('screenAccess.askControl', 'Ask before control'),
            'same-user-console': t('screenAccess.lock', 'Notify only, including lock screen'),
          })}
        {active &&
          (field(view) || (api && field(guide))) &&
          (customView || customGuide ? (
            exceptions
          ) : (
            <Group title={t('screenAccess.exceptions', 'Approval exceptions')} summary={t('screenAccess.none', 'None')}>
              {exceptions}
            </Group>
          ))}
      </>
    )
  }
  const browser = path('viewer')
  const api = field('api_access') && path('api')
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
      {browser}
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
