import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Box, ListItem, ListItemIcon } from '@mui/material'
import { dispatch } from '../store'
import { graphQLDeviceProtect, ProtectInfo } from '../services/graphQLDeviceProtect'
import {
  DeviceExitError,
  DeviceRoute,
  Location,
  LocationExit,
  graphQLDeviceRoute,
  graphQLOfferedLocations,
  graphQLSetDeviceRoute,
  isRefused,
} from '../services/graphQLLocations'
import { DeviceSetting } from '../services/graphQLDeviceSettings'
import { servingLine } from '../helpers/exitServingHelper'
import { useDeviceSettings } from '../hooks/useDeviceSettings'
import { settingNote } from './DeviceSettingRow'
import { ListItemSetting } from './ListItemSetting'
import { Notice } from './Notice'
import { SelectSetting } from './SelectSetting'
import { TransferUsageHintText, useTransferUsageHint } from './TransferUsage'
import { useAccountLocked } from '../hooks/useAccountLocked'
import { exitCarried } from '../helpers/locationWords'

/* Route through (graphql-api docs/LOCATIONS.md §3.1, Device.route), one control as the device's own app and its menu
   show it: Off, or one of the locations whose exit the device may go out through (locations(deviceId): never the one
   it serves), each named by why it is offered and its devices counted (LocationExit.serving). Choosing one routes all
   of the device's traffic through its exit (setDeviceRoute(location)); Off stops (setDeviceRoute(none)), the route
   kept by the device for next time. Underneath they are the device's `exit` and `protect` settings, the machine's: who
   set them — in Remote.It, on the machine by a signed-in person (ending at their sign-out), or by its administrator —
   and what its administrator holds (its policy: the route kept local, none allowed, some allowed, one pinned; the
   protect setting's control) are said under it, as the menu says them. Only someone who manages the device changes
   it; anyone else sees it read-only, and why. With none of its location's members carrying its traffic the route is
   dormant: traffic goes its usual way until one does. Where the exit is not working on the device (route.error: its
   routes could not be set there) the line says so, in the device's words. A refusal is graphql's, shown as it is.
   Remote.It's locations are the only ones charged. Device sessions only; nothing shows where the API lacks them. */
