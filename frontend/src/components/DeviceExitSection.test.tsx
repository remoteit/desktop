import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'
// No store here: no account is locked (hooks/useAccountLocked).
vi.mock('react-redux', async importOriginal => ({
  ...(await importOriginal<typeof import('react-redux')>()),
  useSelector: (select: any) => select({}),
}))
import type { DeviceRoute } from '../services/graphQLLocations'

const { deviceRoute, offered, protect, setRoute, usageHint, settings, reload, fetchSingleFull } = vi.hoisted(() => ({
  settings: vi.fn((_deviceId?: string) => [] as any[]),
  reload: vi.fn(async () => {}),
  deviceRoute: vi.fn(async (_deviceId: string) => null as any),
  offered: vi.fn(async (_deviceId?: string) => [] as any),
  protect: vi.fn(async (_deviceId: string) => null as any),
  setRoute: vi.fn(async (_deviceId: string, _location: string | null, _keepProtect?: boolean) => ({} as any)),
  fetchSingleFull: vi.fn(),
  // How the hint reads the usage is TransferUsage.test.tsx's: here, whose transfer it is and whether it is shown.
  usageHint: vi.fn((_accountId: string | undefined, _kind: string, shown: boolean) =>
    shown ? { text: '8.2 of 10 GB this month', over: false } : null
  ),
}))
vi.mock('../services/graphQLLocations', () => ({
  graphQLDeviceRoute: deviceRoute,
  graphQLOfferedLocations: offered,
  graphQLSetDeviceRoute: setRoute,
  isRefused: (value: any) => !!value && typeof value === 'object' && 'reason' in value,
}))
vi.mock('../services/graphQLDeviceProtect', () => ({ graphQLDeviceProtect: protect }))
vi.mock('../store', () => ({ dispatch: { devices: { fetchSingleFull } } }))
vi.mock('../hooks/useDeviceSettings', () => ({
  useDeviceSettings: (deviceId?: string) => ({
    setting: (name: string) => settings(deviceId).find(s => s.name === name),
    reload,
  }),
}))
vi.mock('./TransferUsage', () => ({
  useTransferUsageHint: usageHint,
  TransferUsageHintText: ({ hint }: any) => <p data-usage>{hint.text}</p>,
}))
vi.mock('./Notice', () => ({
  Notice: ({ children, onClose }: any) => (
    <div data-notice>
      {children}
      {onClose && <button data-close onClick={onClose} />}
    </div>
  ),
}))
// A row: its label and sub-label, and its switch (if any) — not clickable while disabled, as the real one.
vi.mock('./ListItemSetting', () => ({
  ListItemSetting: ({ icon, iconColor, label, subLabel, toggle, disabled, onClick }: any) => (
    <div data-item={icon} data-color={iconColor}>
      <span data-label>{label}</span>
      {subLabel ? <span data-sub> — {subLabel}</span> : null}
      {toggle !== undefined ? (
        <button data-toggle data-on={String(!!toggle)} disabled={!!disabled} onClick={onClick} />
      ) : null}
    </div>
  ),
}))
// The picker: its value, whether it is disabled, the lines under it, and each option a button that picks it —
// clickable even while disabled, so the component's own guard is what is tested.
vi.mock('./SelectSetting', () => ({
  SelectSetting: ({ disabled, value, values, helperText, onChange }: any) => (
    <div data-select data-value={value} data-disabled={String(!!disabled)}>
      {values.map((each: any) => (
        <button
          key={each.key}
          data-choice={each.key}
          data-description={each.description ?? ''}
          data-off={String(!!each.disabled)}
          onClick={() => onChange(each.key)}
        >
          {each.name}
        </button>
      ))}
      <div data-helper>{helperText}</div>
    </div>
  ),
}))
vi.mock('react-i18next', () => {
  const fill = (text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? '')
  return {
    initReactI18next: { type: '3rdParty', init: () => {} },
    useTranslation: () => ({
      t: (_key: string, a: any, b?: any) =>
        typeof a === 'string' ? fill(a, b) : fill(a.count === 1 ? a.defaultValue_one : a.defaultValue_other, a),
    }),
  }
})

import {
  DeviceExitChoice,
  choiceName,
  choiceOf,
  chosenLine,
  exitErrorLine,
  lentLine,
  policyLine,
  protectState,
  statusLine,
} from './DeviceExitSection'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const t = ((_key: string, text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? '')) as any

