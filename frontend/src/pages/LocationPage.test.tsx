import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Location } from '../services/graphQLLocations'

const api = vi.hoisted(() => ({
  read: vi.fn(async (_id: string) => null as any),
  rename: vi.fn(async (_location: string, _name: string) => ({ id: 'L1' } as any)),
  place: vi.fn(async (_location: string, _place: any) => ({ id: 'L1' } as any)),
  settings: vi.fn(async (_location: string, _settings: any, _confirm?: boolean) => ({ id: 'L1' } as any)),
  proxy: vi.fn(async (_location: string, _on: boolean, _options?: any) => ({ id: 'L1' } as any)),
  exit: vi.fn(async (_location: string, _on: boolean, _confirm?: boolean) => ({ id: 'L1' } as any)),
  remove: vi.fn(async (_location: string, _confirm?: boolean) => true as any),
  leave: vi.fn(async (_location: string) => true as any),
  addTag: vi.fn(async (_location: string, _names: string[]) => true as any),
  removeTag: vi.fn(async (_location: string, _names: string[]) => true as any),
  network: vi.fn(async (_networkId: string, _location: string, _available: boolean) => true as any),
}))
const { push, route, inline } = vi.hoisted(() => ({
  push: vi.fn(),
  route: { locationID: 'L1' },
  // Each inline field's props, by its label: its value, its check and its save.
  inline: {} as Record<string, any>,
}))
// No store here: no account is locked, none let in (hooks/useAccountLocked).
vi.mock('react-redux', () => ({ useSelector: (select: any) => select({}) }))
vi.mock('react-router-dom', () => ({ useHistory: () => ({ push }), useParams: () => route }))
vi.mock('../services/graphQLDaemon', () => ({ UNSUPPORTED: 'UNSUPPORTED' }))
vi.mock('../services/graphQLLocations', () => ({
  graphQLLocation: api.read,
  graphQLRenameLocation: api.rename,
  graphQLSetLocationPlace: api.place,
  graphQLSetLocationSettings: api.settings,
  graphQLSetLocationProxy: api.proxy,
  graphQLSetLocationExit: api.exit,
  graphQLDeleteLocation: api.remove,
  graphQLLeaveLocationShare: api.leave,
  graphQLAddLocationTag: api.addTag,
  graphQLRemoveLocationTag: api.removeTag,
  graphQLSetNetworkLocation: api.network,
  isRefused: (value: any) => !!value && typeof value === 'object' && 'reason' in value,
  asksConfirm: (reason: string) => /\bwith confirm$/.test(reason.trim()),
}))
vi.mock('../services/graphQLProxy', () => ({ endpointAddress: (endpoint: any) => endpoint.url }))
vi.mock('../helpers/publicAddressWords', () => ({
  kindLabel: (_t: any, kind: string) => kind.toUpperCase(),
  whoMayUse: () => 'Anyone',
  expiresLine: () => 'Permanent',
  madeBy: (_t: any, endpoint: any) => (endpoint.createdBy ? `Made by ${endpoint.createdBy.email}` : ''),
}))
// The list beside the page is the store's (hooks/useAccountStore.ts): here, its being read again.
vi.mock('./LocationsPage', () => ({ LocationTitle: ({ location }: any) => <>{location.name}</> }))
// A member is CarrierRow's own, and adding one RunDevicePicker's (both their tests'): here, what each was given, and
// their ways back.
vi.mock('../components/CarrierRow', () => ({
  CarrierRow: ({ member, location, onChanged }: any) => (
    <div data-member={member.device.id} data-of={location.id}>
      <button data-acted onClick={() => onChanged(member)} />
    </div>
  ),
}))
vi.mock('../components/RunDevicePicker', () => ({
  RunDevicePicker: ({ location, onAdded, onClose }: any) => (
    <div data-picker={location.id}>
      <button data-added onClick={() => onAdded({ device: { id: 'D9', name: 'New' } })} />
      <button data-picker-close onClick={onClose} />
    </div>
  ),
}))
vi.mock('../components/ProxyKindChoice', () => ({
  ProxyKindChoice: ({ local, onChange }: any) => (
    <button data-kind={local ? 'local' : 'internet'} onClick={() => onChange(!local)} />
  ),
}))
vi.mock('../components/ProxyOwnName', () => ({
  ProxyOwnName: ({ location }: any) => <div data-own-name={location.proxy.ownName?.name ?? 'none'} />,
}))
vi.mock('../components/ProxyAccessList', () => ({
  ProxyAccessList: ({ scope, devices }: any) => (
    <div data-visitors-of={scope.location} data-devices={Object.values(devices).join('|')} />
  ),
}))
vi.mock('../components/EndpointLocalAddresses', () => ({ EndpointLocalAddresses: () => null }))
vi.mock('../components/LocationShareDialog', () => ({
  LocationShareDialog: ({ location, open, onChanged }: any) =>
    open ? (
      <div data-share-dialog={location.id}>
        <button data-shared onClick={onChanged} />
      </div>
    ) : null,
}))
vi.mock('../components/LocationTagEditor', () => ({
  LocationTagEditor: ({ location, onAdd, onRemove }: any) => (
    <div data-tag-editor={location.tags.map((tag: ITag) => tag.name).join('|')}>
      <button data-tag-add onClick={() => onAdd({ name: 'prod', color: 2 })} />
      {location.tags.map((tag: ITag) => (
        <button key={tag.name} data-tag-remove={tag.name} onClick={() => onRemove(tag)} />
      ))}
    </div>
  ),
}))
vi.mock('../components/LocationMoveDialog', () => ({
  LocationMoveDialog: ({ location, what }: any) => <div data-moving={what} data-from={location.id} />,
}))
vi.mock('../components/InlineTextFieldSetting', () => ({
  InlineTextFieldSetting: (props: any) => {
    inline[props.label] = props
    return <div data-inline={props.label} data-value={props.value} />
  },
}))
// A setting's choice: its value, and each value a button that chooses it — disabled where offered so.
vi.mock('../components/SelectSetting', () => ({
  SelectSetting: ({ label, value, values, disabled, onChange, ...props }: any) => (
    <div data-select={props['data-setting']} data-value={value}>
      {label}
      {values.map((each: any) => (
        <button
          key={each.key}
          data-choose={each.key}
          disabled={disabled || each.disabled}
          onClick={() => onChange(each.key)}
        >
          {each.name}
        </button>
      ))}
    </div>
  ),
}))
// A setting row, by its role, move or icon: its label, its line, and its button — or its switch, on or off.
vi.mock('../components/ListItemSetting', () => ({
  ListItemSetting: ({
    icon,
    label,
    subLabel,
    button,
    buttonDisabled,
    toggle,
    disabled,
    onButtonClick,
    onClick,
    ...props
  }: any) => (
    <div data-item={props['data-role'] ?? props['data-move'] ?? (props['data-delete'] ? 'delete' : icon)}>
      <span data-label>{label}</span>
      <span data-sub-label>{subLabel}</span>
      {toggle !== undefined && <button data-toggle={toggle ? 'on' : 'off'} disabled={disabled} onClick={onClick} />}
      {button && (
        <button data-button disabled={buttonDisabled} onClick={onButtonClick}>
          {button}
        </button>
      )}
    </div>
  ),
}))
vi.mock('../components/ListItemLocation', () => ({
  ListItemLocation: ({ to, title, children }: any) => (
    <div data-location={to}>
      {title}
      {children}
    </div>
  ),
}))
vi.mock('../components/Confirm', () => ({
  Confirm: ({ open, title, action, disabled, children, onConfirm, onDeny }: any) =>
    open ? (
      <div data-confirm>
        <div data-confirm-title>{title}</div>
        {children}
        <button data-confirm-action disabled={disabled} onClick={onConfirm}>
          {action}
        </button>
        <button data-deny onClick={onDeny} />
      </div>
    ) : null,
}))
vi.mock('../components/Notice', () => ({
  Notice: ({ children, severity = 'info' }: any) => <div data-notice={severity}>{children}</div>,
}))
vi.mock('../components/Container', () => ({
  Container: ({ header, children }: any) => (
    <div>
      <div data-header>{header}</div>
      {children}
    </div>
  ),
}))
vi.mock('../components/Title', () => ({ Title: ({ children }: any) => <span data-title>{children}</span> }))
vi.mock('../components/Gutters', () => ({ Gutters: ({ children }: any) => <>{children}</> }))
vi.mock('../components/LoadingMessage', () => ({ LoadingMessage: () => <div data-loading /> }))
vi.mock('../components/Icon', () => ({ Icon: () => null }))
vi.mock('../buttons/IconButton', () => ({
  IconButton: ({ title, onClick, disabled }: any) => (
    <button data-icon-button={title} disabled={disabled} onClick={onClick} />
  ),
}))
vi.mock('react-i18next', () => {
  const fill = (text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? '')
  return {
    useTranslation: () => ({
      t: (_key: string, a: any, b?: any) =>
        typeof a === 'string' ? fill(a, b) : fill(a.count === 1 ? a.defaultValue_one : a.defaultValue_other, a),
    }),
  }
})