export const DeviceExitChoice: React.FC<{ device: IDevice }> = ({ device }) => {
  const { t } = useTranslation()
  const [route, setRoute] = useState<DeviceRoute | null>()
  const [offered, setOffered] = useState<OfferedLocation[]>([])
  const [protect, setProtect] = useState<ProtectInfo | null>(null)
  const [saving, setSaving] = useState(false)
  const [refusal, setRefusal] = useState<string>()
  const manage = device.permissions.includes('MANAGE')
  const settings = useDeviceSettings(device.id)
  const protectSetting = settings.setting('protect')
  const locked = useAccountLocked(device.accountId)

  // Only the last read asked for lands: one made while the account was locked may answer after it was let in.
  const reads = useRef(0)
  const load = useCallback(async () => {
    const read = ++reads.current
    const answer = await graphQLDeviceRoute(device.id)
    if (read !== reads.current) return
    setRoute(answer && typeof answer === 'object' ? answer : null)
    if (!answer || typeof answer !== 'object') return
    const [forDevice, kept] = await Promise.all([graphQLOfferedLocations(device.id), graphQLDeviceProtect(device.id)])
    if (read !== reads.current) return
    // A location whose exit is off is no route: only its proxy server is offered.
    setOffered(Array.isArray(forDevice) ? forDevice.filter(each => each.exit) : [])
    setProtect(kept && typeof kept === 'object' ? kept : null)
  }, [device.id])

  useEffect(() => {
    load()
  }, [load, locked])

  const state = route ? protectState(route, protect, offered, manage) : null
  // Charged as the stage's where the location keeps the stage's policy, whoever owns it.
  const policyOf = (id?: string | null) =>
    state?.location?.id === id ? state?.location?.settings.policy : offered.find(each => each.id === id)?.settings?.policy
  const charged = manage && policyOf(state?.location?.id ?? state?.route) === 'STAGE'
  // The device's own exit traffic is charged to its account, the owner's, not to whoever views it.
  const usage = useTransferUsageHint(device.owner?.id, 'exit', !!charged && !!state?.on)

  if (!route || !state) return null
  const { on, routeName } = state

  // The machine's administrator holds over Remote.It (device-package docs/menu-app.md §3): the route kept local or
  // pinned, the protect setting's own control — read-only here. With no exit allowed, Off is still everyone's.
  const policy = policyLine(t, route)
  const held =
    protectLocked(protectSetting) || route.policy === 'local' || !!route.pinned || (route.policy === 'never' && !on)
  const onlyOff = route.policy === 'never'
  const failing = on ? exitErrorLine(t, route.error) : null

  const current = on ? state.route ?? '' : ''
  const choose = async (location: string) => {
    if (location === current || saving || !manage) return
    setSaving(true)
    const answer = await graphQLSetDeviceRoute(device.id, location || null)
    const refused = isRefused(answer)
    setRefusal(
      refused ? answer.reason || t('deviceExit.notChosen', 'Couldn’t change Route through. Try again.') : undefined
    )
    await Promise.all([load(), settings.reload()])
    // The device list marks a device routed through a location (DeviceName): read the device again for it.
    if (!refused) dispatch.devices.fetchSingleFull({ id: device.id, accountId: device.accountId, silent: true })
    setSaving(false)
  }

  const choices: ISelect[] = [
    { key: '', name: t('deviceExit.off', 'Off') },
    ...offered.map(each => {
      const choice = choiceOf(t, route, each)
      return onlyOff ? { ...choice, disabled: true } : choice
    }),
  ]
  if (state.route && !offered.some(each => each.id === state.route))
    choices.push({
      key: state.route,
      name: state.dormant
        ? t('deviceExit.choiceDormant', '{{exit}} · no device available', { exit: routeName })
        : routeName!,
      description: (!state.dormant && servingLine(t, state.location?.exit?.serving)) || undefined,
      disabled: onlyOff,
    })

  const lines = [
    statusLine(t, state, route.through?.name ?? undefined, failing),
    failing?.words,
    !manage ? t('deviceExit.readOnly', 'Only someone who manages this device can change Route through.') : null,
    !offered.length && !state.route
      ? t('deviceRoute.noLocations', 'No locations for this device to route through yet.')
      : null,
    on ? chosenLine(t, route) : null,
    lentLine(t, route),
    settingNote(t, protectSetting),
    protectLocked(protectSetting) ? undefined : protectPolicyLine(t, route),
  ].filter(Boolean) as string[]

  return (
    <>
      <SelectSetting
        icon="route"
        label={t('deviceExit.route', 'Route through')}
        value={current}
        values={choices}
        disabled={!manage || saving || held}
        helpMessage={t(
          'deviceExit.routeHint',
          'Sends all of this device’s internet traffic through the exit you choose. If the exit can’t be reached, traffic stops.'
        )}
        helperText={
          <>
            {lines.map((line, index) => (
              <Box
                component="span"
                display="block"
                key={line}
                data-route-status={index === 0 ? '' : undefined}
                sx={
                  index === 0 && failing
                    ? { color: `${failing.color === 'danger' ? 'error' : 'warning'}.main` }
                    : undefined
                }
              >
                {line}
              </Box>
            ))}
          </>
        }
        onChange={choose}
      />
      {refusal && (
        <ListItem dense>
          <Notice severity="error" fullWidth onClose={() => setRefusal(undefined)}>
            {refusal}
          </Notice>
        </ListItem>
      )}
      {usage && (
        <ListItem dense>
          <ListItemIcon />
          <TransferUsageHintText hint={usage} />
        </ListItem>
      )}
      {policy && <ListItemSetting icon="lock" label={policy.label} subLabel={policy.hint} />}
    </>
  )
}

// A location offered to route through, as the picker reads it: why it is offered is its exit's (reasons).
export type OfferedLocation = Pick<Location, 'id' | 'name' | 'remoteit' | 'owner'> & {
  settings?: Pick<Location['settings'], 'policy'>
  exit: Pick<LocationExit, 'reasons' | 'serving'> | null
}

// Protect and its route as the section shows them. On: graphql's route in use (route.location, while Protect is on) —
// read only by someone who manages the device, so anyone else is shown the device's own word (about.protect). The
// route: the location in use, else the one kept while off (about.protect.route), named by the device, the locations
// offered, or its id. Dormant: none of its location's members carries its traffic.
export type ProtectState = {
  on: boolean
  location: DeviceRoute['location']
  route: string | null
  routeName: string | null
  dormant: boolean
  carried: boolean // the location in use has a member taking its exit's traffic now
}

