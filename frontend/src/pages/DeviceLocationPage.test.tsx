import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { deviceLocation, settings, told } = vi.hoisted(() => ({
  deviceLocation: vi.fn(async (_id: string) => null as any),
  settings: { proxy: undefined as any, reload: vi.fn(async () => {}) },
  told: vi.fn(),
}))
vi.mock('react-redux', () => ({ useSelector: (select: any) => select({}) }))
vi.mock('react-i18next', () => {
  const fill = (text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? '')
  return {
    useTranslation: () => ({
      t: (_key: string, a: any, b?: any) =>
        typeof a === 'string' ? fill(a, b) : fill(a.count === 1 ? a.defaultValue_one : a.defaultValue_other, a),
    }),
  }
})
vi.mock('../services/Context', async () => ({ DeviceContext: (await import('react')).createContext({}) }))
vi.mock('../services/graphQLDaemon', () => ({ UNSUPPORTED: 'UNSUPPORTED' }))
vi.mock('../services/graphQLLocations', () => ({ graphQLDeviceLocation: deviceLocation }))
vi.mock('../services/deviceCarries', () => ({ deviceMemberRead: () => told }))
vi.mock('../services/post', () => ({ post: vi.fn() }))
vi.mock('../services/graphQL', () => ({ graphQLBasicRequest: vi.fn(), graphQLGetErrors: vi.fn() }))
vi.mock('../components/DeviceSettingRow', () => ({ CONFIGURATION: 'configuration' }))
vi.mock('../hooks/useDeviceSettings', () => ({
  useDeviceSettings: () => ({
    setting: (name: string) => (name === 'proxy' ? settings.proxy : undefined),
    reload: settings.reload,
  }),
}))
vi.mock('../components/DeviceHeaderMenu', () => ({ DeviceHeaderMenu: ({ children }: any) => <>{children}</> }))
vi.mock('../components/ProxyAccessList', () => ({
  ProxyAccessList: ({ scope }: any) => <div data-visitors={scope.deviceId} />,
}))
vi.mock('../components/ListItemSetting', () => ({
  ListItemSetting: ({ label }: any) => <div data-setting>{label}</div>,
}))
vi.mock('../components/LoadingMessage', () => ({ LoadingMessage: () => <div data-loading /> }))
vi.mock('../components/Gutters', () => ({ Gutters: ({ children }: any) => <>{children}</> }))
vi.mock('../components/Notice', () => ({
  Notice: ({ children, severity }: any) => <div data-notice={severity}>{children}</div>,
}))
vi.mock('../components/Icon', () => ({ Icon: () => null }))
vi.mock('./DeviceExitFlowsPage', () => ({ DeviceExitFlows: () => <div data-flows /> }))
vi.mock('../components/DeviceSection', () => ({ DeviceSection: ({ children }: any) => <>{children}</> }))
// The member's row is its own test's (MemberListItem.test.tsx): here, what it was given, and an action's answer.
vi.mock('../components/MemberListItem', () => ({
  MemberListItem: ({ title, to, manage, lanSetOn, locationName, place, onChanged }: any) => (
    <div
      data-member-row
      data-to={to ?? ''}
      data-manage={manage ? 'yes' : 'no'}
      data-lan-set-on={lanSetOn ?? ''}
      data-location-name={locationName}
      data-local={place.proxy?.local ? 'yes' : 'no'}
    >
      {title}
      <button data-act onClick={() => onChanged(AFTER)} />
      <button data-remove onClick={() => onChanged(null)} />
    </div>
  ),
}))
vi.mock('../components/AddToLocationDialog', () => ({
  AddToLocationDialog: ({ device, onDone }: any) => (
    <>
      <button
        data-add-dialog={device.ownerId}
        onClick={() => onDone(MEMBER, { id: 'L1', name: 'Office' }, undefined)}
      />
      <button
        data-add-warned
        onClick={() => onDone(MEMBER, { id: 'L1', name: 'Office' }, 'The exit wasn’t turned on: no plan')}
      />
    </>
  ),
}))