const OWNER = { id: 'OWNER', email: 'owner@example.com' }
const PAT = { id: 'PAT', email: 'pat@example.com' }
const NED = { id: 'NED', email: 'ned@example.com' }
// Each as locations(deviceId) offers it, with why its exit is offered: Remote.It's by plan, the account's own, one
// shared with the person choosing, and one the device's network gives it. Ids are opaque (location uuids).
// Remote.It's keep the stage's policy (their exit traffic charged as the stage's) unless said; the others, none.
const offer = (
  id: string,
  name: string,
  owner: any,
  reasons: any,
  remoteit = false,
  policy = remoteit ? 'STAGE' : 'NONE'
) => ({
  id,
  name,
  remoteit,
  owner,
  settings: { policy: policy as 'STAGE' | 'NONE' },
  exit: { reasons, serving: null as any },
})
const pdx = offer('l-pdx', 'Remote.It Portland', { id: 'REMOTEIT', email: null }, ['PLAN'], true)
const office = offer('l-office', 'Office', OWNER, ['OWN'])
const pats = offer('l-pat', 'Pat exit', PAT, ['SHARED'])
const router = offer('l-router', 'Home router', NED, ['NETWORK'])
const spare = offer('l-spare', 'Spare', OWNER, ['OWN'])

// A location as a device's route names it: its exit offered, and not dormant, unless said.
const uses = (location: typeof office, fields: { offered?: boolean; dormant?: boolean; serving?: any } = {}) => ({
  id: location.id,
  name: location.name,
  label: location.name.toLowerCase().replace(/\W/g, ''),
  remoteit: location.remoteit,
  owner: location.owner,
  settings: location.settings,
  exit: { offered: true, dormant: false, serving: null, ...fields },
})

const none: DeviceRoute = {
  location: null,
  through: null,
  dormant: false,
  error: null,
  setOnDevice: false,
  setOnDeviceBy: null,
  setOnDeviceSignedIn: null,
  setOnDeviceAdmin: false,
  throughPerson: null,
  setBy: null,
  policy: 'cloud+local',
  allowed: null,
  pinned: null,
}
const routeOf = (fields: Partial<DeviceRoute> = {}): DeviceRoute => ({ ...none, ...fields })

async function render(permissions = ['VIEW', 'MANAGE']) {
  document.body.innerHTML = ''
  const container = document.createElement('div')
  document.body.appendChild(container)
  const device = { id: 'LAPTOP', name: 'Laptop', permissions, owner: OWNER, accountId: 'OWNER' } as any
  await act(async () => createRoot(container).render(<DeviceExitChoice device={device} />))
  return container
}
const click = async (element: Element | null | undefined) => act(async () => (element as HTMLElement).click())
const select = (page: HTMLElement) => page.querySelector('[data-select]') as HTMLElement
const choices = (page: HTMLElement) =>
  [...page.querySelectorAll('[data-choice]')].map(each => `${each.getAttribute('data-choice')}=${each.textContent}`)
const choice = (page: HTMLElement, key: string) => page.querySelector(`[data-choice="${key}"]`)
// Each choice's line under it, and whether it may be chosen.
const described = (page: HTMLElement) =>
  [...page.querySelectorAll('[data-choice]')].map(
    each =>
      `${each.getAttribute('data-choice')}=${each.getAttribute('data-description')}${
        each.getAttribute('data-off') === 'true' ? ' (off)' : ''
      }`
  )
const notice = (page: HTMLElement) => page.querySelector('[data-notice]')?.textContent ?? null
const helper = (page: HTMLElement) => select(page)?.querySelector('[data-helper]')?.textContent ?? ''
const helperLines = (page: HTMLElement) =>
  [...(select(page)?.querySelectorAll('[data-helper] > span') ?? [])].map(line => line.textContent)
// Route through's state, first under it; then who set it, and why it is held.
const routeStatus = (page: HTMLElement) => helperLines(page)[0] ?? null
const lines = (page: HTMLElement) => helperLines(page).slice(1)

beforeEach(() => {
  deviceRoute.mockReset().mockResolvedValue(routeOf())
  offered.mockReset().mockResolvedValue([pdx, office, pats, router])
  protect.mockReset().mockResolvedValue(null)
  setRoute.mockReset().mockResolvedValue(routeOf())
  fetchSingleFull.mockReset()
  reload.mockClear()
  usageHint.mockClear()
  settings.mockReset().mockReturnValue([])
})

