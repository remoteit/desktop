import React from 'react'
import { useTranslation } from 'react-i18next'
import { Box, ListItem, ListItemIcon, ListItemText, MenuItem, Switch, TextField } from '@mui/material'
import { Icon } from '../Icon'
import { stateLine } from '../../helpers/appsHelper'
import type { DeviceApp } from '../../services/graphQLDeviceApps'
import { DeviceSetting, DeviceStatus, ExitRef, SettingValue } from '../../services/thisDevice'

// What This device's parts share (pages/ThisDevicePage.tsx): the rows, the notes, and the words for each state.

export type T = (k: string, d: string, v?: any) => string

// The device's own settings' titles. An app's are its own (appSettings).
export const SETTING_TITLES: { [name: string]: string } = {
  subnet: 'Reach devices by name',
  exit_node: 'Exit',
  printers: 'Show remote printers',
  services: 'Share this device',
  websocket: 'Relay',
  proxy: 'Proxy',
  scripts: 'Scripts',
}

// The relay's three ways, in the menu's words (connectd's websocket values).
export const relayChoices = (t: T): { value: string; title: string; line: string }[] => [
  {
    value: 'auto',
    title: t('thisDevice.relayAuto', 'Automatic'),
    line: t('thisDevice.relayAutoLine', 'Uses the relay only when a direct connection fails'),
  },
  {
    value: 'on',
    title: t('thisDevice.relayOn', 'Always'),
    line: t('thisDevice.relayOnLine', 'For a network known to block UDP'),
  },
  {
    value: 'off',
    title: t('thisDevice.relayOff', 'Never'),
    line: t('thisDevice.relayOffLine', 'On a network that blocks UDP, this device stays offline'),
  },
]

/* An app's settings on this device, as on the device page's Apps: its on or off, named by its id — the daemon says it
   is an app's (setting.app), or the API names an app by it —, and its own settings (<app>.<name>) options of its row,
   set in under it. Their words are the API's (the device's apps, read by its UID): the app's name, and its release's
   labels; where the API does not say, their names. Its on or off is not served while the services are off where the
   app serves a service (its protocol). Nothing here names an app. */
export function appSettings(listed: DeviceSetting[], apps?: DeviceApp[] | null) {
  const app = (name: string) => apps?.find(a => a.id === name)
  const isApp = (setting: DeviceSetting) => !!setting.app || !!app(setting.name)
  // The app row an option sits under.
  const of = (setting: DeviceSetting) =>
    listed.find(parent => isApp(parent) && setting.name.startsWith(`${parent.name}.`))?.name
  const title = (setting: DeviceSetting): string | undefined => {
    const own = app(setting.name)
    if (own) return own.name
    const parent = of(setting)
    return parent ? app(parent)?.settings.find(s => `${parent}.${s.name}` === setting.name)?.label : undefined
  }
  const underServices = (setting: DeviceSetting) => !!app(setting.name)?.protocol
  return { of, title, underServices }
}
// A switch's words keep clear of the switch at the row's end, at a phone's width too.
export const SWITCH_TEXT = { paddingRight: '72px' }

// A row of text buttons: the first one's label lines up with the text of the rows above it.
export const ACTIONS_SX = { flexWrap: 'wrap', gap: 1, '& > .MuiButton-text:first-of-type': { marginLeft: -2.25 } }
// The relay's menu, at the row's end where a switch would be.
const SELECT_WIDTH = 150

/** Whether a setting's value is on: true, or {on: true}. */
export const settingOn = (value: SettingValue | { on?: boolean }): boolean | undefined => {
  if (typeof value === 'boolean') return value
  if (value && typeof value === 'object' && typeof (value as any).on === 'boolean') return (value as any).on
  return undefined
}
/** The value that turns a setting the other way: a boolean flipped, or {on} flipped with the rest kept. */
export const toggled = (value: any): any => (typeof value === 'boolean' ? !value : { ...value, on: !value.on })

