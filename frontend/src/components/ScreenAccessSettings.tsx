import React, { useState } from 'react'
import { Box, Button, ButtonBase, TextField, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import type { DeviceAppSetting as Setting } from '../services/graphQLDeviceApps'
import { settingLocked } from '../services/graphQLDeviceSettings'
import { appSettingNote } from './DeviceAppSetting'
import { ExpandIcon } from './ExpandIcon'

// The two menus describe one viewer policy. Save its underlying fields together.
const viewerKeys = ['viewer_access', 'viewer_consent', 'viewer_view', 'viewer_control']
export const hasScreenAccess = (settings: Setting[]) =>
  viewerKeys.every(key => settings.some(s => s.name === 'screen_' + key && s.type === 'choice' && !s.deprecated))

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
  const fields = new Map(settings.filter(s => s.type === 'choice' && !s.deprecated).map(s => [s.name, s]))
  // The Apps manifest retains a published synonym, not a second permission.
  const access = fields.get('screen_api_access')
  if (access?.choices?.some(c => c.value === 'control')) {
    fields.set(access.name, {
      ...access,
      choices: access.choices.filter(c => c.value !== 'guide-control'),
      value: access.value === 'guide-control' ? 'control' : access.value,
      control: access.control === 'guide-control' ? 'control' : access.control,
    })
  }
  const field = (key: string) => fields.get('screen_' + key)
  const value = (key: string) => {
    const s = field(key)
    return s?.choices?.find(c => c.value === s.control)?.value ?? s?.value
  }
  const off = t('screenAccess.off', 'Off')
  const words: Record<string, string> = {
    disabled: off,
    enabled: t('screenAccess.on', 'On'),
    view: t('screenAccess.viewRole', 'View'),
    guide: t('screenAccess.guideRole', 'Guide'),
    control: t('screenAccess.controlRole', 'Control'),
    attended: t('screenAccess.required', 'Permission required'),
    unattended: t('screenAccess.notRequired', 'No local approval needed'),
  }
  const display = (key: string) => {
    const v = value(key)
    return Object.hasOwn(words, v) ? words[v] : field(key)?.choices?.find(c => c.value === v)?.label ?? String(v ?? '')
  }
  const used = new Set<string>()
  const show = (
    key: string,
    label: string,
    help?: string,
    choices: Record<string, string> = {},
    change?: (value: string) => void
  ) => {
    const s = field(key)
    if (!s) return null
    used.add(s.name)
    return row(
      {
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
      },
      change
    )
  }
  const viewerFields = viewerKeys.map(key => field(key)!)
  viewerFields.forEach(s => used.add(s.name))
  const role = value('viewer_access')
  const consent = value('viewer_consent')
  const view = value('viewer_view') === 'inherit' ? consent : value('viewer_view')
  const control = value('viewer_control')
  const permission = view === 'attended' ? 'always' : role === 'control' && control === 'attended' ? 'control' : 'never'
  const [draft, setDraft] = useState<{ role: string; permission: string }>()
  const selected = draft ?? { role, permission }
  const full = selected.role === 'control'
  const active = selected.role !== 'disabled'
  const locked = viewerFields.find(settingLocked)
  const readOnly = disabled || !!locked
  const always = selected.permission === 'always'
  const desired: Record<string, string> = {
    screen_viewer_access: selected.role,
    screen_viewer_consent: always ? 'attended' : 'unattended',
    screen_viewer_view: 'inherit',
    screen_viewer_control: !full ? 'disabled' : selected.permission === 'never' ? 'unattended' : 'attended',
  }
  const changed = viewerFields.filter(s => desired[s.name] !== s.value)
  const supported = changed.every(s => s.choices?.some(c => c.value === desired[s.name]))
  const level = t('screenAccess.limits', 'Viewer access')
  const rule = t('screenAccess.permission', 'Require permission')
  const viewer = (
    <Box component="li" sx={{ listStyle: 'none', ml: 1, display: 'grid', gap: 2, py: 1 }}>
      <TextField
        select
        fullWidth
        variant="standard"
        label={level}
        value={selected.role}
        SelectProps={{ native: true }}
        inputProps={{ 'aria-label': level, 'data-viewer-level': true }}
        disabled={readOnly}
        onChange={e => {
          const next = e.target.value
          // Raising the role never silently grants unattended input.
          const nextRule = !active
            ? 'always'
            : next === 'control' && selected.permission === 'never'
            ? 'control'
            : selected.permission === 'control' && next !== 'control'
            ? 'never'
            : selected.permission
          setDraft({ role: next, permission: nextRule })
        }}
      >
        {!active && (
          <option value="disabled" disabled>
            {off}
          </option>
        )}
        {['view', 'guide', 'control']
          .filter(v => field('viewer_access')?.choices?.some(c => c.value === v))
          .map(v => (
            <option key={v} value={v}>
              {words[v]}
            </option>
          ))}
      </TextField>
      {active && (
        <TextField
          select
          fullWidth
          variant="standard"
          label={rule}
          value={selected.permission}
          SelectProps={{ native: true }}
          inputProps={{ 'aria-label': rule, 'data-viewer-rule': true }}
          disabled={readOnly}
          onChange={e => setDraft({ ...selected, permission: e.target.value })}
        >
          <option value="always">{t('screenAccess.always', 'Always')}</option>
          {full && <option value="control">{t('screenAccess.onlyControl', 'Only for control')}</option>}
          <option value="never">{t('screenAccess.never', 'Never')}</option>
        </TextField>
      )}
      {full && selected.permission === 'never' && (
        <Typography variant="body2" color="textSecondary">
          {t(
            'screenAccess.scope',
            'Authorized viewers can reach supported sign-in and lock screens. They still need the computer’s credentials.'
          )}
        </Typography>
      )}
      {locked && <Typography variant="caption">{appSettingNote(t, locked)}</Typography>}
      {draft && !supported && (
        <Typography color="error">
          {t('screenAccess.unsupported', 'This device does not support that combination.')}
        </Typography>
      )}
      {draft && (
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button
            variant="contained"
            size="small"
            data-viewer-save
            disabled={readOnly || !changed.length || !supported}
            onClick={() => save(Object.fromEntries(changed.map(s => [s.name, desired[s.name]])))}
          >
            {t('screenAccess.save', 'Save changes')}
          </Button>
          <Button size="small" disabled={disabled} onClick={() => setDraft(undefined)}>
            {t('screenAccess.cancel', 'Cancel')}
          </Button>
        </Box>
      )}
    </Box>
  )
  const apiRole = value('api_access')
  const input = field('api_control')
  // Solo checks the role and input rule together. Never inherit unattended
  // input on promotion or leave input enabled on a downgrade.
  const apiChange = (key: string, next: string) => {
    const patch: Record<string, string> = { ['screen_' + key]: next }
    const rule = key === 'api_access' ? (next === 'control' ? 'attended' : 'disabled') : 'attended'
    if (input && value('api_control') !== rule) patch[input.name] = rule
    save(patch)
  }
  const canSetInput = (rule: string) =>
    input && (value('api_control') === rule || (!settingLocked(input) && input.choices?.some(c => c.value === rule)))
  const apiAccess = field('api_access')
  if (apiAccess && input) {
    fields.set(apiAccess.name, {
      ...apiAccess,
      choices:
        apiAccess.choices?.filter(
          c => c.value === apiRole || canSetInput(c.value === 'control' ? 'attended' : 'disabled')
        ) ?? null,
    })
  }
  const unattendedInput = apiRole === 'control' && value('api_control') === 'unattended'
  const base = field('api_consent')
  if (base && unattendedInput && !canSetInput('attended')) {
    fields.set(base.name, { ...base, choices: base.choices?.filter(c => c.value === value('api_consent')) ?? null })
  }
  if (input && apiRole === 'control') {
    fields.set(input.name, {
      ...input,
      choices:
        input.choices?.filter(
          c =>
            c.value === value('api_control') ||
            c.value === 'attended' ||
            (c.value === 'unattended' && value('api_consent') === 'unattended')
        ) ?? null,
    })
  }
  const api = apiAccess && (
    <>
      {show(
        'api_access',
        t('screenAccess.apiLevel', 'API permissions'),
        t('screenAccess.apiSeparate', 'These rules apply to authorized apps and scripts, not people using ScreenView.'),
        {},
        next => apiChange('api_access', next)
      )}
      {apiRole !== 'disabled' && (
        <>
          {show(
            'api_consent',
            t('screenAccess.default', 'Default approval'),
            undefined,
            {},
            unattendedInput ? next => apiChange('api_consent', next) : undefined
          )}
          {(apiRole === 'control' || value('api_control') !== 'disabled') &&
            show(
              'api_control',
              t('screenAccess.input', 'Keyboard and mouse'),
              apiRole !== 'control'
                ? t('screenAccess.inputOff', 'Turn this off for View or Guide.')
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
            t('screenAccess.guideRole', 'Guide'),
            t('screenAccess.guideView', 'Guide also requires permission to view the screen.'),
            { inherit: t('screenAccess.follow', 'Use default ({{rule}})', { rule: display('api_consent') }) }
          )}
        </>
      )}
    </>
  )
  if (api)
    for (const key of ['api_consent', 'api_control', 'api_view', 'api_guide']) {
      const s = field(key)
      if (s) used.add(s.name)
    }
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
      {(api || device) && (
        <Typography component="li" variant="subtitle2" sx={{ listStyle: 'none', ml: 1, mt: 2 }}>
          {t('screenAccess.advanced', 'Advanced')}
        </Typography>
      )}
      {api && (
        <Group title={t('screenAccess.api', 'Apps and scripts (API)')} summary={display('api_access')}>
          {api}
        </Group>
      )}
      {device && (
        <Group title={t('screenAccess.devices', 'Linked devices')} summary={display('device_access')}>
          {device}
        </Group>
      )}
      {settings.filter(s => !used.has(s.name)).map(s => row(s))}
    </>
  )
}