// Protect on: graphql's route in use. Off: the route the device keeps (about.protect).
const on = (location: any = office, fields: Partial<DeviceRoute> = {}) =>
  routeOf({ location: uses(location), ...fields })
const offWith = (route: string, routeName: string | null = null) =>
  protect.mockResolvedValue({ on: false, route, routeName })

describe('Route through, one control', () => {
  it('Off, then the exits offered for the device, named by why, each with its devices counted', async () => {
    const two = { devices: 2, carrying: 2, healthy: 2, draining: 0 }
    offered.mockResolvedValue([{ ...pdx, exit: { ...pdx.exit, serving: two } }, office, pats, router])
    const page = await render()
    expect(page.querySelector('[data-item="shield"]')).toBeNull() // no separate switch
    expect(select(page).dataset.value).toBe('')
    expect(choices(page)).toEqual([
      '=Off',
      'l-pdx=Remote.It Portland',
      'l-office=Office',
      'l-pat=Pat exit · pat@example.com’s',
      'l-router=Home router · chosen by a network',
    ])
    expect(described(page)[1]).toBe('l-pdx=2 devices')
    expect(routeStatus(page)).toBe('Off. Traffic goes out directly.')
  })

  it('on: the exit chosen, and what goes through it, in words', async () => {
    deviceRoute.mockResolvedValue(on(office, { through: { id: 'MAC', name: 'Office Mac' } }))
    const page = await render()
    expect(select(page).dataset.value).toBe('l-office')
    expect(routeStatus(page)).toBe('All traffic goes through Office (device Office Mac).')
  })

  it('choosing an exit routes through it; Off stops; the device read again', async () => {
    offWith('l-office', 'Office')
    let page = await render()
    // Off, though the device keeps a route for next time.
    expect(select(page).dataset.value).toBe('')
    await click(choice(page, 'l-pdx'))
    // Protect on with it: the route and Protect together, not the route alone.
    expect(setRoute).toHaveBeenLastCalledWith('LAPTOP', 'l-pdx')
    expect(setRoute.mock.lastCall).toHaveLength(2)
    expect(fetchSingleFull).toHaveBeenCalledWith({ id: 'LAPTOP', accountId: 'OWNER', silent: true })
    expect(reload).toHaveBeenCalled()

    deviceRoute.mockResolvedValue(on(office))
    page = await render()
    await click(choice(page, ''))
    expect(setRoute).toHaveBeenLastCalledWith('LAPTOP', null)
    // The same choice again sends nothing.
    setRoute.mockClear()
    await click(choice(page, 'l-office'))
    expect(setRoute).not.toHaveBeenCalled()
  })

  it('a refusal in graphql’s words, or that nothing was changed; gone when closed', async () => {
    setRoute.mockResolvedValue({ reason: 'That location is not offered to this device' })
    let page = await render()
    await click(choice(page, 'l-office'))
    expect(notice(page)).toBe('That location is not offered to this device')
    expect(fetchSingleFull).not.toHaveBeenCalled()
    await click(page.querySelector('[data-close]'))
    expect(notice(page)).toBeNull()
    // A failed request answers no reason: said as nothing changed.
    setRoute.mockResolvedValue({ reason: '' })
    page = await render()
    await click(choice(page, 'l-office'))
    expect(notice(page)).toBe('Couldn’t change Route through. Try again.')
  })

  it('while a change is being made, the control is disabled and nothing else is sent', async () => {
    let finish: (value: any) => void = () => {}
    setRoute.mockImplementation(() => new Promise(resolve => (finish = resolve)))
    const page = await render()
    await click(choice(page, 'l-office'))
    expect(select(page).dataset.disabled).toBe('true')
    await click(choice(page, 'l-pdx'))
    expect(setRoute).toHaveBeenCalledTimes(1)
    await act(async () => finish({}))
    expect(select(page).dataset.disabled).toBe('false')
  })

  it('the exit not working on the device: said first, in the device’s words', async () => {
    deviceRoute.mockResolvedValue(on(office, { error: { code: 'routes-failed', message: FAILED, at: null } }))
    let page = await render()
    expect(routeStatus(page)).toBe('Exit not working on this device. Traffic goes out directly.')
    expect(helper(page)).toContain(FAILED)
    deviceRoute.mockResolvedValue(on(office, { error: { code: 'routes-held', message: HELD, at: null } }))
    page = await render()
    expect(routeStatus(page)).toBe('Exit not working on this device. Traffic is blocked.')
  })

  it('waiting for its exit: dormant, or none of its devices taking its traffic', async () => {
    deviceRoute.mockResolvedValue(on(office, { dormant: true }))
    expect(routeStatus(await render())).toBe(
      'Waiting for exit. Office has no device available, so traffic goes out directly.'
    )
    // None of its devices carrying it, whether or not it is offered to whoever looks.
    const none = { devices: 1, carrying: 0, healthy: 0, draining: 0 }
    deviceRoute.mockResolvedValue(routeOf({ location: uses(office, { serving: none }) }))
    expect(routeStatus(await render())).toBe('Waiting for exit. Traffic is blocked until a device of Office takes it.')
    // Offered to the viewer or not is not the device's state: a network's exit the manager holds no grant to.
    deviceRoute.mockResolvedValue(
      routeOf({ location: uses(office, { offered: false }), through: { id: 'M1', name: 'Mac' } })
    )
    expect(routeStatus(await render())).not.toContain('Waiting for exit')
  })

  it('a route no longer offered still shows, as itself; one the administrator does not allow is listed, not chosen', async () => {
    deviceRoute.mockResolvedValue(on(spare, { allowed: [{ id: 'l-office', name: 'Office' }] }))
    const page = await render()
    expect(choices(page)).toContain('l-spare=Spare')
    expect(described(page)).toContain('l-pdx=Not allowed by this device’s administrator (off)')
    expect(described(page)).toContain('l-office=')
  })

  it('no locations for the device: Off alone, said so; one whose exit is off is no route', async () => {
    offered.mockResolvedValue([{ ...office, exit: null }])
    const page = await render()
    expect(offered).toHaveBeenCalledWith('LAPTOP')
    expect(choices(page)).toEqual(['=Off'])
    expect(helper(page)).toContain('No locations for this device to route through yet.')
  })
})

