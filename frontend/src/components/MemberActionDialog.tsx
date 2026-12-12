import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Checkbox, FormControlLabel, List, ListItem, ListItemText, TextField, Typography } from '@mui/material'
import {
  DeviceActionEffect,
  LocationMember,
  graphQLActionEffects,
  graphQLMemberAction,
  graphQLRemoveLocationDevice,
  isRefused,
} from '../services/graphQLLocations'
import { MEMBER_ACTION, PlainAction, actionLabel, effectLines } from '../helpers/memberWords'
import { useDeviceSessions } from '../hooks/useDeviceSessions'
import { useLetIn } from '../hooks/useAccountLocked'
import { LoadingMessage } from './LoadingMessage'
import { Confirm } from './Confirm'
import { Notice } from './Notice'

export const DEFAULT_MAX_WAIT = 60
const MAX_WAIT = 7 * 24 * 60

type Props = {
  open: boolean
  device: { id: string; name: string }
  action: PlainAction
  locationName?: string // in its title, where the page knows it
  onClose: () => void
  // The member after, or null once it left its location.
  onDone: (member: LocationMember | null) => void
}

/* An action on a device in the location it serves (graphql-api docs/LOCATIONS.md §1 rule 16: one state, whichever roles
   it serves): what it would do to each role is read first and said (Device.actionEffects), and only then is it taken. A
   pause says how long it waits for open connections. Stop now with connections open is refused unless they are ended,
   asked for here, the effects read again forced. Removing a member in service that serves others is refused unless it is
   taken out of service first, asked for here too. Any other refusal is graphql's, said as it stands, and nothing is done. */
export const MemberActionDialog: React.FC<Props> = ({ open, device, action, locationName, onClose, onDone }) => {
  const { t } = useTranslation()
  const [effects, setEffects] = useState<DeviceActionEffect[] | 'ERROR'>()
  const [force, setForce] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [maxWait, setMaxWait] = useState(String(DEFAULT_MAX_WAIT))
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string>()
  const deviceAction = MEMBER_ACTION[action]
  const letIn = useLetIn()

  useEffect(() => {
    if (!open) return
    let live = true
    setEffects(undefined)
    setRefusal(undefined)
    graphQLActionEffects(device.id, deviceAction, force).then(
      read => live && setEffects(Array.isArray(read) ? read : 'ERROR')
    )
    return () => {
      live = false
    }
  }, [open, device.id, deviceAction, force, letIn])

  useEffect(() => {
    if (open) {
      setForce(false)
      setConfirm(false)
      setMaxWait(String(DEFAULT_MAX_WAIT))
    }
  }, [open])

  const wait = Number(maxWait)
  const waitValid = action !== 'PAUSE' || (Number.isInteger(wait) && wait >= 1 && wait <= MAX_WAIT)
  const refused = Array.isArray(effects) && effects.some(effect => effect.refusal)
  // Stop now refused for what is open through it may end it, the person choosing: any refusal left then stands.
  const forcible = action === 'STOP' && Array.isArray(effects) && (force || refused)
  // Remove refused for a member in service that serves others may take it out of service first.
  const confirmable = action === 'REMOVE' && refused
  const blocked = refused && !(confirmable && confirm)

  const act = async () => {
    setBusy(true)
    const result =
      action === 'REMOVE'
        ? await graphQLRemoveLocationDevice(device.id, confirm || undefined)
        : await graphQLMemberAction(device.id, deviceAction as 'DRAIN' | 'UNDRAIN' | 'RETIRE', {
            maxWaitMinutes: action === 'PAUSE' ? wait : undefined,
            force,
          })
    setBusy(false)
    if (isRefused(result)) return setRefusal(result.reason || t('memberAction.failed', 'It wasn’t done. Try again.'))
    onDone(result === true ? null : (result as LocationMember))
    onClose()
  }

  return (
    <Confirm
      open={open}
      maxWidth="sm"
      title={actionTitle(t, action, device.name, locationName)}
      action={actionLabel(t, action)}
      color={action === 'RESUME' || action === 'APPROVE' || action === 'PAUSE' ? 'primary' : 'error'}
      disabled={busy || !Array.isArray(effects) || blocked || !waitValid}
      onConfirm={act}
      onDeny={onClose}
    >
      <Typography variant="body2" gutterBottom data-lead>
        {actionLead(t, action, device.name)}
      </Typography>
      {effects === undefined ? (
        <LoadingMessage />
      ) : effects === 'ERROR' ? (
        <Notice severity="error" fullWidth>
          {t('memberAction.effectsFailed', 'Couldn’t read what this would do, so nothing was done. Try again.')}
        </Notice>
      ) : !effects.length ? (
        // A member of a location with both roles off: it serves no one there, so the action changes nothing else.
        <Typography variant="body2" data-no-roles>
          {t('memberAction.noRoles', 'Its location has no role on, so nothing else changes.')}
        </Typography>
      ) : (
        <EffectList effects={effects} />
      )}
      {forcible && (
        <FormControlLabel
          control={<Checkbox checked={force} onChange={event => setForce(event.target.checked)} data-force />}
          label={t('memberAction.force', 'End open connections now')}
        />
      )}
      {confirmable && (
        <FormControlLabel
          control={<Checkbox checked={confirm} onChange={event => setConfirm(event.target.checked)} data-confirm-out />}
          label={t('memberAction.outFirst', 'Take it out of service first')}
        />
      )}
      {action === 'PAUSE' && (
        <TextField
          variant="filled"
          type="number"
          label={t('memberAction.maxWait', 'Wait for open connections (minutes)')}
          value={maxWait}
          error={!waitValid}
          helperText={
            waitValid
              ? undefined
              : t('memberAction.maxWaitInvalid', 'Enter a whole number of minutes, from 1 to 10080.')
          }
          onChange={event => setMaxWait(event.target.value)}
          fullWidth
          sx={{ marginTop: 2 }}
        />
      )}
      {refusal && (
        <Notice severity="error" fullWidth gutterTop>
          {refusal}
        </Notice>
      )}
    </Confirm>
  )
}