export function protectState(
  route: Pick<DeviceRoute, 'location' | 'dormant' | 'through'>,
  protect: ProtectInfo | null,
  offered: Pick<OfferedLocation, 'id' | 'name'>[],
  manage: boolean
): ProtectState {
  const location = route.location
  const on = !!location || (!manage && protect?.on === true)
  const id = location?.id ?? protect?.route ?? null
  const routeName = location?.name ?? (protect?.routeName || offered.find(each => each.id === id)?.name || id)
  return {
    on,
    location,
    route: id,
    routeName,
    dormant: route.dormant,
    carried: location ? exitCarried(location.exit) || !!route.through : true,
  }
}

// Route through's state, as the menu says it: off; on through the location (and the device of it in use); on but
// waiting — dormant, or none of its devices taking its traffic; or not working on the device (exitErrorLine).
export function statusLine(
  t: T,
  state: ProtectState,
  through: string | undefined,
  failing: ReturnType<typeof exitErrorLine>
): string {
  const exit = state.routeName
  if (failing) return failing.label
  if (!state.on) return t('deviceExit.statusOff', 'Off. Traffic goes out directly.')
  if (state.dormant)
    return t(
      'deviceExit.statusDormant',
      'Waiting for exit. {{exit}} has no device available, so traffic goes out directly.',
      {
        exit,
      }
    )
  if (!state.carried)
    return t('deviceExit.statusWaiting', 'Waiting for exit. Traffic is blocked until a device of {{exit}} takes it.', {
      exit,
    })
  if (through)
    return t('deviceExit.statusThrough', 'All traffic goes through {{exit}} (device {{device}}).', {
      exit,
      device: through,
    })
  return t('deviceExit.statusOn', 'All traffic goes through {{exit}}.', { exit })
}

// The protect setting held by the machine's administrator (its control: kept local, or held on or off): read-only here.
export const protectLocked = (setting?: DeviceSetting) =>
  setting?.control === 'local' || setting?.control === 'on' || setting?.control === 'off'

// Why Route through is not Remote.It's to change where the protect setting's control does not say: the route's policy —
// kept local, or pinned (the menu's "Set by this machine's administrator").
export function protectPolicyLine(t: T, route: Pick<DeviceRoute, 'policy' | 'pinned'>): string | undefined {
  if (route.policy === 'local')
    return t('deviceExit.protectPolicyLocal', 'Set on the device only. Its administrator keeps the exit local.')
  if (route.pinned) return t('deviceExit.protectPinned', 'Set by this device’s administrator')
  return undefined
}

type T = TFunction

// The exit not working on the device, by its report: its routes could not be set — its traffic going out directly
// (routes-failed: not protected, the danger colour) or held by the kill switch (routes-held: blocked, a warning) —, as
// connectd's menu says it ("Exit's routes not set — traffic goes out directly"), with the device's own words under it.
// A code from a newer daemon is said as not working, in its words. None while it works.
export function exitErrorLine(
  t: T,
  error: DeviceExitError | null | undefined
): { label: string; words: string | undefined; color: 'danger' | 'warning' } | null {
  if (!error) return null
  const words = error.message && error.message !== error.code ? error.message : undefined
  if (error.code === 'routes-held')
    return {
      label: t('deviceExit.errorHeld', 'Exit not working on this device. Traffic is blocked.'),
      words,
      color: 'warning',
    }
  if (error.code === 'routes-failed')
    return {
      label: t('deviceExit.errorFailed', 'Exit not working on this device. Traffic goes out directly.'),
      words,
      color: 'danger',
    }
  return {
    label: t('deviceExit.error', 'Exit not working on this device'),
    words: error.message || error.code,
    color: 'danger',
  }
}

// A location offered, as the list shows it: named by why it is offered, its exit's devices counted under it, and —
// where the machine's administrator allows only some locations — one not among them there, not chosen (graphql would
// refuse it).
export function choiceOf(t: T, route: Pick<DeviceRoute, 'allowed'> | null, location: OfferedLocation): ISelect {
  const allowed = !route?.allowed || route.allowed.some(each => each.id === location.id)
  return {
    key: location.id,
    name: choiceName(t, location),
    description: allowed
      ? servingLine(t, location.exit?.serving) ?? undefined
      : t('deviceExit.notAllowed', 'Not allowed by this device’s administrator'),
    disabled: !allowed,
  }
}