// A line said under a switch or setting: why it is held, what is said of the subnet's range.
export const Note: React.FC<{ id: string; text: string; title?: string; warn?: boolean }> = ({
  id,
  text,
  title,
  warn,
}) => (
  <ListItem data-note={id}>
    <ListItemText
      secondary={text}
      title={title}
      secondaryTypographyProps={warn ? { color: 'warning.main' } : undefined}
    />
  </ListItem>
)

// The icon column's width: narrower at a phone's width, so the words keep their room.
export const ICON_COLUMN = { xs: '40px', sm: '56px' }
export const ICON_COLUMN_SX = { minWidth: { xs: ICON_COLUMN.xs, sm: ICON_COLUMN.sm } }

// A part of the main page set apart, so each of its switches reads as its own thing: a rounded box, the same on or off
// (its icon says which; Evan, 2026-10-25).
// inset: what follows the first row (notes, options, the route) lines up with its title, past the icon.
export const CARD_SX = {
  listStyle: 'none',
  padding: 0,
  marginX: { xs: 1, sm: 2 },
  marginTop: 0,
  marginBottom: 2,
  border: 1,
  borderColor: 'grayLighter.main',
  borderRadius: 2,
  overflow: 'hidden',
}

export const Card: React.FC<{ section: string; inset?: boolean; children: React.ReactNode }> = ({
  section,
  inset,
  children,
}) => (
  <Box
    component="ul"
    data-section={section}
    sx={{
      ...CARD_SX,
      ...(inset && { '& > li + li': { paddingLeft: { xs: ICON_COLUMN.xs, sm: ICON_COLUMN.sm } } }),
    }}
  >
    {children}
  </Box>
)

// A card's icon, in the row's first column: the primary color while on.
export const RowIcon: React.FC<{ name: string; on?: boolean }> = ({ name, on }) => (
  <ListItemIcon sx={ICON_COLUMN_SX}>
    <Icon name={name} size="md" color={on ? 'primary' : 'grayDark'} type={on ? 'solid' : 'regular'} fixedWidth />
  </ListItemIcon>
)

export const lockedLine = (t: T) => t('thisDevice.locked', 'Set by this computer’s administrator')

// What is said of the subnet's range, as the menu's Settings says it: off for want of a free range, a range shared with
// another network, a move within the hour (the shell says only those).
export const rangeLines = (s: DeviceStatus | undefined, t: T) => {
  const r = s?.subnet?.range
  const lines: { key: string; text: string; title?: string }[] = []
  if (!r) return lines
  if (r.noRange)
    lines.push({
      key: 'norange',
      text: t('thisDevice.noRange', 'Reaching devices by name is off. No free address range on this computer.'),
      title: r.noRange,
    })
  else if (r.warning)
    lines.push({
      key: 'warning',
      text: t('thisDevice.rangeShared', 'Address range shared with another network'),
      title: r.warning,
    })
  if (r.moved)
    lines.push({
      key: 'moved',
      text: t('thisDevice.rangeMoved', 'Moved to {{to}} because another network took {{from}} ({{when}})', {
        to: r.moved.to,
        from: r.moved.from,
        when: when(r.moved.at),
      }),
      title: r.moved.why,
    })
  return lines
}

// A time as the person reads it: today's by its clock, another day's with its date.
export const when = (iso: string) => {
  const at = new Date(iso)
  if (isNaN(at.getTime())) return iso
  const today = new Date().toDateString() === at.toDateString()
  return today ? at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : at.toLocaleString()
}