import { LocationPage, coordinatesOf } from './LocationPage'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const ME = { id: 'ACCOUNT', email: 'me@example.com' }
const PAT = { id: 'PAT', email: 'pat@example.com' }
const SETTINGS = {
  offeredTo: 'GRANTS',
  dns: 'DEVICE_ADDRESSES',
  activation: 'AFTER_HEALTHY',
  manualActivation: false,
  lan: false,
  lanRefusal: null,
  policy: 'NONE',
  pool: false,
}
const PROXY = {
  host: 'office-acme.r3proxy.com',
  publicEndpoints: true,
  local: false,
  localNetwork: null,
  endpointCount: 1,
  certificate: 'ready',
  ownName: null,
  endpoints: [
    {
      id: 'E1',
      url: 'https://pi-acme.r3proxy.com',
      kind: 'https',
      localAddresses: [],
      createdBy: { id: 'U2', email: 'pat@example.com' },
    },
  ],
}
const EXIT = {
  since: '2026-11-01T00:00:00Z',
  offered: true,
  reasons: ['OWN'],
  dormant: false,
  users: 3,
  serving: { devices: 2, carrying: 1, healthy: 1, draining: 0 },
}
const member = (id: string) => ({ device: { id, name: `Device ${id}` }, serves: ['EXIT'], state: 'ACTIVE' })

