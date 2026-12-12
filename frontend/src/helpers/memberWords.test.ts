import { describe, it, expect } from 'vitest'
import type { TFunction } from 'i18next'
import type { DeviceActionEffect, LocationCandidate } from '../services/graphQLLocations'
import { member } from '../test/locationMember'
import {
  MEMBER_ACTION,
  actionsFor,
  afterActionLine,
  candidateFitLine,
  candidatesShown,
  carrying,
  effectLines,
  lanLine,
  machineLines,
  memberColor,
  memberDetail,
  memberState,
  refusalWhy,
  roleRefusalWhy,
  servesLine,
} from './memberWords'

const fill = (text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? '')
const t = ((_key: string, a: any, b?: any) =>
  typeof a === 'string' ? fill(a, b) : fill(a.count === 1 ? a.defaultValue_one : a.defaultValue_other, a)) as TFunction

const PLACE = { settings: { manualActivation: false, lan: false }, proxy: { local: false }, exit: {} }
const failed = { name: 'nat', passed: false, pending: false, reason: 'behind a NAT that rewrites ports' }
const waiting = { name: 'exit', passed: false, pending: true, reason: 'its exit node turning on' }

describe('a member’s state', () => {
  it('in a word: disabled first, then joining, paused, and in service', () => {
    expect(memberState(t, member('a', { disabled: true, state: 'DRAINING' }))).toBe('Disabled')
    expect(memberState(t, member('a', { joining: true }))).toBe('Starting')
    expect(memberState(t, member('a', { joining: true, checks: [failed] }))).toBe('Not ready')
    expect(memberState(t, member('a', { state: 'DRAINING' }))).toBe('Pausing')
    expect(memberState(t, member('a', { state: 'RETIRED', serves: [] }))).toBe('Paused')
    expect(memberState(t, member('a'))).toBe('On')
  })

  it('in service but failing a check or unreachable: not working; serving no role: idle', () => {
    expect(memberState(t, member('a', { checks: [failed] }))).toBe('Not working')
    expect(memberState(t, member('a', { reachable: false }))).toBe('Not working')
    expect(memberColor(member('a', { reachable: false }))).toBe('warning')
    expect(memberState(t, member('a', { serves: [] }))).toBe('Idle')
    expect(memberColor(member('a', { serves: [] }))).toBe('gray')
    expect(carrying(member('a', { serves: [] }))).toBe(false)
  })

  it('a partial member, as This device’s bridge has it, says its state', () => {
    expect(memberState(t, { state: 'ACTIVE', joining: false, checks: [] })).toBe('On')
  })
})