export const SettingRow: React.FC<{
  setting: DeviceSetting
  disabled: boolean
  onSet: (value: any) => void
  title?: string
  // websocket's: whether the relay carries the device's traffic now.
  relayUsing?: boolean
  // Not served while the services are off (an app that serves a service), whatever its own value says.
  notServed?: boolean
  // An option of the switch above it (the printers, under Reach devices by name): set in under it.
  indent?: boolean
}> = ({ setting, disabled, onSet, title: given, relayUsing, notServed, indent }) => {
  const { t } = useTranslation()
  const title = given ?? SETTING_TITLES[setting.name] ?? setting.name
  const on = settingOn(setting.value)
  const locked = !!setting.locked
  const from =
    setting.source === 'cloud'
      ? t('thisDevice.fromCloud', 'Set in Remote.It')
      : setting.source === 'machine'
      ? t('thisDevice.fromMachine', 'Set on this device')
      : t('thisDevice.fromDefault', 'Default')
  const secondary = [
    // An app's state as the daemon says it, as the portal says it (helpers/appsHelper), with the version it holds.
    setting.app &&
      [stateLine(t, { state: setting.app.state as any, detail: setting.app.detail ?? null, root: false }), setting.app.version]
        .filter(Boolean)
        .join(' '),
    locked ? setting.lockedWhy || lockedLine(t) : from,
    setting.overridden,
    on && notServed && t('thisDevice.notServed', 'Not shared while sharing is off'),
  ]
    .filter(Boolean)
    .join(' · ')

  if (on !== undefined)
    return (
      <ListItem
        data-setting={setting.name}
        sx={indent ? { paddingLeft: 4 } : undefined}
        secondaryAction={
          <Switch
            edge="end"
            checked={on}
            disabled={disabled || locked}
            inputProps={{ 'aria-label': title }}
            onChange={() => onSet(toggled(setting.value))}
          />
        }
      >
        <ListItemText primary={title} secondary={secondary} sx={SWITCH_TEXT} />
      </ListItem>
    )
  // The relay: a row like the switches above it, its choice where their switch is (Evan, 2026-10-25); what each choice
  // does is said in the menu.
  if (setting.name === 'websocket' && typeof setting.value === 'string')
    return (
      <ListItem
        data-setting={setting.name}
        secondaryAction={
          <TextField
            variant="filled"
            hiddenLabel
            select
            value={setting.value}
            disabled={disabled || locked}
            sx={{ width: SELECT_WIDTH }}
            inputProps={{ 'aria-label': title, 'data-relay-using': relayUsing ? 'yes' : 'no' }}
            SelectProps={{ renderValue: v => relayChoices(t).find(c => c.value === v)?.title ?? String(v) }}
            onChange={e => onSet(e.target.value)}
          >
            {relayChoices(t).map(c => (
              <MenuItem key={c.value} value={c.value} sx={{ maxWidth: 360, whiteSpace: 'normal' }}>
                <ListItemText primary={c.title} secondary={c.line} />
              </MenuItem>
            ))}
          </TextField>
        }
      >
        <ListItemText
          primary={title}
          secondary={[
            t('thisDevice.relayLine', 'Use the relay when a direct connection is not possible.'),
            relayUsing && t('thisDevice.relayInUse', 'In use now'),
            secondary,
          ]
            .filter(Boolean)
            .join(' · ')}
          sx={{ paddingRight: `${SELECT_WIDTH + 24}px` }}
        />
      </ListItem>
    )
  return (
    <ListItem data-setting={setting.name}>
      <ListItemText primary={title} secondary={`${JSON.stringify(setting.value)} · ${secondary}`} />
    </ListItem>
  )
}

export const engineLine = (s: DeviceStatus, t: T) =>
  ({
    starting: t('thisDevice.starting', 'Starting'),
    online: t('thisDevice.online', 'Online'),
    offline: t('thisDevice.offline', 'Offline'),
    signedOut: t('thisDevice.signedOut', 'Not signed in'),
    stopped: t('thisDevice.stopped', 'Not running'),
  }[s.engine] ?? s.engine)

// Remote.It's locations said so, once (kind 'remoteit', the wire's badge): a name that says it already
// ("Remote.It Portland") is left as it is.
export const exitLabel = (x: ExitRef) =>
  x.kind === 'remoteit' && !/^remote\.it\b/i.test(x.name) ? `${x.name} (Remote.It)` : x.name

// Reach devices by name's line: what it gives, and this machine's own address while on.
export const accessLine = (s: DeviceStatus | undefined, kind: string, t: T) => {
  if (!s?.access) return ''
  if (s.access.error) return s.access.error
  const what = t('thisDevice.accessLine', 'Open your other devices from this {{kind}} at their addresses.', { kind })
  if (!s.access.on) return what
  const name = s.device?.dnsName || s.subnet?.domain
  return name ? `${what} ${t('thisDevice.reachedAs', 'This {{kind}}’s address is {{name}}.', { kind, name })}` : what
}

