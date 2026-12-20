import React, { useState } from 'react'
import { Box, ButtonBase, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import type { DeviceAppSetting as Setting } from '../services/graphQLDeviceApps'
import { settingLocked } from '../services/graphQLDeviceSettings'
import { ExpandIcon } from './ExpandIcon'

const keys = ['screen_permission', 'screen_viewer_access', 'screen_api_role', 'screen_device_access']
export const hasScreenAccess = (settings: Setting[]) =>
  keys.every(name => settings.some(s => s.name === name && s.type === 'choice' && !s.deprecated))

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
  row: (setting: Setting, change?: (value: string) => void) => React.ReactNode
  disabled: boolean
  save: (settings: Record<string, string>) => void
}

export const ScreenAccessSettings: React.FC<Props> = ({ settings, row, disabled, save }) => {
  const { t } = useTranslation()
  const fields = new Map(settings.map(s => [s.name, s]))
  const current = (s: Setting) => s.choices?.find(c => c.value === s.control)?.value ?? s.value
  const off = t('screenAccess.off', 'Off')
  const roles = {
    view: t('screenAccess.viewRole', 'View'),
    guide: t('screenAccess.guideRole', 'Guide'),
    control: t('screenAccess.controlRole', 'Control'),
    disabled: off,
  }
  const group = (name: string, title: string, labels: Record<string, string>, help?: string) => {
    const s = fields.get(name)!
    const choices =
      s.choices?.map(c => ({ ...c, label: Object.hasOwn(labels, c.value) ? labels[c.value] : c.label })) ?? []
    // The stored opt-in permits device-only access. Its inverse is the user requirement.
    if (name === 'screen_device_access')
      choices.sort((a, b) => Number(a.value !== 'disabled') - Number(b.value !== 'disabled'))
    const summary = choices.find(c => c.value === current(s))?.label ?? ''
    const update = (next: string) => {
      if (!disabled && !settingLocked(s) && next !== current(s) && choices.some(c => c.value === next)) {
        save({ [name]: next })
      }
    }
    return (
      <Group title={title} summary={summary}>
        {row({ ...s, label: title, help: help ?? s.help, choices }, update)}
      </Group>
    )
  }
  const login =
    current(fields.get('screen_permission')!) === 'never' && current(fields.get('screen_viewer_access')!) === 'control'
  const viewerHelp = [
    t(
      'screenAccess.viewerHelp',
      'View lets people watch the screen. Guide adds pointing and drawing. Control adds keyboard and mouse input.'
    ),
    login &&
      t(
        'screenAccess.scope',
        'Authorized viewers can reach supported sign-in and lock screens. They still need the computer’s credentials.'
      ),
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <>
      {group(
        'screen_permission',
        t('screenAccess.permission', 'Require permission'),
        {
          always: t('screenAccess.always', 'Always'),
          control: t('screenAccess.onlyControl', 'Only for control'),
          never: t('screenAccess.never', 'Never'),
        },
        t(
          'screenAccess.shared',
          'Applies to viewers, apps, scripts and linked devices. Only for control lets them view or guide without asking.'
        )
      )}
      {group('screen_viewer_access', t('screenAccess.limits', 'Viewer access'), roles, viewerHelp)}
      {group(
        'screen_api_role',
        t('screenAccess.api', 'API Access'),
        roles,
        t('screenAccess.apiHelp', 'Sets the most that authorized apps and MCP clients can do.')
      )}
      {group(
        'screen_device_access',
        t('screenAccess.requireUser', 'Require user'),
        {
          disabled: t('screenAccess.on', 'On'),
          enabled: off,
        },
        t(
          'screenAccess.requireUserHelp',
          'On requires a signed-in Remote.It user. Off also allows authorized linked devices. The same approval rule applies.'
        )
      )}
      {settings.filter(s => !keys.includes(s.name)).map(s => row(s))}
    </>
  )
}
