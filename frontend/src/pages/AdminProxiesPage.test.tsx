import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'

// Admin → Remote.It locations as tabs: Locations · Access log · Exit flows · Limits & policy · Usage, the tab in the
// URL's ?view=, each tab its own sections; Locations, Access log, Usage and Exit flows shown whatever became of the
// exit policy.
const { policy } = vi.hoisted(() => ({ policy: vi.fn() }))
vi.mock('../services/graphQLExitPolicy', () => ({
  graphQLExitPolicy: policy,
  graphQLSetExitPolicy: vi.fn(),
  graphQLSetExitSuspended: vi.fn(),
}))
vi.mock('../services/graphQLDaemon', () => ({ UNSUPPORTED: 'UNSUPPORTED' }))
vi.mock('./AdminLocations', () => ({ AdminLocations: () => <div data-section="locations" /> }))
vi.mock('./AdminProxyAccess', () => ({ AdminProxyAccess: () => <div data-section="access" /> }))
vi.mock('./AdminProxyLimits', () => ({ AdminProxyLimits: () => <div data-section="limits" /> }))
vi.mock('./AdminTransferUsage', () => ({ AdminTransferUsage: () => <div data-section="usage" /> }))
vi.mock('./AdminExitFlows', () => ({ AdminExitFlows: () => <div data-section="flows" /> }))
vi.mock('../components/InlineTextFieldSetting', () => ({
  InlineTextFieldSetting: ({ label }: any) => <div data-setting>{label}</div>,
}))
vi.mock('../buttons/ConfirmIconButton', () => ({ ConfirmIconButton: ({ title }: any) => <button>{title}</button> }))
vi.mock('../components/Timestamp', () => ({ Timestamp: () => <span>then</span> }))
vi.mock('../components/Icon', () => ({ Icon: () => null }))
vi.mock('../components/Notice', () => ({ Notice: ({ children }: any) => <div data-notice>{children}</div> }))
vi.mock('../components/LoadingMessage', () => ({ LoadingMessage: () => <div>loading</div> }))
vi.mock('../components/Gutters', () => ({ Gutters: ({ children }: any) => <div>{children}</div> }))
vi.mock('../components/Container', () => ({
  Container: ({ header, children }: any) => (
    <div>
      {header}
      {children}
    </div>
  ),
}))

import { AdminProxiesPage, proxiesView } from './AdminProxiesPage'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const POLICY = {
  blockTcp: [],
  blockUdp: [],
  flowsPerSecond: 0,
  logDays: 30,
  accessLogDays: 14,
  updated: null,
  updatedBy: null,
  suspensions: [],
}

let location: { pathname: string; search: string }

async function render(at = '/admin/proxies') {
  const container = document.createElement('div')
  document.body.appendChild(container)
  await act(async () =>
    createRoot(container).render(
      <MemoryRouter initialEntries={[at]}>
        <AdminProxiesPage />
        <Route
          path="*"
          render={props => {
            location = props.location
            return null
          }}
        />
      </MemoryRouter>
    )
  )
  return container
}

const sections = (c: HTMLElement) => [...c.querySelectorAll('[data-section]')].map(e => e.getAttribute('data-section'))
const tab = (c: HTMLElement, name: string) => c.querySelector<HTMLElement>(`[data-tab="${name}"]`)!

describe('AdminProxiesPage', () => {
  beforeEach(() => {
    policy.mockReset()
    policy.mockResolvedValue(POLICY)
  })

  it('reads the tab from ?view=, the Locations tab without one', () => {
    expect(proxiesView('')).toBe('locations')
    expect(proxiesView('?view=access')).toBe('access')
    expect(proxiesView('?view=flows')).toBe('flows')
    expect(proxiesView('?view=limits')).toBe('limits')
    expect(proxiesView('?view=usage')).toBe('usage')
    expect(proxiesView('?view=proxies')).toBe('locations')
    expect(proxiesView('?view=nonsense')).toBe('locations')
  })

  it('shows five tabs, the Locations tab first, with Remote.It’s locations alone', async () => {
    const c = await render()
    expect(c.querySelector('h1')!.textContent).toBe('Remote.It locations')
    expect([...c.querySelectorAll('[data-tab]')].map(t => t.textContent)).toEqual([
      'Locations',
      'Access log',
      'Exit flows',
      'Limits & policy',
      'Usage',
    ])
    expect(tab(c, 'locations').getAttribute('aria-selected')).toBe('true')
    expect(sections(c)).toEqual(['locations'])
    expect(c.textContent).not.toContain('Suspended accounts')
  })

  it('switches tab into the URL, each with its own sections', async () => {
    const c = await render()

    await act(async () => tab(c, 'access').click())
    expect(location.search).toBe('?view=access')
    expect(sections(c)).toEqual(['access'])
    expect(tab(c, 'access').getAttribute('aria-selected')).toBe('true')

    await act(async () => tab(c, 'flows').click())
    expect(location.search).toBe('?view=flows')
    expect(sections(c)).toEqual(['flows'])

    await act(async () => tab(c, 'limits').click())
    expect(location.search).toBe('?view=limits')
    expect(sections(c)).toEqual(['limits'])
    expect(c.textContent).toContain('Exits: refused')
    expect(c.textContent).toContain('Days the access log is kept')
    expect(c.textContent).toContain('Suspended accounts')

    await act(async () => tab(c, 'usage').click())
    expect(location.search).toBe('?view=usage')
    expect(sections(c)).toEqual(['usage'])

    await act(async () => tab(c, 'locations').click())
    expect(location.pathname).toBe('/admin/proxies')
    expect(location.search).toBe('')
    expect(sections(c)).toEqual(['locations'])
  })

  it('lands on the tab the URL names', async () => {
    const c = await render('/admin/proxies?view=limits')
    expect(tab(c, 'limits').getAttribute('aria-selected')).toBe('true')
    expect(sections(c)).toEqual(['limits'])
  })

  it('shows every tab but Limits & policy when the exit policy could not be read, and that one says so', async () => {
    policy.mockResolvedValue('ERROR')
    const c = await render('/admin/proxies?view=usage')
    expect(sections(c)).toEqual(['usage'])
    await act(async () => tab(c, 'locations').click())
    expect(sections(c)).toEqual(['locations'])
    await act(async () => tab(c, 'access').click())
    expect(sections(c)).toEqual(['access'])
    await act(async () => tab(c, 'flows').click())
    expect(sections(c)).toEqual(['flows'])
    await act(async () => tab(c, 'limits').click())
    expect(sections(c)).toEqual([])
    expect(c.textContent).toContain('Could not read the exit policy.')
  })
})