const location = (more: any = {}): Location =>
  ({
    id: 'L1',
    name: 'Office',
    label: 'office',
    remoteit: false,
    owner: ME,
    manage: true,
    created: '2026-11-01T00:00:00Z',
    place: { latitude: 45.5, longitude: -122.7, provider: 'Portland' },
    proxy: PROXY,
    exit: EXIT,
    devices: [member('D1'), member('D2')],
    access: [],
    tags: [{ name: 'lab', color: 1 }],
    networks: [{ id: 'N1', name: 'Home' }],
    products: [],
    ...more,
    settings: { ...SETTINGS, ...more.settings },
  } as any)

let root: Root | undefined
async function render(read: any = location()) {
  api.read.mockResolvedValue(read)
  if (root) await act(async () => root!.unmount())
  document.body.innerHTML = ''
  const container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => root!.render(<LocationPage />))
}
const $ = (selector: string) => document.body.querySelector(selector) as HTMLElement | null
const item = (key: string) => $(`[data-item="${key}"]`)
const toggle = (key: string) => (item(key)?.querySelector('[data-toggle]') ?? null) as HTMLButtonElement | null
const button = (key: string) => (item(key)?.querySelector('[data-button]') ?? null) as HTMLButtonElement | null
const choose = (setting: string, value: string) =>
  $(`[data-select="${setting}"] [data-choose="${value}"]`) as HTMLButtonElement