import { DeviceLocationPage, proxyListeningLine } from './DeviceLocationPage'
import { DeviceContext } from '../services/Context'
import { member } from '../test/locationMember'
import type { DeviceSetting, DeviceSettingControl } from '../services/graphQLDeviceSettings'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const OFFICE = {
  id: 'L1',
  name: 'Office',
  label: 'office',
  remoteit: false,
  manage: true,
  settings: { activation: 'AFTER_HEALTHY', manualActivation: false, lan: true, offeredTo: 'GRANTS' },
  proxy: { host: 'office-acme.solo.r3proxy.com', local: false },
  exit: { dormant: false },
}
const MEMBER = member('MAC', { device: { id: 'MAC', name: 'Office Mac' }, location: OFFICE as any })
const AFTER = { ...MEMBER, state: 'DRAINING' }
const MAC = { id: 'MAC', name: 'Office Mac', permissions: ['VIEW', 'MANAGE'], shared: false, owner: { id: 'ACCOUNT' } }

const find = (selector: string) => document.body.querySelector(selector) as HTMLElement

async function render(device: any = MAC, state?: any) {
  document.body.innerHTML = ''
  const container = document.createElement('div')
  document.body.appendChild(container)
  await act(async () =>
    createRoot(container).render(
      <MemoryRouter initialEntries={[{ pathname: '/devices/MAC/location', state }]}>
        <DeviceContext.Provider value={{ device } as any}>
          <DeviceLocationPage />
        </DeviceContext.Provider>
      </MemoryRouter>
    )
  )
  await act(async () => {})
  return container
}

beforeEach(() => {
  settings.proxy = undefined
  settings.reload.mockClear()
  told.mockClear()
  deviceLocation.mockReset().mockResolvedValue(MEMBER)
})

describe('the device’s Location tab', () => {
  it('the location it serves, linked to its page, with its actions for whoever manages the device', async () => {
    await render()
    expect(deviceLocation).toHaveBeenCalledWith('MAC')
    // Whether it serves one is told for its tab, from this read too.
    expect(told).toHaveBeenCalledWith(MEMBER)
    const row = find('[data-member-row]')
    expect(row.textContent).toBe('Office')
    expect(row.getAttribute('data-to')).toBe('/locations/L1')
    expect(row.getAttribute('data-manage')).toBe('yes')
    expect(row.getAttribute('data-location-name')).toBe('Office')
    // Its local network is set on the location.
    expect(row.getAttribute('data-lan-set-on')).toBe('/locations/L1')
    expect(find('[data-visitors]').getAttribute('data-visitors')).toBe('MAC')
    expect(find('[data-flows]')).not.toBeNull()
    expect(find('[data-add-to-location]')).toBeNull()
  })

  it('a Remote.It location is linked like any other', async () => {
    deviceLocation.mockResolvedValue({ ...MEMBER, location: { ...OFFICE, id: 'L9', remoteit: true } })
    await render()
    expect(find('[data-member-row]').getAttribute('data-to')).toBe('/locations/L9')
  })

  it('no recent visitors where the location’s proxy server is off', async () => {
    deviceLocation.mockResolvedValue({ ...MEMBER, location: { ...OFFICE, proxy: null } })
    await render()
    expect(find('[data-visitors]')).toBeNull()
  })

  it('an action says where the device stands after, and reads it and its settings again', async () => {
    await render()
    deviceLocation.mockResolvedValue(AFTER)
    await act(async () => find('[data-act]').click())
    expect(find('[data-notice="info"]').textContent).toBe('Office Mac is now pausing.')
    expect(deviceLocation).toHaveBeenCalledTimes(2)
    // Its proxy server's listening follows its membership.
    expect(settings.reload).toHaveBeenCalled()
    await act(async () => find('[data-remove]').click())
    expect(find('[data-notice="info"]').textContent).toBe('Office Mac was removed from Office.')
  })

  it('one that serves none: "Add to a location", in its own account, saying where it was added', async () => {
    deviceLocation.mockResolvedValue(null)
    await render()
    expect(find('[data-no-location]').textContent).toContain('This device serves no location')
    expect(find('[data-visitors]')).toBeNull()
    expect(find('[data-flows]')).toBeNull()
    await act(async () => find('[data-add-to-location]').click())
    expect(find('[data-add-dialog]').getAttribute('data-add-dialog')).toBe('ACCOUNT')
    deviceLocation.mockResolvedValue(MEMBER)
    await act(async () => find('[data-add-dialog]').click())
    expect(find('[data-notice="info"]').textContent).toBe('Office Mac was added to Office.')
    expect(find('[data-member-row]')).not.toBeNull()
  })

  it('a role asked for and refused as it was added is said as a warning, here or handed on', async () => {
    deviceLocation.mockResolvedValue(null)
    await render()
    await act(async () => find('[data-add-to-location]').click())
    await act(async () => find('[data-add-warned]').click())
    expect(find('[data-notice="warning"]').textContent).toBe('The exit wasn’t turned on: no plan')
    await render(MAC, { warning: 'The proxy server wasn’t turned on: taken' })
    expect(find('[data-notice="warning"]').textContent).toBe('The proxy server wasn’t turned on: taken')
  })

  it('one who may not manage it: no actions, and graphql says its location to its managers alone', async () => {
    await render({ ...MAC, permissions: ['VIEW', 'CONNECT'] })
    expect(find('[data-member-row]').getAttribute('data-manage')).toBe('no')
    expect(find('[data-visitors]')).toBeNull()
    deviceLocation.mockResolvedValue(null)
    const page = await render({ ...MAC, permissions: ['VIEW'] })
    expect(page.textContent).toContain('Only people who manage this device see its location.')
    expect(find('[data-add-to-location]')).toBeNull()
  })

  it('an API without locations, or a failed read: said', async () => {
    deviceLocation.mockResolvedValue('UNSUPPORTED')
    expect((await render()).textContent).toContain('This server doesn’t have locations.')
    expect(told).not.toHaveBeenCalled()
    deviceLocation.mockResolvedValue('ERROR')
    expect((await render()).textContent).toContain('Couldn’t load this device’s location. Try again later.')
  })

  it('a proxy server’s member that is not listening says why', async () => {
    settings.proxy = { name: 'proxy', value: false, at: null, by: null, onDevice: false, control: 'off' }
    await render()
    expect(find('[data-setting]').textContent).toBe('Not listening: turned off on the device by its administrator')
    // Not where its machine refuses the role: its row says why.
    deviceLocation.mockResolvedValue({ ...MEMBER, refusals: [{ role: 'PROXY', reason: 'forbids the proxy role' }] })
    await render()
    expect(find('[data-setting]')).toBeNull()
  })
})