// What an action does to each role of the device's location: a line for each, its refusal standing out.
export const EffectList: React.FC<{ effects: DeviceActionEffect[] }> = ({ effects }) => {
  const { t } = useTranslation()
  return (
    <List dense disablePadding data-effects>
      {effects.map(effect => {
        const [first, ...rest] = effectLines(t, effect)
        return (
          <ListItem key={`${effect.kind}:${effect.id}`} disableGutters data-effect={effect.kind}>
            <ListItemText
              primary={first}
              primaryTypographyProps={{ fontWeight: 500 }}
              secondary={rest.join(' ')}
              secondaryTypographyProps={{ color: effect.refusal ? 'error' : undefined }}
            />
          </ListItem>
        )
      })}
    </List>
  )
}

/* What deleting a device, or deleting it permanently, does to the location it serves, in their own confirmations:
   nothing where it serves none, or device sessions are off. A deleted device keeps its place there, serving nothing
   while it is disabled. */
export const DeviceLocationEffects: React.FC<{ deviceId: string; action: 'DELETE' | 'DECOMMISSION' }> = ({
  deviceId,
  action,
}) => {
  const { t } = useTranslation()
  const deviceSessions = useDeviceSessions()
  const [effects, setEffects] = useState<DeviceActionEffect[]>([])
  const letIn = useLetIn()

  useEffect(() => {
    if (!deviceSessions) return
    let live = true
    graphQLActionEffects(deviceId, action).then(read => live && setEffects(Array.isArray(read) ? read : []))
    return () => {
      live = false
    }
  }, [deviceSessions, deviceId, action, letIn])

  if (!effects.length) return null
  return (
    <>
      <Typography variant="body2" marginTop={2} data-location-effects>
        {t('memberAction.serves', 'This device serves {{name}}. Here is what changes there.', {
          name: effects[0].name,
        })}
      </Typography>
      <EffectList effects={effects} />
    </>
  )
}

function actionLead(t: TFunction, action: PlainAction, device: string): string {
  return {
    PAUSE: t('memberAction.pauseLead', '{{device}} stops taking new traffic. Open connections finish first.', {
      device,
    }),
    RESUME: t('memberAction.resumeLead', '{{device}} starts carrying traffic again.', { device }),
    APPROVE: t('memberAction.approveLead', '{{device}} starts carrying traffic.', { device }),
    STOP: t('memberAction.stopLead', '{{device}} stops now.', { device }),
    REMOVE: t('memberAction.removeLead', '{{device}} stops carrying traffic and leaves the location.', { device }),
  }[action]
}

function actionTitle(t: TFunction, action: PlainAction, device: string, name?: string): string {
  if (name)
    return {
      PAUSE: t('memberAction.pauseIn', 'Pause {{device}} in {{name}}?', { device, name }),
      RESUME: t('memberAction.resumeIn', 'Resume {{device}} in {{name}}?', { device, name }),
      APPROVE: t('memberAction.approveIn', 'Turn on {{device}} in {{name}}?', { device, name }),
      STOP: t('memberAction.stopIn', 'Stop {{device}} now in {{name}}?', { device, name }),
      REMOVE: t('memberAction.removeFrom', 'Remove {{device}} from {{name}}?', { device, name }),
    }[action]
  return {
    PAUSE: t('memberAction.pauseTitle', 'Pause {{device}}?', { device }),
    RESUME: t('memberAction.resumeTitle', 'Resume {{device}}?', { device }),
    APPROVE: t('memberAction.approveTitle', 'Turn on {{device}}?', { device }),
    STOP: t('memberAction.stopTitle', 'Stop {{device}} now?', { device }),
    REMOVE: t('memberAction.removeTitle', 'Remove {{device}} from its location?', { device }),
  }[action]
}