const confirm = () => $('[data-confirm]')
const click = (element: Element | null) => act(async () => (element as HTMLElement).click())
const error = () => $('[data-notice="error"]')?.textContent

beforeEach(() => {
  route.locationID = 'L1'
  for (const each of Object.values(api)) each.mockReset()
  for (const each of [api.rename, api.place, api.settings, api.proxy, api.exit]) each.mockResolvedValue({ id: 'L1' })
  for (const each of [api.remove, api.leave, api.addTag, api.removeTag, api.network]) each.mockResolvedValue(true)
  push.mockReset()
  for (const key of Object.keys(inline)) delete inline[key]
})

describe('a location’s page', () => {
  it('loads it by its id, and says why there is none: not seen, not read, or not on this server', async () => {
    api.read.mockReturnValue(new Promise(() => undefined))
    await act(async () => {
      document.body.innerHTML = ''
      const container = document.createElement('div')
      document.body.appendChild(container)
      root = createRoot(container)
      root.render(<LocationPage />)
    })
    expect($('[data-loading]')).not.toBeNull()
    expect(api.read).toHaveBeenCalledWith('L1')
    await render(null)
    expect($('[data-notice="info"]')?.textContent).toBe('This location doesn’t exist, or you can’t see it.')
    await render('ERROR')
    expect(error()).toBe('Couldn’t load this location. Try again.')
    await render('UNSUPPORTED')
    expect($('[data-notice="info"]')?.textContent).toBe('Locations aren’t available on this server.')
  })

  it('heads with its name, its label and its roles', async () => {
    await render()
    expect($('[data-title]')?.textContent).toBe('Office')
    expect($('[data-summary]')?.textContent).toBe('office · Proxy server and exit')
  })
})