const proxySetting = (
  value: boolean,
  control: DeviceSettingControl,
  more: Partial<DeviceSetting> = {}
): DeviceSetting => ({
  name: 'proxy',
  value,
  at: '2026-10-05T17:04:05.123Z',
  by: null,
  onDeviceBy: null,
  onDevice: false,
  control,
  ...more,
})
const t = ((_key: string, text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? '')) as any

describe('a proxy’s listening, where it disagrees with its running one', () => {
  it('none where they agree, or where the API has no device settings', () => {
    expect(proxyListeningLine(t, true, proxySetting(true, 'cloud+local'))).toBeUndefined()
    expect(proxyListeningLine(t, false, proxySetting(false, 'cloud+local'))).toBeUndefined()
    expect(proxyListeningLine(t, true, undefined)).toBeUndefined()
  })

  it('running a proxy and not listening: why, from its control and who set it on the device', () => {
    expect(proxyListeningLine(t, true, proxySetting(true, 'off'))).toBe(
      'Not listening: turned off on the device by its administrator'
    )
    expect(proxyListeningLine(t, true, proxySetting(false, 'local', { onDevice: true, onDeviceBy: 'bob' }))).toBe(
      'Not listening: set only on the device, which keeps it off'
    )
    expect(proxyListeningLine(t, true, proxySetting(false, 'cloud+local', { onDevice: true, onDeviceBy: 'bob' }))).toBe(
      'Not listening: turned off on the device by bob'
    )
    expect(
      proxyListeningLine(t, true, proxySetting(false, 'cloud+local', { onDevice: true, onDeviceBy: 'configuration' }))
    ).toBe("Not listening: turned off in the device's configuration")
  })

  it('listening, though it runs no proxy', () => {
    expect(proxyListeningLine(t, false, proxySetting(false, 'on'))).toBe(
      'Listening, though not a proxy: turned on on the device by its administrator'
    )
    expect(proxyListeningLine(t, false, proxySetting(true, 'cloud+local', { onDevice: true, onDeviceBy: 'bob' }))).toBe(
      'Listening, though not a proxy: turned on on the device by bob'
    )
  })
})
