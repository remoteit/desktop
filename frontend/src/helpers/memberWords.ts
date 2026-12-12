import type { TFunction } from 'i18next'
import type {
  DeviceAction,
  DeviceActionEffect,
  LocationCandidate,
  LocationMember,
  LocationProxy,
  LocationRole,
  LocationSettings,
  RunCheck,
} from '../services/graphQLLocations'

/* A location's members as the portal says them (graphql-api docs/LOCATIONS.md §1 rules 13–16): a device serves at most
   one location, with one state there — in service, draining, retired; joining while it waits for its checks or for
   someone to approve it; or disabled —, serving every role on there it can (`serves`) and saying why not for the others
   (`refusals`, graphql's words). What an action on it does to each role is read before it is taken
   (Device.actionEffects), and said here. An exit's members' local networks are the location's to open, each machine's
   administrator keeping the last word. */

// A member as these words need it: a partial one from This device's bridge says what it has.
export type MemberOf = Pick<LocationMember, 'state' | 'joining' | 'checks'> &
  Partial<Pick<LocationMember, 'disabled' | 'reachable' | 'serves'>>

// The location a member serves, as far as its words need it: a location's page and a member's brief both have it.
export type MemberPlace = {
  settings: Pick<LocationSettings, 'manualActivation' | 'lan'>
  proxy: Pick<LocationProxy, 'local'> | null
  exit: object | null
}

// The checks failed — something to put right —, and those pending, waiting on what comes by itself.
export const failing = (checks: RunCheck[]) => checks.filter(check => !check.passed && !check.pending)
export const pending = (checks: RunCheck[]) => checks.filter(check => !check.passed && check.pending)

// A member in service that is out of it now: failing a check, or not reachable from the internet.
export const outOfService = (member: Pick<MemberOf, 'state' | 'joining' | 'checks' | 'reachable'>) =>
  member.state === 'ACTIVE' && !member.joining && (member.reachable === false || failing(member.checks).length > 0)

// Carrying traffic now: in service, not joining or disabled, passing its checks, and serving some role.
export const carrying = (member: MemberOf) =>
  member.state === 'ACTIVE' &&
  !member.joining &&
  !member.disabled &&
  !outOfService(member) &&
  (member.serves === undefined || member.serves.length > 0)

// Its state in a word or two: disabled, whatever its state there, before anything else.
export function memberState(t: TFunction, member: MemberOf): string {
  if (member.disabled) return t('member.disabled', 'Disabled')
  if (member.joining)
    return failing(member.checks).length ? t('member.notReady', 'Not ready') : t('member.starting', 'Starting')
  if (member.state === 'DRAINING') return t('member.pausing', 'Pausing')
  if (member.state === 'RETIRED') return t('member.paused', 'Paused')
  if (carrying(member)) return t('member.on', 'On')
  return outOfService(member) ? t('member.notWorking', 'Not working') : t('member.idle', 'Idle')
}

export function memberColor(member: MemberOf): Color {
  if (member.disabled || member.state === 'RETIRED') return 'gray'
  if (member.joining) return failing(member.checks).length ? 'warning' : 'primary'
  if (member.state === 'DRAINING') return 'warning'
  if (carrying(member)) return 'success'
  return outOfService(member) ? 'warning' : 'gray'
}

// A role, in the words a sentence uses.
export const roleName = (t: TFunction, role: LocationRole) =>
  role === 'PROXY' ? t('member.roleProxy', 'proxy server') : t('member.roleExit', 'exit')

// What it serves now: none said where it serves nothing (its state, or why not, says that).
export function servesLine(t: TFunction, member: Pick<LocationMember, 'serves'>): string {
  if (!member.serves.length) return ''
  if (member.serves.length > 1) return t('member.servesBoth', 'Serves the proxy server and the exit')
  return member.serves[0] === 'PROXY'
    ? t('member.servesProxy', 'Serves the proxy server')
    : t('member.servesExit', 'Serves the exit')
}

// Why something cannot be done with a device, in graphql's words, with how to allow it where its machine forbids it.
export type CandidateWhy = { reason: string; howTo?: string[] }