describe('its roles, for whoever manages it', () => {
  it('says each: the proxy server’s host and reach, public addresses, the exit’s devices carrying and users', async () => {
    await render()
    expect(item('proxy')?.querySelector('[data-sub-label]')?.textContent).toBe('office-acme.r3proxy.com · Internet')
    expect(toggle('proxy')?.getAttribute('data-toggle')).toBe('on')
    expect(toggle('public')?.getAttribute('data-toggle')).toBe('on')
    expect(item('exit')?.querySelector('[data-sub-label]')?.textContent).toBe(
      '1 of 2 devices carrying · 3 devices route through it'
    )
    expect(toggle('exit')?.getAttribute('data-toggle')).toBe('on')
  })

  it('turns the proxy server on, Internet or Local network chosen first', async () => {
    await render(location({ proxy: null }))
    expect(toggle('public')).toBeNull()
    expect($('[data-endpoints]')).toBeNull()
    await click(toggle('proxy'))
    expect(api.proxy).not.toHaveBeenCalled()
    expect($('[data-confirm-title]')?.textContent).toBe('Turn on the proxy server of Office?')
    await click($('[data-kind]'))
    await click($('[data-confirm-action]'))
    expect(api.proxy).toHaveBeenCalledWith('L1', true, { local: true })
    expect(api.read).toHaveBeenCalledTimes(2)
  })

  it('turns the exit on at once', async () => {
    await render(location({ exit: null }))
    await click(toggle('exit'))
    expect(api.exit).toHaveBeenCalledWith('L1', true)
  })

  it('turning the exit on with its LAN open asks first: its users reach the devices’ networks again', async () => {
    await render(location({ exit: null, settings: { lan: true } }))
    await click(toggle('exit'))
    expect(api.exit).not.toHaveBeenCalled()
    expect($('[data-confirm-title]')?.textContent).toBe('Open the devices’ local networks?')
    await click($('[data-confirm-action]'))
    expect(api.exit).toHaveBeenCalledWith('L1', true)
  })

  it('a role turned off that graphql refuses unless confirmed: its words asked, then made again confirmed', async () => {
    api.exit
      .mockResolvedValueOnce({
        reason: 'Office is the exit of 3 devices: turning it off ends their exit — turn it off with confirm',
      })
      .mockResolvedValueOnce({ id: 'L1' })
    await render()
    await click(toggle('exit'))
    expect(api.exit).toHaveBeenCalledWith('L1', false, false)
    expect($('[data-confirm-title]')?.textContent).toBe('Turn off the exit of Office?')
    expect($('[data-asking]')?.textContent).toBe(
      'Office is the exit of 3 devices: turning it off ends their exit — turn it off with confirm'
    )
    await click($('[data-confirm-action]'))
    expect(api.exit).toHaveBeenLastCalledWith('L1', false, true)
    expect(confirm()).toBeNull()
    expect(error()).toBeUndefined()

    api.proxy.mockResolvedValueOnce({
      reason: 'Office’s proxy has 1 public endpoint: turning it off removes it — turn it off with confirm',
    })
    await click(toggle('proxy'))
    expect(api.proxy).toHaveBeenCalledWith('L1', false, { confirm: false })
    await click($('[data-confirm-action]'))
    expect(api.proxy).toHaveBeenLastCalledWith('L1', false, { confirm: true })

    // Public addresses are the proxy role's setting: set among the location's settings, never by turning it on.
    const publicRefusal = {
      reason: 'Office’s proxy has 1 public endpoint: taking no public endpoints removes it — do it with confirm',
    }
    api.settings.mockResolvedValueOnce(publicRefusal)
    await click(toggle('public'))
    expect(api.settings).toHaveBeenCalledWith('L1', { publicEndpoints: false }, false)
    expect($('[data-asking]')?.textContent).toBe(publicRefusal.reason)
    await click($('[data-deny]'))
    expect(confirm()).toBeNull()
    expect(api.settings).toHaveBeenCalledTimes(1)

    api.settings.mockResolvedValueOnce(publicRefusal)
    await click(toggle('public'))
    await click($('[data-confirm-action]'))
    expect(api.settings).toHaveBeenLastCalledWith('L1', { publicEndpoints: false }, true)
    expect(api.proxy).toHaveBeenCalledTimes(2)
  })

  it('confirmed and refused again: graphql’s words said, or that it was not changed', async () => {
    api.exit
      .mockResolvedValueOnce({ reason: 'it has users — turn it off with confirm' })
      .mockResolvedValueOnce({ reason: '' })
    await render()
    await click(toggle('exit'))
    await click($('[data-confirm-action]'))
    expect(error()).toBe('Couldn’t save the change. Try again.')
  })

  it('warns while no device carries its exit', async () => {
    await render(location({ exit: { ...EXIT, dormant: true } }))
    expect($('[data-notice="warning"]')?.textContent).toBe(
      'No device is carrying this exit right now. Devices routing through it go direct.'
    )
  })
})

describe('its devices', () => {
  it('one row each, given the location; a change there reads it again', async () => {
    await render()
    expect([...document.body.querySelectorAll('[data-member]')].map(row => row.getAttribute('data-member'))).toEqual([
      'D1',
      'D2',
    ])
    expect($('[data-member="D1"]')?.getAttribute('data-of')).toBe('L1')
    await click($('[data-member="D1"] [data-acted]'))
    expect(api.read).toHaveBeenCalledTimes(2)
  })

  it('Add device opens the picker for it; each device added reads it again, the picker open until Done', async () => {
    await render(location({ devices: [] }))
    expect($('[data-devices]')?.textContent).toContain('No device yet.')
    await click($('[data-add]'))
    expect($('[data-picker]')?.getAttribute('data-picker')).toBe('L1')
    // Each device added reads the location again; the picker stays open with what the batch refused, until Done.
    await click($('[data-added]'))
    expect($('[data-picker]')).not.toBeNull()
    expect(api.read).toHaveBeenCalledTimes(2)
    await click($('[data-picker-close]'))
    expect($('[data-picker]')).toBeNull()
  })
})