// A location offered for the device, named by why its exit is offered (LocationReason): Remote.It's and your own by
// name; one shared with you or reached by your role by whose it is; one its networks alone give it, so. With no
// reasons said, by whose it is.
export function choiceName(t: T, location: Omit<OfferedLocation, 'id'>): string {
  const reasons = location.exit?.reasons ?? []
  const whose = location.owner?.email
    ? t('deviceExit.whose', '{{exit}} · {{email}}’s', { exit: location.name, email: location.owner.email })
    : location.name
  if (location.remoteit || reasons.includes('OWN') || reasons.includes('PLAN')) return location.name
  if (reasons.includes('SHARED') || reasons.includes('ROLE')) return whose
  if (reasons.includes('NETWORK'))
    return t('deviceExit.byNetwork', '{{exit}} · chosen by a network', { exit: location.name })
  return whose
}

type Chooser = Pick<
  DeviceRoute,
  'setOnDevice' | 'setOnDeviceBy' | 'setOnDeviceSignedIn' | 'setOnDeviceAdmin' | 'setBy' | 'location' | 'throughPerson'
>

// Who chose the route in force: a person signed in on the device, whose choice ends at their sign-out; someone else on
// it — its administrator, or a daemon from before sign-ins per account — by their OS user, when the device said; or a
// person in the portal.
export function chosenLine(t: T, route: Chooser | null): string | null {
  if (!route) return null
  if (route.setOnDevice) {
    const signedIn = route.setOnDeviceSignedIn
    const name = signedIn?.email || signedIn?.id
    if (name)
      return t('deviceExit.setOnComputerBy', 'Set on the device by {{name}}, until {{name}} signs out', {
        name,
      })
    if (route.setOnDeviceBy)
      return t('deviceExit.setOnDeviceBy', 'Set on the device by {{name}}', { name: route.setOnDeviceBy })
    return route.setOnDeviceAdmin
      ? t('deviceExit.setOnDeviceAdmin', 'Set on the device by its administrator')
      : t('deviceExit.setOnDevice', 'Set on the device')
  }
  if (route.setBy?.email)
    return t('deviceExit.setInPortalBy', 'Set in Remote.It by {{name}}', { name: route.setBy.email })
  return null
}

// A location the device could not use as itself, gone through on a person's own access to it: lent to the whole
// machine, every account's traffic through it.
export function lentLine(t: T, route: Chooser | null): string | null {
  const location = route?.location
  const person = route?.throughPerson
  if (!location || !person) return null
  return t('deviceExit.lent', 'The whole device goes through {{exit}}, {{name}}’s exit', {
    name: person.email || person.id,
    exit: location.name,
  })
}

// What the machine's administrator decided of its route on the device, if anything.
export function policyLine(
  t: T,
  route: Pick<DeviceRoute, 'policy' | 'pinned' | 'allowed'> | null
): { label: string; hint?: string } | null {
  if (!route) return null
  if (route.policy === 'never')
    return {
      label: t('deviceExit.policyNever', 'This device’s administrator allows no exit'),
      hint: t('deviceExit.policyHint', 'Set on the device: sudo remoteit-device policy'),
    }
  if (route.policy === 'local')
    return {
      label: t('deviceExit.policyLocal', 'This device’s administrator keeps the exit local'),
      hint: t('deviceExit.policyLocalHint', 'The exit is chosen on the device only. Remote.It can’t change it.'),
    }
  if (route.pinned)
    return {
      label: t('deviceRoute.policyPinned', 'Fixed by this device’s administrator to {{location}}', {
        location: route.pinned.name,
      }),
      hint: t('deviceExit.policyPinnedHint', 'The fixed exit holds over any chosen here.'),
    }
  if (route.allowed)
    return {
      label: t('deviceExit.policyAllowed', 'This device’s administrator allows only some exits'),
      hint: route.allowed.length
        ? route.allowed.map(each => each.name).join(', ')
        : t('deviceExit.policyAllowedNone', 'None is allowed'),
    }
  return null
}