function howToAllow(t: TFunction, refusal: string): string[] | undefined {
  if (/forbids exits|exit node (is )?off/i.test(refusal))
    return [
      t('member.exitsOffDocker', 'In Docker, start the container with --cap-add NET_ADMIN --device /dev/net/tun.'),
      t(
        'member.exitsOffMachine',
        'Elsewhere, run this on the device as an administrator: remoteit-device policy exit_node_control cloud+local'
      ),
    ]
  if (/forbids the proxy role/i.test(refusal))
    return [
      t(
        'member.proxyOffMachine',
        'Run this on the device as an administrator: remoteit-device policy proxy_control cloud+local'
      ),
    ]
  return undefined
}

// graphql's refusal for a device, as it said it.
export const refusalWhy = (t: TFunction, refusal: string): CandidateWhy => ({
  reason: refusal || t('member.cannotPlain', 'Can’t use this device.'),
  howTo: howToAllow(t, refusal),
})

// A role on at its location that a member cannot serve, and why.
export const roleRefusalWhy = (t: TFunction, refusal: { role: LocationRole; reason: string }): CandidateWhy => ({
  reason: t('member.cannotServe', 'Can’t serve the {{role}}: {{reason}}', {
    role: roleName(t, refusal.role),
    reason: refusal.reason,
  }),
  howTo: howToAllow(t, refusal.reason),
})

// What its state means now: a disabled device serves nothing; what a joining one waits for — its checks, failed or
// pending, or someone to approve it —, the checks one in service fails, what a draining or retired one does, and why its
// machine takes no exit traffic (where no role refusal says it already).
export function memberDetail(
  t: TFunction,
  member: Pick<LocationMember, 'state' | 'joining' | 'disabled' | 'checks' | 'refusal' | 'refusals'>,
  place: Pick<MemberPlace, 'settings' | 'exit'>
): string {
  if (member.disabled) return t('member.disabledHint', 'This device is disabled. Restore it to carry traffic again.')
  const failed = failing(member.checks)
  const checksFail = () =>
    t('member.checksFail', 'Its checks fail: {{reasons}}', { reasons: failed.map(check => check.reason).join('; ') })
  if (member.joining) {
    const waits = pending(member.checks)
    if (failed.length || waits.length)
      return [
        failed.length ? checksFail() : '',
        waits.length
          ? t('member.waitsOn', 'Waiting: {{reasons}}', { reasons: waits.map(check => check.reason).join('; ') })
          : '',
      ]
        .filter(Boolean)
        .join(' · ')
    return place.settings.manualActivation
      ? t('member.waitsForApproval', 'Checks pass. Waiting for someone to approve it.')
      : t('member.turnsOn', 'Checks pass. It turns on by itself.')
  }
  if (member.state === 'ACTIVE' && failed.length) return checksFail()
  if (member.state === 'DRAINING')
    return t('member.drainingHint', 'Takes no new traffic. Open connections finish first.')
  if (member.state === 'RETIRED') return t('member.retiredHint', 'Carries no traffic')
  if (place.exit && member.refusal && !member.refusals.some(refusal => refusal.role === 'EXIT'))
    return t('member.noExitTraffic', 'Takes no exit traffic now: {{refusal}}', { refusal: member.refusal })
  return ''
}

// What its machine says of it beyond its state: its health, whether it is reached from the internet, a local proxy
// server's member's private address, its certificate, its open connections and whether it is safe to stop.
export function machineLines(t: TFunction, member: LocationMember, place: Pick<MemberPlace, 'proxy'>): string[] {
  const lines: string[] = []
  if (member.health && member.health.state !== 'healthy')
    lines.push(
      member.health.reason
        ? t('member.healthReason', 'Health: {{state}} — {{reason}}', member.health)
        : t('member.health', 'Health: {{state}}', member.health)
    )
  if (member.reachable) lines.push(t('member.reachable', 'Reachable from the internet'))
  else if (member.reachable === false)
    lines.push(
      member.reachReason
        ? t('member.unreachableBecause', 'Not reachable from the internet: {{reason}}', { reason: member.reachReason })
        : t('member.unreachable', 'Not reachable from the internet')
    )
  if (place.proxy?.local && member.privateAddress)
    lines.push(t('member.privateAddress', 'Private address: {{address}}', { address: member.privateAddress }))
  if (place.proxy && member.certificate === 'pending')
    lines.push(t('member.certificatePending', 'The certificate isn’t issued yet. HTTPS addresses work once it is.'))
  if (member.openConnections?.total)
    lines.push(
      t('member.open', 'Open: https {{https}} · tcp {{tcp}} · udp {{udp}} · exit {{exit}}', member.openConnections)
    )
  if (member.drain)
    lines.push(
      member.drain.safeToStop
        ? t('member.safeToStop', 'Safe to stop: {{reason}}', member.drain)
        : t('member.notSafeToStop', 'Not safe to stop yet: {{reason}}', member.drain)
    )
  return lines
}