describe('who can use it', () => {
  it('its shares, networks and tags, each changed there', async () => {
    await render(location({ access: [{ user: PAT, sharedBy: ME, created: '2026-11-02T00:00:00Z' }] }))
    expect(item('user-group')?.querySelector('[data-label]')?.textContent).toBe('Shared with pat@example.com')
    await click(button('user-group'))
    expect($('[data-share-dialog]')?.getAttribute('data-share-dialog')).toBe('L1')
    await click($('[data-shared]'))
    expect(api.read).toHaveBeenCalledTimes(2)
    await click($('[data-icon-button="Remove from Home"]'))
    expect(api.network).toHaveBeenCalledWith('N1', 'L1', false)
    await click($('[data-tag-add]'))
    expect(api.addTag).toHaveBeenCalledWith('L1', ['prod'])
    await click($('[data-tag-remove="lab"]'))
    expect(api.removeTag).toHaveBeenCalledWith('L1', ['lab'])
  })

  it('hidden for a location offered by plan: it takes no shares, tags or network offers', async () => {
    await render(location({ settings: { offeredTo: 'PLAN' } }))
    expect($('[data-who]')).toBeNull()
    expect($('[data-tag-editor]')).toBeNull()
  })
})

describe('its settings', () => {
  it('its name: one over 255 bytes of UTF-8 said at once; trimmed; the same name not sent', async () => {
    await render()
    expect(inline.Name.validate('é'.repeat(128))).toBe('Use a shorter name. A name can be at most 255 bytes.')
    expect(inline.Name.validate('é'.repeat(127))).toBeUndefined()
    await act(async () => inline.Name.onSave('Office'))
    expect(api.rename).not.toHaveBeenCalled()
    await act(async () => inline.Name.onSave('  Front office '))
    expect(api.rename).toHaveBeenCalledWith('L1', 'Front office')
  })

  it('a refusal is said in graphql’s words, or that it was not changed', async () => {
    api.rename.mockResolvedValueOnce({ reason: 'A name is 1 to 255 bytes' }).mockResolvedValueOnce({ reason: '' })
    await render()
    await act(async () => inline.Name.onSave('Lab'))
    expect(error()).toBe('A name is 1 to 255 bytes')
    await act(async () => inline.Name.onSave('Lab'))
    expect(error()).toBe('Couldn’t save the change. Try again.')
  })

  it('its place: the provider line, its coordinates kept', async () => {
    await render()
    expect(inline.Place.value).toBe('Portland')
    await act(async () => inline.Place.onSave(' AWS us-west-2 '))
    expect(api.place).toHaveBeenCalledWith('L1', { provider: 'AWS us-west-2', latitude: 45.5, longitude: -122.7 })
  })

  it('its coordinates: read and set as latitude, longitude, the provider kept; cleared when emptied', async () => {
    await render()
    expect(inline.Coordinates.value).toBe('45.5, -122.7')
    await act(async () => inline.Coordinates.onSave(' 50.11, 8.68 '))
    expect(api.place).toHaveBeenLastCalledWith('L1', { provider: 'Portland', latitude: 50.11, longitude: 8.68 })
    await act(async () => inline.Coordinates.onSave(''))
    expect(api.place).toHaveBeenLastCalledWith('L1', { provider: 'Portland', latitude: null, longitude: null })
  })

  it('coordinates typed: two numbers in range, or none', () => {
    expect(coordinatesOf('45.52, -122.68')).toEqual({ latitude: 45.52, longitude: -122.68 })
    expect(coordinatesOf('')).toEqual({ latitude: null, longitude: null })
    expect(coordinatesOf('91, 0')).toBeUndefined()
    expect(coordinatesOf('45.52')).toBeUndefined()
    expect(coordinatesOf('north, east')).toBeUndefined()
  })

  it('one choice for each setting, each sent alone', async () => {
    await render()
    await click(choose('offeredTo', 'PLAN'))
    expect(api.settings).toHaveBeenLastCalledWith('L1', { offeredTo: 'PLAN' })
    await click(choose('dns', 'HEALTH_CHECKED'))
    expect(api.settings).toHaveBeenLastCalledWith('L1', { dns: 'HEALTH_CHECKED' })
    await click(choose('activation', 'AT_ONCE'))
    expect(api.settings).toHaveBeenLastCalledWith('L1', { activation: 'AT_ONCE' })
    await click(choose('manualActivation', 'on'))
    expect(api.settings).toHaveBeenLastCalledWith('L1', { manualActivation: true })
    await click(choose('policy', 'STAGE'))
    expect(api.settings).toHaveBeenLastCalledWith('L1', { policy: 'STAGE' })
    await click(choose('lan', 'off'))
    expect(api.settings).toHaveBeenLastCalledWith('L1', { lan: false })
  })

  it('a value only Remote.It staff may set is offered, and graphql’s refusal said', async () => {
    api.settings.mockResolvedValue({ reason: 'Only Remote.It staff can offer a location by plan' })
    await render()
    await click(choose('offeredTo', 'PLAN'))
    expect(error()).toBe('Only Remote.It staff can offer a location by plan')
  })

  it('pool only with offeredTo PLAN; neither pool nor HEALTH_CHECKED for a local proxy server', async () => {
    await render()
    expect($('[data-select="pool"]')).toBeNull()
    await render(location({ settings: { offeredTo: 'PLAN' } }))
    await click(choose('pool', 'on'))
    expect(api.settings).toHaveBeenLastCalledWith('L1', { pool: true })
    await render(
      location({ settings: { offeredTo: 'PLAN' }, proxy: { ...PROXY, local: true, localNetwork: '192.168.1.0/24' } })
    )
    expect($('[data-select="pool"]')).toBeNull()
    expect($('[data-select="dns"] [data-choose="HEALTH_CHECKED"]')).toBeNull()
    expect(item('proxy')?.querySelector('[data-sub-label]')?.textContent).toBe(
      'office-acme.r3proxy.com · Local network 192.168.1.0/24'
    )
  })

  it('opening the devices’ local networks is asked first; refused where it can’t be, with why', async () => {
    await render()
    await click(choose('lan', 'on'))
    expect(api.settings).not.toHaveBeenCalled()
    expect($('[data-confirm-title]')?.textContent).toBe('Open the devices’ local networks?')
    await click($('[data-confirm-action]'))
    expect(api.settings).toHaveBeenCalledWith('L1', { lan: true })
    await render(location({ settings: { lanRefusal: 'Pat’s NAS serves it, and you don’t manage it' } }))
    expect(choose('lan', 'on').disabled).toBe(true)
    expect($('[data-lan-refusal]')?.textContent).toBe(
      'You can’t turn this on. Pat’s NAS serves it, and you don’t manage it'
    )
  })
})