describe('who set it, and what the administrator holds', () => {
  const protectSet = (fields: any) =>
    settings.mockReturnValue([
      { name: 'protect', value: false, at: null, by: null, onDevice: false, control: 'cloud+local', ...fields },
    ])

  it('who chose the exit, and whose exit the device goes through', async () => {
    deviceRoute.mockResolvedValue(
      on(pats, { setOnDevice: true, setOnDeviceBy: 'pat', setOnDeviceSignedIn: PAT, throughPerson: PAT })
    )
    expect(lines(await render())).toEqual([
      'Set on the device by pat@example.com, until pat@example.com signs out',
      'The whole device goes through Pat exit, pat@example.com’s exit',
    ])
    deviceRoute.mockResolvedValue(on(office, { setBy: { id: 'ANN', email: 'ann@example.com' } }))
    expect(lines(await render())).toEqual(['Set in Remote.It by ann@example.com'])
  })

  it('held by the protect setting’s control: read-only, saying so', async () => {
    for (const [control, line] of [
      ['off', 'Turned off on the device by its administrator'],
      ['on', 'Turned on on the device by its administrator'],
      ['local', 'Set only on the device'],
    ]) {
      protectSet({ control })
      const page = await render()
      expect(select(page).dataset.disabled).toBe('true')
      expect(lines(page)).toContain(line)
    }
  })

  it('the exit kept local, or one fixed: read-only, the reason said', async () => {
    deviceRoute.mockResolvedValue(on(office, { setOnDevice: true, setOnDeviceBy: 'bob', policy: 'local' }))
    let page = await render()
    expect(select(page).dataset.disabled).toBe('true')
    expect(lines(page)).toEqual([
      'Set on the device by bob',
      'Set on the device only. Its administrator keeps the exit local.',
    ])
    expect(page.querySelector('[data-item="lock"]')?.textContent).toContain(
      'The exit is chosen on the device only. Remote.It can’t change it.'
    )
    deviceRoute.mockResolvedValue(on(office, { pinned: { id: 'l-office', name: 'Office' } }))
    page = await render()
    expect(select(page).dataset.disabled).toBe('true')
    expect(lines(page)).toContain('Set by this device’s administrator')
    expect(page.querySelector('[data-item="lock"]')?.textContent).toContain(
      'Fixed by this device’s administrator to Office'
    )
  })

  it('no exit allowed: read-only while off; while on, Off alone may be chosen', async () => {
    deviceRoute.mockResolvedValue(routeOf({ policy: 'never' }))
    let page = await render()
    expect(select(page).dataset.disabled).toBe('true')
    expect(page.querySelector('[data-item="lock"]')?.textContent).toContain(
      'This device’s administrator allows no exit'
    )
    deviceRoute.mockResolvedValue(on(office, { policy: 'never' }))
    page = await render()
    expect(select(page).dataset.disabled).toBe('false')
    expect(described(page).filter(each => each.endsWith('(off)')).length).toBe(choices(page).length - 1)
    await click(choice(page, ''))
    expect(setRoute).toHaveBeenLastCalledWith('LAPTOP', null)
  })
})