// The words the menu's bridge says for an exit that cannot be reached while traffic is held
// (connectd-source golang/cmd/remoteit-menu/bridge.go); a phone's shell says the state alone.
const BRIDGE_BLOCKED = 'Exit unreachable — traffic blocked'

export type RouteState = {
  key: 'off' | 'none' | 'connecting' | 'up' | 'blocked' | 'refused'
  // The select's value: '' for Off, else the exit's id.
  value: string
  exit?: ExitRef
  line: string
  warn?: boolean
}

/* Route through, one control: Off, or the exit all of this machine's traffic goes through, and what is happening to it,
   in words that follow the state. From Protect where the shell has it (1.2.0), else the 1.0 VPN and exit.
   An exit chosen and taken but not applied yet (1.18.0's pending) is the route, the one the shell still says being the
   one it replaces. It is connecting where Protect is on already, or where the choice turns it on (pending.protect:
   exit.set, Protect on); else — the route alone, or a daemon that does not say — it is the route kept, as any is. */
export function routeState(s: DeviceStatus | undefined, kind: string, t: T, exitsListed: number): RouteState {
  const p = s?.protect
  const pending: ExitRef | undefined = p?.pending && {
    id: p.pending.id,
    name: p.pending.name,
    kind: p.pending.kind,
    ...(p.pending.label ? { label: p.pending.label } : {}),
  }
  if (pending && (p!.on || p!.pending!.protect === true)) return connecting(pending, t)
  const on = p ? p.on : !!s?.vpn.on
  const exit: ExitRef | undefined = p ? pending ?? p.route : s?.exit
  const error = p ? p.error : s?.vpn.error || s?.exit?.error
  const changing = p ? p.changing : s?.vpn.changing
  const name = exit?.name
  if (!on) {
    if (error) return { key: 'refused', value: '', exit, line: error, warn: true }
    if (!exitsListed && !exit)
      return { key: 'none', value: '', line: t('thisDeviceRoute.none', 'No locations to route through yet.') }
    return { key: 'off', value: '', exit, line: offLine(kind, t) }
  }
  const value = exit?.id ?? ''
  if (changing || s?.exit?.state === 'connecting') return connecting(exit, t)
  if (error === BRIDGE_BLOCKED || (!error && s?.exit?.state === 'down'))
    return {
      key: 'blocked',
      value,
      exit,
      warn: true,
      line:
        p?.killSwitch === false
          ? t('thisDevice.routeDownOpen', '{{name}} can’t be reached. Traffic goes out directly until it can.', {
              name,
            })
          : t('thisDevice.routeBlocked', '{{name}} can’t be reached. Traffic is blocked until it can.', { name }),
    }
  if (error) return { key: 'refused', value, exit, line: error, warn: true }
  return {
    key: 'up',
    value,
    exit,
    line: name
      ? t('thisDevice.routeUp', 'All traffic from this {{kind}} goes through {{name}}.', { kind, name })
      : t('thisDevice.on', 'On'),
  }
}

const offLine = (kind: string, t: T) =>
  t('thisDeviceRoute.off', 'Send all of this {{kind}}’s internet traffic through one of your locations.', { kind })

const connecting = (exit: ExitRef | undefined, t: T): RouteState => ({
  key: 'connecting',
  value: exit?.id ?? '',
  exit,
  line: t('thisDevice.connecting', 'Connecting to {{name}}…', { name: exit?.name }),
})

/* Route through as chosen on this page, while the shell's status does not say it yet: the exit connecting, or Off.
   exit: the one chosen, from the engine's list. */
export const chosenRouteState = (id: string, exit: ExitRef | undefined, kind: string, t: T): RouteState =>
  id ? connecting(exit ?? { id, name: id, kind: 'device' }, t) : { key: 'off', value: '', line: offLine(kind, t) }

/* A refused change of Route through in the page's words, by the refusal's stable word (1.18.0's reason: Remote.It's,
   or the engine's own); a word not known here, or none (a shell before 1.18.0), is said in the shell's words. */