describe('its proxy server’s own name, public addresses and visitors', () => {
  it('each for whoever manages it; its public addresses listed with Add public address', async () => {
    await render()
    expect($('[data-own-name]')).not.toBeNull()
    expect($('[data-endpoint="E1"]')?.textContent).toContain('https://pi-acme.r3proxy.com')
    expect($('[data-endpoint="E1"]')?.textContent).toContain('HTTPS · Anyone · Permanent · Made by pat@example.com')
    expect($('[data-location="/public-addresses/new"]')).not.toBeNull()
    expect($('[data-visitors-of]')?.getAttribute('data-visitors-of')).toBe('L1')
    expect($('[data-visitors-of]')?.getAttribute('data-devices')).toBe('Device D1|Device D2')
  })
})

describe('moving and deleting', () => {
  it('moves its users, or its public addresses, to another location: the dialog says first', async () => {
    await render()
    await click(button('users'))
    expect($('[data-moving]')?.getAttribute('data-moving')).toBe('users')
    await render(location({ devices: [] }))
    await click(button('endpoints'))
    expect($('[data-moving]')?.getAttribute('data-moving')).toBe('endpoints')
    await render(location({ exit: { ...EXIT, users: 0 }, proxy: { ...PROXY, endpointCount: 0 } }))
    expect(item('users')).toBeNull()
    expect(item('endpoints')).toBeNull()
  })

  it('its public addresses move only once it has no devices: said, and the button held', async () => {
    await render()
    expect(button('endpoints')?.disabled).toBe(true)
    expect(item('endpoints')?.textContent).toContain('Remove its devices first.')
  })

  it('deleted once confirmed, and gone to the list', async () => {
    await render(location({ devices: [] }))
    await click(button('delete'))
    expect($('[data-confirm-title]')?.textContent).toBe('Delete Office?')
    await click($('[data-confirm-action]'))
    expect(api.remove).toHaveBeenCalledWith('L1', false)
    expect(push).toHaveBeenCalledWith('/locations')
  })

  it('refused while it has devices: graphql’s words, nothing asked; where it asks to confirm, deleted confirmed', async () => {
    api.remove.mockResolvedValueOnce({ reason: 'Office has 2 devices: take them out first' })
    await render()
    await click(button('delete'))
    await click($('[data-confirm-action]'))
    expect(api.remove).toHaveBeenCalledTimes(1)
    expect(confirm()).toBeNull()
    expect(error()).toBe('Office has 2 devices: take them out first')
    expect(push).not.toHaveBeenCalled()

    api.remove.mockResolvedValueOnce({
      reason: 'Office is the exit of 3 devices: deleting it ends their exit — delete it with confirm',
    })
    api.remove.mockResolvedValueOnce(true)
    await click(button('delete'))
    await click($('[data-confirm-action]'))
    expect($('[data-confirm-title]')?.textContent).toBe('Delete Office anyway?')
    await click($('[data-confirm-action]'))
    expect(api.remove).toHaveBeenLastCalledWith('L1', true)
    expect(push).toHaveBeenCalledWith('/locations')
  })
})