describe('what it serves, and why not', () => {
  it('the roles it serves, none said where it serves nothing', () => {
    expect(servesLine(t, member('a'))).toBe('Serves the proxy server and the exit')
    expect(servesLine(t, member('a', { serves: ['EXIT'] }))).toBe('Serves the exit')
    expect(servesLine(t, member('a', { serves: ['PROXY'] }))).toBe('Serves the proxy server')
    expect(servesLine(t, member('a', { serves: [] }))).toBe('')
  })

  it('a role it can’t serve in graphql’s words, with how to allow it where its machine forbids it', () => {
    const exit = roleRefusalWhy(t, { role: 'EXIT', reason: 'its administrator’s policy forbids exits on this machine' })
    expect(exit.reason).toBe('Can’t serve the exit: its administrator’s policy forbids exits on this machine')
    expect(exit.howTo?.join(' ')).toContain('exit_node_control cloud+local')
    const proxy = roleRefusalWhy(t, { role: 'PROXY', reason: 'its daemon cannot be a proxy' })
    expect(proxy).toEqual({ reason: 'Can’t serve the proxy server: its daemon cannot be a proxy', howTo: undefined })
    expect(
      refusalWhy(t, 'the proxy role: its administrator’s policy forbids the proxy role on this machine').howTo
    ).toHaveLength(1)
    expect(refusalWhy(t, '').reason).toBe('Can’t use this device.')
  })

  it('what its state means: checks failed and pending, approval, a pause, its machine refusing exit traffic', () => {
    expect(memberDetail(t, member('a', { disabled: true }), PLACE)).toContain('disabled')
    expect(memberDetail(t, member('a', { joining: true, checks: [failed, waiting] }), PLACE)).toBe(
      'Its checks fail: behind a NAT that rewrites ports · Waiting: its exit node turning on'
    )
    expect(memberDetail(t, member('a', { joining: true }), PLACE)).toBe('Checks pass. It turns on by itself.')
    expect(
      memberDetail(t, member('a', { joining: true }), { ...PLACE, settings: { manualActivation: true, lan: false } })
    ).toBe('Checks pass. Waiting for someone to approve it.')
    expect(memberDetail(t, member('a', { state: 'DRAINING' }), PLACE)).toContain('Open connections finish first')
    expect(memberDetail(t, member('a', { refusal: 'nat-rewrites-ports' }), PLACE)).toBe(
      'Takes no exit traffic now: nat-rewrites-ports'
    )
    // Said once: where a role refusal says it already, or the exit is off.
    expect(
      memberDetail(
        t,
        member('a', { refusal: 'forbids exits', refusals: [{ role: 'EXIT', reason: 'forbids exits' }] }),
        PLACE
      )
    ).toBe('')
    expect(memberDetail(t, member('a', { refusal: 'x' }), { ...PLACE, exit: null })).toBe('')
  })

  it('what its machine says: health, reach, a local proxy server’s private address, open connections, drain', () => {
    const lines = machineLines(
      t,
      member('a', {
        health: { state: 'unhealthy', since: null, reason: 'no heartbeat' },
        reachable: false,
        reachReason: 'port closed',
        privateAddress: '192.168.1.5',
        certificate: 'pending',
        openConnections: { https: 1, tcp: 2, udp: 0, exit: 3, total: 6, reported: null },
        drain: { safeToStop: false, reason: '6 open', dnsClearAt: null, deadline: null },
      }),
      { proxy: { local: true } }
    )
    expect(lines).toEqual([
      'Health: unhealthy — no heartbeat',
      'Not reachable from the internet: port closed',
      'Private address: 192.168.1.5',
      'The certificate isn’t issued yet. HTTPS addresses work once it is.',
      'Open: https 1 · tcp 2 · udp 0 · exit 3',
      'Not safe to stop yet: 6 open',
    ])
    expect(
      machineLines(t, member('a', { privateAddress: '10.0.0.2', certificate: 'pending' }), { proxy: null })
    ).toEqual([])
  })
})

describe('its local network', () => {
  const open = { ...PLACE, settings: { manualActivation: false, lan: true } }
  it('said where the location opens it, or where the machine has it otherwise', () => {
    expect(lanLine(t, member('a', { lan: true }), open)).toBe('Its local network: open to the exit’s users')
    expect(lanLine(t, member('a', { lan: false, lanReason: 'its machine closed it' }), open)).toBe(
      'Its local network: closed to the exit’s users — its machine closed it'
    )
    expect(lanLine(t, member('a', { lan: false }), open)).toBe('Its local network: closed to the exit’s users')
    expect(lanLine(t, member('a', { lan: true, lanReason: 'its machine opened it' }), PLACE)).toContain('open')
  })

  it('nothing where the location keeps it closed and the machine agrees, or the exit is off', () => {
    expect(lanLine(t, member('a', { lan: false }), PLACE)).toBe('')
    expect(lanLine(t, member('a', { lan: true }), { ...open, exit: null })).toBe('')
    expect(lanLine(t, member('a', { lan: null }), open)).toBe('')
  })
})

describe('actions', () => {
  it('Pause, Resume, Approve, Stop now and Remove map onto the device’s actions', () => {
    expect(MEMBER_ACTION).toEqual({
      PAUSE: 'DRAIN',
      RESUME: 'UNDRAIN',
      APPROVE: 'UNDRAIN',
      STOP: 'RETIRE',
      REMOVE: 'REMOVE',
    })
  })

  it('offers what applies in each state', () => {
    expect(actionsFor({ state: 'ACTIVE', joining: false })).toEqual(['PAUSE', 'REMOVE'])
    expect(actionsFor({ state: 'DRAINING', joining: false })).toEqual(['RESUME', 'STOP', 'REMOVE'])
    expect(actionsFor({ state: 'RETIRED', joining: false })).toEqual(['RESUME', 'REMOVE'])
    expect(actionsFor({ state: 'RETIRED', joining: true })).toEqual(['REMOVE'])
    expect(actionsFor({ state: 'RETIRED', joining: true }, true)).toEqual(['APPROVE', 'REMOVE'])
  })

  it('says after where the device stands, or that it left', () => {
    expect(afterActionLine(t, 'Mac', 'Office', member('Mac', { state: 'DRAINING' }))).toBe('Mac is now pausing.')
    expect(afterActionLine(t, 'Mac', 'Office', null)).toBe('Mac was removed from Office.')
  })
})