describe('one who does not manage the device', () => {
  it('sees Route through as the device says it, read-only, and why; nothing sent', async () => {
    protect.mockResolvedValue({ on: true, route: 'l-pdx', routeName: 'Remote.It Portland' })
    let page = await render(['VIEW'])
    expect(routeStatus(page)).toBe('All traffic goes through Remote.It Portland.')
    expect(select(page).dataset.disabled).toBe('true')
    expect(select(page).dataset.value).toBe('l-pdx')
    expect(lines(page)).toContain('Only someone who manages this device can change Route through.')
    offWith('l-office', 'Office')
    page = await render(['VIEW'])
    expect(routeStatus(page)).toBe('Off. Traffic goes out directly.')
    await click(choice(page, 'l-pat'))
    expect(setRoute).not.toHaveBeenCalled()
  })
})

describe('nothing shown', () => {
  it('where the API has no device exits or the device’s exit cannot be read, and nothing more is asked', async () => {
    for (const answer of ['UNSUPPORTED', 'ERROR', null]) {
      deviceRoute.mockClear().mockResolvedValue(answer)
      offered.mockClear()
      protect.mockClear()
      expect((await render()).textContent).toBe('')
      expect(deviceRoute).toHaveBeenCalledWith('LAPTOP')
      expect(offered).not.toHaveBeenCalled()
      expect(protect).not.toHaveBeenCalled()
    }
  })
})

describe('the account’s transfer this month, under the picker', () => {
  const usage = (page: HTMLElement) => page.querySelector('[data-usage]')?.textContent ?? null

  it('routed through one of Remote.It’s exits: the device owner’s; nothing while off', async () => {
    deviceRoute.mockResolvedValue(on(pdx))
    expect(usage(await render())).toBe('8.2 of 10 GB this month')
    expect(usageHint).toHaveBeenLastCalledWith('OWNER', 'exit', true)
    deviceRoute.mockResolvedValue(routeOf())
    offWith('l-pdx')
    expect(usage(await render())).toBeNull()
  })

  it('charged by the location’s policy, not by whose it is', async () => {
    deviceRoute.mockResolvedValue(on(offer('l-own-stage', 'Lab', OWNER, ['OWN'], false, 'STAGE')))
    expect(usage(await render())).toBe('8.2 of 10 GB this month')
    deviceRoute.mockResolvedValue(on(offer('l-r3-none', 'Remote.It lab', OWNER, ['PLAN'], true, 'NONE')))
    expect(usage(await render())).toBeNull()
  })

  it('none for an own exit, for no route, or for one who does not manage the device', async () => {
    deviceRoute.mockResolvedValue(on(office))
    expect(usage(await render())).toBeNull()
    deviceRoute.mockResolvedValue(routeOf())
    expect(usage(await render())).toBeNull()
    protect.mockResolvedValue({ on: true, route: 'l-pdx', routeName: null })
    expect(usage(await render(['VIEW']))).toBeNull()
    expect(usageHint).toHaveBeenLastCalledWith('OWNER', 'exit', false)
  })
})

