import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { MemoryRouter, Route } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const flags = vi.hoisted(() => ({
  sessions: true,
  carries: false,
  device: undefined as Partial<IDevice> | undefined,
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, text?: unknown) => (typeof text === 'string' ? text : key) }),
}))
vi.mock('react-redux', () => ({ useDispatch: () => ({ ui: {} }), useSelector: () => undefined }))
vi.mock('../hooks/useDeviceCarries', () => ({ useDeviceCarries: () => flags.carries }))
vi.mock('../hooks/useDeviceSettings', () => ({ useDeviceSettings: () => ({ setting: () => undefined }) }))
vi.mock('../hooks/useDeviceSessions', () => ({ useDeviceSessions: () => flags.sessions }))
vi.mock('../hooks/useDeviceSessionInfo', () => ({ useDeviceSessionInfo: () => undefined }))
vi.mock('../hooks/useVirtualDevices', () => ({ useVirtualDevices: () => false }))
vi.mock('../services/graphQLDeviceSettings', () => ({ servicesClosed: () => false }))
vi.mock('../components/DeviceProductNotice', () => ({ useProductHold: () => ({ enforced: false }) }))
vi.mock('../components/DeviceApps', () => ({ DeviceApps: () => <div data-device-apps /> }))
vi.mock('../components/AppTerminal', () => ({ AppTerminalButton: () => null }))
vi.mock('../components/ServiceMiniState', () => ({ ServiceMiniState: () => null }))
vi.mock('../components/HostedDevices', () => ({ AddVirtualDeviceRow: () => null }))
vi.mock('../components/AddFromNetwork', () => ({ AddFromNetwork: () => null }))
vi.mock('../buttons/AddServiceButton', () => ({ AddServiceButton: () => null }))
vi.mock('../buttons/ShareButton', () => ({ ShareButton: () => null }))
vi.mock('../components/LoadingMessage', () => ({ LoadingMessage: () => <div data-loading /> }))
vi.mock('../components/MobileUI', () => ({ MobileUI: () => null }))
vi.mock('../components/Title', () => ({ Title: ({ children }: { children?: React.ReactNode }) => <>{children}</> }))
vi.mock('../components/Icon', () => ({ Icon: () => null }))
vi.mock('../components/PageTabs', () => ({
  PageTabs: ({ value, children }: { value: string | false; children?: React.ReactNode }) => (
    <div data-device-tabs={String(value)}>{children}</div>
  ),
}))
vi.mock('../components/Container', () => ({
  Container: ({ header, children }: { header?: React.ReactNode; children?: React.ReactNode }) => (
    <div>
      {header}
      <main>{children}</main>
    </div>
  ),
}))
vi.mock('../components/ListItemLocation', () => ({
  ListItemLocation: ({ to, children }: { to?: string; children?: React.ReactNode }) => <a data-row={to}>{children}</a>,
}))

import { DeviceContext } from '../services/Context'
import { DeviceAppsPage } from './DeviceAppsPage'
import { DeviceServicesPage } from './DeviceServicesPage'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const DEVICE = {
  id: 'D1',
  name: 'Pi',
  accountId: 'A1',
  permissions: ['VIEW', 'MANAGE'],
  attributes: {},
  services: [{ id: 'S1', name: 'Terminal', type: 'SSH', port: 22, state: 'active' }],
}

describe('a device’s Apps tab', () => {
  let root: Root
  let container: HTMLDivElement
  let at = ''

  const render = (page: React.ReactNode, path: string, set: Partial<typeof flags> = {}) => {
    Object.assign(flags, { sessions: true, carries: false, device: DEVICE, ...set })
    act(() =>
      root.render(
        <MemoryRouter key={Math.random()} initialEntries={[path]}>
          <DeviceContext.Provider value={{ device: flags.device, connections: [] } as any}>
            {page}
          </DeviceContext.Provider>
          <Route
            render={({ location }) => {
              at = location.pathname
              return null
            }}
          />
        </MemoryRouter>
      )
    )
  }
  const tabs = () =>
    [...container.querySelectorAll('[data-device-tab]')].map(tab => tab.getAttribute('data-device-tab'))
  const selected = () => container.querySelector('[data-device-tabs]')?.getAttribute('data-device-tabs')
  const tab = (name: string) => container.querySelector(`[data-device-tab="${name}"]`) as HTMLElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('sits after Services, is the tab selected on its page, and holds the device’s apps', () => {
    render(<DeviceAppsPage />, '/devices/D1/apps')
    expect(tabs()).toEqual(['overview', 'services', 'apps', 'sharing', 'settings', 'activity'])
    expect(tab('apps').textContent).toBe('Apps')
    expect(selected()).toBe('apps')
    expect(container.querySelector('main [data-device-apps]')).not.toBeNull()
  })

  it('opens from any of the device’s tabs', () => {
    render(<DeviceServicesPage />, '/devices/D1/services')
    act(() => tab('apps').click())
    expect(at).toBe('/devices/D1/apps')
  })

  it('is on every device that can run apps, whatever it has and whoever looks', () => {
    render(<DeviceServicesPage />, '/devices/D1/services', { device: { ...DEVICE, permissions: ['VIEW'] } as any })
    expect(tabs()).toEqual(['overview', 'services', 'apps', 'settings', 'activity'])
  })

  it('is not on a virtual device, nor where devices run no apps', () => {
    render(<DeviceServicesPage />, '/devices/D1/services', { device: { ...DEVICE, virtual: true } as any })
    expect(tabs()).toEqual(['overview', 'services', 'sharing', 'settings', 'activity'])
    render(<DeviceServicesPage />, '/devices/D1/services', { sessions: false })
    expect(tabs()).toEqual(['overview', 'services', 'sharing', 'settings', 'activity'])
  })

  it('leaves Services with the device’s services and no apps', () => {
    render(<DeviceServicesPage />, '/devices/D1/services')
    expect(selected()).toBe('services')
    expect(container.querySelector('[data-row="/devices/D1/S1/connect"]')?.textContent).toContain('Terminal')
    expect(container.querySelector('[data-device-apps]')).toBeNull()
  })
})