describe('for someone it is not theirs to manage', () => {
  const sharee = (more: any = {}) =>
    location({
      manage: false,
      owner: PAT,
      proxy: null,
      devices: [],
      tags: [],
      networks: null,
      access: [{ user: ME, sharedBy: PAT, created: '2026-11-02T00:00:00Z' }],
      exit: { ...EXIT, users: 0, serving: null },
      ...more,
    })

  it('a sharee: whose it is, its exit, and leaving it — nothing to change', async () => {
    await render(sharee())
    expect($('[data-summary]')?.textContent).toBe('office · Exit · Shared with you by pat@example.com')
    expect(item('proxy')).toBeNull()
    expect(toggle('exit')).toBeNull()
    expect(item('exit')?.querySelector('[data-sub-label]')?.textContent).toBe('Ready')
    for (const section of ['devices', 'who', 'settings', 'manage', 'visitors'])
      expect($(`[data-${section}]`), section).toBeNull()
    await click($('[data-share] [data-button]'))
    expect($('[data-confirm-title]')?.textContent).toBe('Leave Office?')
    await click($('[data-confirm-action]'))
    expect(api.leave).toHaveBeenCalledWith('L1')
    expect(push).toHaveBeenCalledWith('/locations')
  })

  it('leaving refused: graphql’s words, and it stays', async () => {
    api.leave.mockResolvedValue({ reason: 'It is no longer shared with you' })
    await render(sharee())
    await click($('[data-share] [data-button]'))
    await click($('[data-confirm-action]'))
    expect(error()).toBe('It is no longer shared with you')
    expect(push).not.toHaveBeenCalled()
  })

  it('one of Remote.It’s offered to you: who runs it, where, and how to use it', async () => {
    await render(
      sharee({
        remoteit: true,
        owner: { id: 'REMOTEIT', email: null },
        access: [],
        settings: { offeredTo: 'PLAN' },
        place: { latitude: null, longitude: null, provider: 'AWS us-west-2' },
      })
    )
    expect($('[data-summary]')?.textContent).toBe('office · Exit')
    expect(item('shield-check')?.textContent).toBe('Remote.It runs and looks after this locationAWS us-west-2')
    expect(item('arrow-right-from-bracket')?.textContent).toContain('choose it under Route through')
    expect($('[data-share]')).toBeNull()
  })
})