export function routeRefusal(e: any, kind: string, t: T): string {
  const words = e?.message || String(e)
  switch (e?.reason) {
    case 'policy':
      return t(
        'thisDevice.refusedPolicy',
        'This {{kind}}’s administrator doesn’t allow this change. Ask them if you need it.',
        { kind }
      )
    case 'own-location':
      return t('thisDevice.refusedOwnLocation', 'This {{kind}} serves that location, so it can’t route through it.', {
        kind,
      })
    case 'not-allowed':
      return t(
        'thisDevice.refusedNotAllowed',
        'This {{kind}} can’t use that location. Choose another, or sign in with an account that can use it.',
        { kind }
      )
    case 'no-such-exit':
      return t('thisDevice.refusedNoSuchExit', 'That location no longer exists. Choose another.')
    case 'exit-off':
      return t('thisDevice.refusedExitOff', 'That location’s exit is off. Choose another, or turn its exit on.')
    case 'dormant':
      return t('thisDevice.refusedDormant', 'No device of that location is available. Choose another, or try later.')
    case 'not-an-exit':
      return t('thisDevice.refusedNotAnExit', 'That isn’t a location you can route through. Choose another.')
    case 'no-one-behind':
      return t(
        'thisDevice.refusedNoOneBehind',
        'Sign in on this {{kind}} with an account that can change Route through, then try again.',
        { kind }
      )
    case 'cloud-control':
      return t(
        'thisDevice.refusedCloudControl',
        'This {{kind}}’s administrator lets only Remote.It change Route through. Change it on this {{kind}}’s page there.',
        { kind }
      )
    case 'product-lock':
      return t(
        'thisDevice.refusedProductLock',
        'This {{kind}}’s product sets where its traffic goes. Ask whoever manages the product to change it.',
        { kind }
      )
    case 'out-of-order':
      return t('thisDevice.refusedOutOfOrder', 'A newer change on this {{kind}} came first. Try again.', { kind })
    case 'unsigned':
      return t(
        'thisDevice.refusedUnsigned',
        'Remote.It couldn’t confirm the change came from this {{kind}}. Try again.',
        {
          kind,
        }
      )
    case 'offline':
      return t('thisDevice.refusedOffline', 'This {{kind}} is offline. Try again once it’s online.', { kind })
    case 'not-taken':
      return t(
        'thisDevice.refusedNotTaken',
        'Remote.It doesn’t take this change from this {{kind}} yet. Change it on this {{kind}}’s page there.',
        { kind }
      )
    // Not a refusal: asked, and Remote.It did not answer in time. Nothing was taken as far as the device knows, though
    // Remote.It may still take it.
    case 'no-answer':
      return t('thisDevice.noAnswer', 'No answer from Remote.It yet. Try again.')
    // Remote.It's limit on how often a device changes its exit.
    case 'too-often':
      return t('thisDevice.refusedTooOften', 'Too many changes in a short time. Try again in a minute.')
  }
  return words
}

// Share's line: who can reach what. A phone's services are hosts on the network it is on.
export const servicesLine = (kind: string, phone: boolean, t: T) =>
  phone
    ? t('thisDevice.servicesLinePhone', 'People you share with can reach devices on the network this {{kind}} is on.', {
        kind,
      })
    : t('thisDevice.servicesLine', 'People you share with can reach this {{kind}}’s services.', { kind })

// What keeps this machine's services from being reached while sharing is on, a line each, with how to fix it.
export const servicesProblems = (lan: NonNullable<DeviceStatus['services']>, kind: string, t: T) => {
  const lines: { key: string; text: string }[] = []
  if (lan.error) lines.push({ key: 'error', text: lan.error })
  if (lan.localNetworkPermission === 'denied')
    lines.push({
      key: 'permission',
      text: t(
        'thisDevice.servicesPermission',
        'Sharing needs Local Network access. Turn on Local Network for Remote.It in this {{kind}}’s Settings.',
        { kind }
      ),
    })
  if (lan.onLocalNetwork === false)
    lines.push({
      key: 'network',
      text: t(
        'thisDevice.servicesNoNetwork',
        'This {{kind}} is on cellular or offline. No one can reach what you share until it is on a local network.',
        { kind }
      ),
    })
  return lines
}