describe('what an action does to each role', () => {
  const effect = (more: Partial<DeviceActionEffect> = {}): DeviceActionEffect => ({
    kind: 'proxy',
    id: 'L1',
    name: 'Office',
    state: 'ACTIVE',
    after: 'retired',
    sessions: 0,
    ends: true,
    endpoints: 0,
    users: 0,
    moved: 0,
    inService: 1,
    dormant: false,
    lanCloses: false,
    refusal: null,
    ...more,
  })

  it('its state before and after, by the location’s name and the role', () => {
    expect(effectLines(t, effect())[0]).toBe('Office proxy server: on → paused')
    expect(effectLines(t, effect({ kind: 'exit', after: 'gone' }))[0]).toBe('Office exit: on → removed')
    expect(effectLines(t, effect({ after: 'disabled' }))[0]).toBe(
      'Office proxy server: on → serving nothing while disabled'
    )
    expect(effectLines(t, effect({ state: 'RETIRED', after: 'retired' }))[0]).toBe(
      'Office proxy server: paused → unchanged'
    )
  })

  it('connections ended or kept, public addresses, users moving or waiting, none left, LAN closing, a refusal', () => {
    expect(effectLines(t, effect({ sessions: 2 }))).toContain('2 open connections end.')
    expect(effectLines(t, effect({ sessions: 1, ends: false, after: 'draining' }))).toContain(
      '1 open connection finishes first.'
    )
    expect(effectLines(t, effect({ sessions: null }))).toContain(
      'The agent doesn’t say what is open through this device.'
    )
    expect(effectLines(t, effect({ endpoints: 3 }))).toContain(
      'Its 3 public addresses keep working on the other devices.'
    )
    expect(effectLines(t, effect({ endpoints: 1, inService: 0 }))).toContain(
      'Its public address stops working until another device is on.'
    )
    expect(effectLines(t, effect({ endpoints: 3, after: 'active', state: 'RETIRED' }))).toHaveLength(1)
    const exit = effect({
      kind: 'exit',
      moved: 2,
      inService: 0,
      dormant: true,
      users: 4,
      lanCloses: true,
      refusal: 'no',
    })
    expect(effectLines(t, exit)).toEqual([
      'Office exit: on → paused',
      '2 devices routing through it wait for another device.',
      'No device is left to carry the exit. The 4 devices routing through it go direct until one is.',
      'People using the exit no longer reach this device’s local network.',
      'Can’t do this now: no',
    ])
  })
})

describe('candidates', () => {
  const candidate = (id: string, more: Partial<LocationCandidate> = {}): LocationCandidate => ({
    device: { id, name: id },
    fit: true,
    refusal: null,
    location: null,
    ...more,
  })

  it('never a client only or a member already; those that fit first, then by name', () => {
    const shown = candidatesShown(
      [
        candidate('phone', { fit: false, refusal: 'it cannot serve a location (a client only)' }),
        candidate('zed'),
        candidate('old', { fit: false, refusal: 'its daemon cannot be a proxy' }),
        candidate('here', { location: { id: 'L1', name: 'Office' } }),
        candidate('alpha', { location: { id: 'L2', name: 'Home' } }),
      ],
      'L1'
    )
    expect(shown.map(each => each.device.id)).toEqual(['alpha', 'zed', 'old'])
  })

  it('one in another location says adding it moves it', () => {
    expect(candidateFitLine(t, candidate('a', { location: { id: 'L2', name: 'Home' } }))).toBe(
      'Serves Home now. Adding it moves it here.'
    )
    expect(candidateFitLine(t, candidate('a'))).toBe('')
  })
})