/* A member's local network as its machine has it — open to the exit's users or closed — and why, where it is not as its
   location says or not the cloud's to set. Said where the exit is on and the location opens its members' networks, or
   where the machine has it otherwise: closed goes without saying where the location keeps them closed. */
export function lanLine(
  t: TFunction,
  member: Pick<LocationMember, 'lan' | 'lanReason'>,
  place: Pick<MemberPlace, 'settings' | 'exit'>
): string {
  const reason = member.lanReason
  if (!place.exit || member.lan === null) return ''
  if (!place.settings.lan && !member.lan && !reason) return ''
  if (member.lan)
    return reason
      ? t('member.lanOpenBecause', 'Its local network: open to the exit’s users — {{reason}}', { reason })
      : t('member.lanOpen', 'Its local network: open to the exit’s users')
  return reason
    ? t('member.lanClosedBecause', 'Its local network: closed to the exit’s users — {{reason}}', { reason })
    : t('member.lanClosed', 'Its local network: closed to the exit’s users')
}

// Said before devices are added to a location whose exit's users reach its members' local networks: each added opens
// its own to them. The devices chosen by name, or any device where none is chosen yet.
export function lanAddWarning(t: TFunction, devices: string[]): string {
  if (!devices.length)
    return t(
      'member.lanAddAny',
      'People using this exit can reach its devices’ local networks. Each device you add opens its network to them.'
    )
  return t('member.lanAdd', {
    count: devices.length,
    devices: devices.join(', '),
    defaultValue_one:
      'People using this exit can reach its devices’ local networks. Adding {{devices}} opens its network to them.',
    defaultValue_other:
      'People using this exit can reach its devices’ local networks. Adding {{devices}} opens their networks to them.',
  })
}

/* Actions */

export type PlainAction = 'PAUSE' | 'RESUME' | 'APPROVE' | 'STOP' | 'REMOVE'

// Pause lets open connections finish (drain); Stop now ends them (retire); Resume and Approve put the device back in
// service (undrain); Remove takes it out of its location.
export const MEMBER_ACTION: Record<PlainAction, DeviceAction> = {
  PAUSE: 'DRAIN',
  RESUME: 'UNDRAIN',
  APPROVE: 'UNDRAIN',
  STOP: 'RETIRE',
  REMOVE: 'REMOVE',
}

// What applies in its state: Approve for one joining where new members wait to be approved.
export function actionsFor(
  member: Pick<LocationMember, 'state' | 'joining'>,
  manualActivation?: boolean
): PlainAction[] {
  if (member.joining) return manualActivation ? ['APPROVE', 'REMOVE'] : ['REMOVE']
  if (member.state === 'ACTIVE') return ['PAUSE', 'REMOVE']
  if (member.state === 'DRAINING') return ['RESUME', 'STOP', 'REMOVE']
  return ['RESUME', 'REMOVE']
}

export function actionLabel(t: TFunction, action: PlainAction): string {
  return {
    PAUSE: t('memberAction.pause', 'Pause'),
    RESUME: t('memberAction.resume', 'Resume'),
    APPROVE: t('memberAction.approve', 'Approve'),
    STOP: t('memberAction.stop', 'Stop now'),
    REMOVE: t('memberAction.remove', 'Remove'),
  }[action]
}

const stateWord = (t: TFunction, state: string) =>
  state === 'ACTIVE'
    ? t('memberEffect.on', 'on')
    : state === 'DRAINING'
    ? t('memberEffect.pausing', 'pausing')
    : t('memberEffect.paused', 'paused')

/* What an action does to one role of the device's location: its state before and after — a deleted device keeps its
   place, serving nothing while it is disabled —, the connections it ends or keeps, the proxy server's public addresses
   and the exit's users, whether the exit is left with no device carrying it, its local network closing, and a refusal. */