describe('in words', () => {
  it('Route through’s state, as the menu says it', () => {
    const state = (fields: any) => ({
      on: true,
      exit: null,
      route: 'l-office',
      routeName: 'Office',
      dormant: false,
      carried: true,
      ...fields,
    })
    expect(statusLine(t, state({}), 'Office Mac', null)).toBe('All traffic goes through Office (device Office Mac).')
    expect(statusLine(t, state({}), undefined, null)).toBe('All traffic goes through Office.')
    expect(statusLine(t, state({ on: false }), undefined, null)).toBe('Off. Traffic goes out directly.')
    expect(statusLine(t, state({ dormant: true }), undefined, null)).toContain('Office has no device available')
    expect(statusLine(t, state({ carried: false }), undefined, null)).toContain('until a device of Office takes it')
    expect(
      statusLine(t, state({}), 'Office Mac', {
        label: 'Exit not working on this device',
        words: undefined,
        color: 'danger',
      })
    ).toBe('Exit not working on this device')
  })

  it('the route: the exit in use; else the one kept, named by the device, the exits offered, or its id', () => {
    expect(protectState(on(office), null, [], true)).toMatchObject({ on: true, route: 'l-office', routeName: 'Office' })
    expect(protectState(routeOf(), { on: false, route: 'l-office', routeName: null }, [office], true)).toMatchObject({
      on: false,
      route: 'l-office',
      routeName: 'Office',
    })
    expect(protectState(routeOf(), { on: false, route: 'l-gone', routeName: null }, [office], true).routeName).toBe(
      'l-gone'
    )
    // The device's word on alone counts for one who does not manage it: graphql tells a manager.
    expect(protectState(routeOf(), { on: true, route: 'l-office', routeName: null }, [], true).on).toBe(false)
    expect(protectState(routeOf(), { on: true, route: 'l-office', routeName: null }, [], false).on).toBe(true)
    expect(protectState(routeOf(), null, [], true)).toMatchObject({ on: false, route: null, routeName: null })
  })

  it('an exit offered, as the picker lists it', () => {
    const two = { devices: 2, carrying: 2, healthy: 2, draining: 0 }
    expect(choiceOf(t, null, { ...office, exit: { ...office.exit, serving: two } })).toEqual({
      key: 'l-office',
      name: 'Office',
      description: '2 devices',
      disabled: false,
    })
    expect(choiceOf(t, { allowed: [] }, pdx as any)).toMatchObject({ disabled: true })
    expect(choiceOf(t, { allowed: null }, pdx as any)).toEqual({
      key: 'l-pdx',
      name: 'Remote.It Portland',
      description: undefined,
      disabled: false,
    })
  })

  it('the exit not working: a code it does not know is said as not working, in the device’s words; words that are only the code, not repeated', () => {
    expect(exitErrorLine(t, null)).toBeNull()
    expect(exitErrorLine(t, { code: 'routes-held', message: 'routes-held', at: null })).toEqual({
      label: 'Exit not working on this device. Traffic is blocked.',
      words: undefined,
      color: 'warning',
    })
    expect(exitErrorLine(t, { code: 'dns-failed', message: 'its names could not be taken', at: null })).toEqual({
      label: 'Exit not working on this device',
      words: 'its names could not be taken',
      color: 'danger',
    })
  })
})

describe('an exit offered for the device, named', () => {
  it('remote.it’s by its name, by plan', () => {
    expect(choiceName(t, pdx)).toBe('Remote.It Portland')
  })

  it('the account’s own by its name, whatever else holds', () => {
    expect(choiceName(t, office)).toBe('Office')
    expect(choiceName(t, { ...office, exit: { ...office.exit, reasons: ['OWN', 'NETWORK'] } })).toBe('Office')
  })

  it('one shared with you, or reached by your role, by whose it is; one with no email by its name', () => {
    expect(choiceName(t, pats)).toBe('Pat exit · pat@example.com’s')
    expect(choiceName(t, { ...pats, exit: { ...pats.exit, reasons: ['ROLE'] } })).toBe('Pat exit · pat@example.com’s')
    expect(choiceName(t, { ...pats, exit: { ...pats.exit, reasons: ['SHARED', 'NETWORK'] } })).toBe(
      'Pat exit · pat@example.com’s'
    )
    expect(choiceName(t, { ...pats, owner: { id: 'PAT', email: null } })).toBe('Pat exit')
  })

  it('one its networks alone give it: said so', () => {
    expect(choiceName(t, router)).toBe('Home router · chosen by a network')
  })

  it('with no reasons said, by whose it is', () => {
    expect(choiceName(t, { ...router, exit: null })).toBe('Home router · ned@example.com’s')
  })
})

