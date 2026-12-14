import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Switch, useLocation } from 'react-router-dom'
import { describe, it, expect, vi } from 'vitest'

const { carries } = vi.hoisted(() => ({ carries: { value: false as boolean | undefined } }))

vi.mock('../hooks/useDeviceCarries', () => ({ useDeviceCarries: () => carries.value }))
vi.mock('../components/LoadingMessage', () => ({ LoadingMessage: () => <div data-loading /> }))
vi.mock('../services/Context', async () => ({
  DeviceContext: (await import('react')).createContext({ device: { id: 'D1' } }),
}))
vi.mock('../store', () => ({}))
vi.mock('../pages/ScanPage', () => ({}))
vi.mock('../pages/DeviceDiscoverPage', () => ({}))
vi.mock('./ServiceRouter', () => ({}))
vi.mock('../selectors/devices', () => ({}))
vi.mock('../pages/ServiceAddPage', () => ({}))
vi.mock('../pages/DeviceDetailPage', () => ({}))
vi.mock('../pages/DeviceUsersPage', () => ({}))
vi.mock('../pages/DeviceEditPage', () => ({}))
vi.mock('../pages/DeviceLocationPage', () => ({}))
vi.mock('../pages/DeviceServicesPage', () => ({}))
vi.mock('../pages/DeviceActivityPage', () => ({}))
vi.mock('../hooks/useDeviceSessions', () => ({}))
vi.mock('../components/DynamicPanel', () => ({}))
vi.mock('../pages/DevicePage', () => ({}))
vi.mock('../pages/SharePage', () => ({}))
vi.mock('../components/Panel', () => ({}))
vi.mock('react-redux', () => ({}))
vi.mock('../pages/DeviceTransferPage', () => ({}))
vi.mock('../pages/DeviceAppCatalogPage', () => ({}))
vi.mock('../pages/DeviceAppPage', () => ({}))

import { LEGACY_PATH, LegacyRedirect } from './DeviceRouter'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const Where: React.FC = () => <div data-where>{useLocation().pathname}</div>

async function land(path: string) {
  const el = document.createElement('div')
  await act(async () =>
    createRoot(el).render(
      <MemoryRouter initialEntries={[path]}>
        <Switch>
          <Route path={LEGACY_PATH}>
            <LegacyRedirect />
          </Route>
          <Route>
            <Where />
          </Route>
        </Switch>
      </MemoryRouter>
    )
  )
  return el
}

const at = async (path: string) => (await land(path)).querySelector('[data-where]')!.textContent

describe('old device addresses', () => {
  it.each([
    ['details', '/devices/D1/overview'],
    ['edit', '/devices/D1/settings'],
    ['users', '/devices/D1/sharing'],
    ['logs', '/devices/D1/activity'],
    ['agent', '/devices/D1/settings/agent'],
    ['runs', '/devices/D1/location'],
    ['exit', '/devices/D1/location'],
    ['exit/runs', '/devices/D1/location'],
    ['exit/flows', '/devices/D1/activity/flows'],
    ['exit-flows', '/devices/D1/activity/flows'],
  ])('/devices/D1/%s lands on %s', async (page, target) => {
    carries.value = false
    expect(await at(`/devices/D1/${page}`)).toBe(target)
  })

  it('on a member, exit flows land on its Location tab', async () => {
    carries.value = true
    expect(await at('/devices/D1/exit-flows')).toBe('/devices/D1/location/flows')
    expect(await at('/devices/D1/exit/flows')).toBe('/devices/D1/location/flows')
    expect(await at('/devices/D1/runs')).toBe('/devices/D1/location')
  })

  it('exit flows wait while it is not yet known whether the device is a member', async () => {
    carries.value = undefined
    expect((await land('/devices/D1/exit-flows')).querySelector('[data-loading]')).not.toBeNull()
    expect((await land('/devices/D1/exit/flows')).querySelector('[data-loading]')).not.toBeNull()
    expect(await at('/devices/D1/exit')).toBe('/devices/D1/location')
  })

  it('a service id is not taken for an old address', async () => {
    carries.value = false
    expect(await at('/devices/D1/80:00:00:00:01:00:00:01')).toBe('/devices/D1/80:00:00:00:01:00:00:01')
  })
})