export function effectLines(t: TFunction, effect: DeviceActionEffect): string[] {
  const after = effect.after.toUpperCase()
  const to =
    after === 'DISABLED'
      ? t('memberEffect.disabled', 'serving nothing while disabled')
      : after === 'GONE'
      ? t('memberEffect.gone', 'removed')
      : after === effect.state
      ? t('memberEffect.unchanged', 'unchanged')
      : stateWord(t, after)
  const lines = [
    t('memberEffect.state', '{{name}} {{role}}: {{from}} → {{to}}', {
      name: effect.name,
      role: roleName(t, effect.kind === 'proxy' ? 'PROXY' : 'EXIT'),
      from: stateWord(t, effect.state),
      to,
    }),
  ]
  if (effect.sessions === null)
    lines.push(t('memberEffect.sessionsUnknown', 'The agent doesn’t say what is open through this device.'))
  else if (effect.sessions && effect.ends)
    lines.push(
      t('memberEffect.sessionsEnd', {
        count: effect.sessions,
        defaultValue_one: '{{count}} open connection ends.',
        defaultValue_other: '{{count}} open connections end.',
      })
    )
  else if (effect.sessions)
    lines.push(
      t('memberEffect.sessionsKept', {
        count: effect.sessions,
        defaultValue_one: '{{count}} open connection finishes first.',
        defaultValue_other: '{{count}} open connections finish first.',
      })
    )
  if (effect.kind === 'proxy' && effect.endpoints && after !== 'ACTIVE')
    lines.push(
      effect.inService
        ? t('memberEffect.addressesServed', {
            count: effect.endpoints,
            defaultValue_one: 'Its public address keeps working on the other devices.',
            defaultValue_other: 'Its {{count}} public addresses keep working on the other devices.',
          })
        : t('memberEffect.addressesStop', {
            count: effect.endpoints,
            defaultValue_one: 'Its public address stops working until another device is on.',
            defaultValue_other: 'Its {{count}} public addresses stop working until another device is on.',
          })
    )
  if (effect.kind === 'exit' && effect.moved)
    lines.push(
      effect.inService
        ? t('memberEffect.usersMove', {
            count: effect.moved,
            defaultValue_one: '{{count}} device routing through it moves to another device.',
            defaultValue_other: '{{count}} devices routing through it move to another device.',
          })
        : t('memberEffect.usersWait', {
            count: effect.moved,
            defaultValue_one: '{{count}} device routing through it waits for another device.',
            defaultValue_other: '{{count}} devices routing through it wait for another device.',
          })
    )
  if (effect.dormant)
    lines.push(
      effect.users
        ? t('memberEffect.dormantUsers', {
            count: effect.users,
            defaultValue_one:
              'No device is left to carry the exit. The device routing through it goes direct until one is.',
            defaultValue_other:
              'No device is left to carry the exit. The {{count}} devices routing through it go direct until one is.',
          })
        : t('memberEffect.dormant', 'No device is left to carry the exit.')
    )
  if (effect.kind === 'exit' && effect.lanCloses)
    lines.push(t('memberEffect.lanCloses', 'People using the exit no longer reach this device’s local network.'))
  if (effect.refusal) lines.push(t('memberEffect.refused', 'Can’t do this now: {{reason}}', { reason: effect.refusal }))
  return lines
}

// Said after an action: where the device stands in its location now, or that it left it.
export function afterActionLine(t: TFunction, device: string, location: string, member: MemberOf | null): string {
  if (!member) return t('member.removedLine', '{{device}} was removed from {{name}}.', { device, name: location })
  return t('member.nowLine', '{{device}} is now {{state}}.', { device, state: memberState(t, member).toLowerCase() })
}

/* Candidates */

const nameOf = (device: { id: string; name: string | null }) => device.name || device.id

// A client only (a phone, a browser) never serves a location: not offered at all.
export const clientOnly = (candidate: Pick<LocationCandidate, 'fit' | 'refusal'>) =>
  !candidate.fit && /client only/i.test(candidate.refusal ?? '')

// The devices to offer: never a client only or a member already; those that fit first, then by name.
export function candidatesShown(candidates: LocationCandidate[], location: string): LocationCandidate[] {
  return candidates
    .filter(candidate => !clientOnly(candidate) && candidate.location?.id !== location)
    .sort((a, b) => Number(b.fit) - Number(a.fit) || nameOf(a.device).localeCompare(nameOf(b.device)))
}

// Beside a device that fits: that adding it moves it from the location it serves now.
export const candidateFitLine = (t: TFunction, candidate: LocationCandidate): string =>
  candidate.location
    ? t('member.moves', 'Serves {{name}} now. Adding it moves it here.', { name: candidate.location.name })
    : ''