describe('who chose the exit, and the machine’s policy', () => {
  it('says who chose it: on the device, by whom; or in the portal', () => {
    expect(chosenLine(t, { ...none, setOnDevice: true, setOnDeviceBy: 'bob' })).toBe('Set on the device by bob')
    expect(chosenLine(t, { ...none, setOnDevice: true })).toBe('Set on the device')
    expect(chosenLine(t, { ...none, setOnDevice: false, setBy: { id: 'ANN', email: 'ann@example.com' } })).toBe(
      'Set in Remote.It by ann@example.com'
    )
    expect(chosenLine(t, { ...none, setBy: { id: 'ANN', email: null } })).toBeNull()
    expect(chosenLine(t, none)).toBeNull()
    expect(chosenLine(t, null)).toBeNull()
  })

  // Sign-ins per OS account (graphql-api docs/PROXY-GROUPS.md §15): the exit is the machine's, and one a signed-in
  // person chose on it ends at their sign-out.
  it('a choice made on the device by someone signed in there: ends at their sign-out; its administrator’s, said', () => {
    const onDevice = { ...none, setOnDevice: true, setOnDeviceBy: 'pat' }
    expect(chosenLine(t, { ...onDevice, setOnDeviceSignedIn: PAT })).toBe(
      'Set on the device by pat@example.com, until pat@example.com signs out'
    )
    expect(chosenLine(t, { ...onDevice, setOnDeviceSignedIn: { id: 'PAT', email: null } })).toContain('by PAT,')
    expect(chosenLine(t, { ...onDevice, setOnDeviceBy: 'root', setOnDeviceAdmin: true })).toBe(
      'Set on the device by root'
    )
    expect(chosenLine(t, { ...onDevice, setOnDeviceBy: null, setOnDeviceAdmin: true })).toBe(
      'Set on the device by its administrator'
    )
    // An API without them: as before.
    expect(chosenLine(t, onDevice)).toBe('Set on the device by pat')
  })

  it('an exit gone through on a person’s own access: lent to the whole machine, said so', () => {
    const pat = { ...none, location: uses(pats), setOnDevice: true, throughPerson: PAT }
    expect(lentLine(t, pat)).toBe('The whole device goes through Pat exit, pat@example.com’s exit')
    expect(lentLine(t, { ...pat, throughPerson: null })).toBeNull()
    expect(lentLine(t, { ...pat, location: null })).toBeNull()
  })

  it('says what the administrator decided', () => {
    expect(policyLine(t, none)).toBeNull()
    expect(policyLine(t, null)).toBeNull()
    expect(policyLine(t, { ...none, policy: 'local' })).toEqual({
      label: 'This device’s administrator keeps the exit local',
      hint: 'The exit is chosen on the device only. Remote.It can’t change it.',
    })
    expect(policyLine(t, { ...none, policy: 'never' })).toEqual({
      label: 'This device’s administrator allows no exit',
      hint: 'Set on the device: sudo remoteit-device policy',
    })
    expect(policyLine(t, { ...none, pinned: { id: 'l-office', name: 'Office' } })).toEqual({
      label: 'Fixed by this device’s administrator to Office',
      hint: 'The fixed exit holds over any chosen here.',
    })
    expect(
      policyLine(t, {
        ...none,
        allowed: [
          { id: 'l-office', name: 'Office' },
          { id: 'l-pdx', name: 'Remote.It Portland' },
        ],
      })
    ).toEqual({
      label: 'This device’s administrator allows only some exits',
      hint: 'Office, Remote.It Portland',
    })
    expect(policyLine(t, { ...none, allowed: [] })?.hint).toBe('None is allowed')
    // No exit at all holds over any exit pinned or allowed.
    expect(
      policyLine(t, {
        ...none,
        policy: 'never',
        pinned: { id: 'l-office', name: 'Office' },
        allowed: [{ id: 'l-office', name: 'Office' }],
      })?.label
    ).toBe('This device’s administrator allows no exit')
  })
})

// connectd's report while it cannot set the exit's routes on the machine (busybox's ip): graphql's DeviceRoute.error.
const FAILED =
  "the exit's routes could not be set: ip -4 route replace blackhole default metric 4096 table 29801: invalid argument '29801' to 'table'; this machine's traffic goes out directly, not through the exit"
const HELD =
  "the exit's routes could not be set: ip -4 rule add fwmark 0x1: invalid argument; the kill switch holds this machine's traffic"
