import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'

// Admin → Remote.It locations, its Locations tab: each of Remote.It's locations linking to its Location page, with
// what it does, and the line saying where they are managed.
const { locations } = vi.hoisted(() => ({ locations: vi.fn() }))
vi.mock('../services/adminRemoteitLocations', () => ({ remoteitLocations: locations }))
vi.mock('../services/graphQLLocations', () => ({
  rolesOn: (l: any) => [l.proxy && 'PROXY', l.exit && 'EXIT'].filter(Boolean),
}))
vi.mock('../services/graphQLDaemon', () => ({ UNSUPPORTED: 'UNSUPPORTED' }))
vi.mock('../components/ListItemLocation', () => ({
  ListItemLocation: ({ to, title, subtitle }: any) => (
    <a data-to={to}>
      <span data-title>{title}</span>
      <span data-subtitle>{subtitle}</span>
    </a>
  ),
}))
vi.mock('../components/LoadingMessage', () => ({ LoadingMessage: () => <div data-testid="loading" /> }))
vi.mock('../components/Gutters', () => ({ Gutters: ({ children }: any) => <div>{children}</div> }))
vi.mock('../components/Notice', () => ({ Notice: ({ children }: any) => <div data-notice>{children}</div> }))

import { AdminLocations, locationLine } from './AdminLocations'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const PORTLAND = {
  id: 'L1',
  name: 'Portland',
  proxy: { host: 'pdx1a-r3.example.com' },
  exit: { since: '2026-01-01' },
  devices: [{ device: { id: 'D1' } }, { device: { id: 'D2' } }],
  place: { provider: 'AWS us-west-2' },
}
const IDLE = { id: 'L2', name: 'Spare', proxy: null, exit: null, devices: [{ device: { id: 'D3' } }], place: null }

async function render() {
  document.body.innerHTML = ''
  const container = document.createElement('div')
  document.body.appendChild(container)
  await act(async () =>
    createRoot(container).render(
      <MemoryRouter>
        <AdminLocations />
      </MemoryRouter>
    )
  )
  return container
}

beforeEach(() => locations.mockReset().mockResolvedValue([PORTLAND, IDLE]))

describe('AdminLocations', () => {
  it('lists each, linking to its Location page, and says where they are managed', async () => {
    const c = await render()
    expect([...c.querySelectorAll('[data-to]')].map(a => a.getAttribute('data-to'))).toEqual([
      '/locations/L1',
      '/locations/L2',
    ])
    expect([...c.querySelectorAll('[data-subtitle]')].map(s => s.textContent)).toEqual([
      'proxy server and exit · 2 devices · AWS us-west-2',
      'no role on · 1 device',
    ])
    expect(c.querySelector('[data-testid="managed-under"]')!.textContent).toContain('Remote.It account')
  })

  it('says when there are none, and when they could not be read', async () => {
    locations.mockResolvedValue([])
    expect((await render()).textContent).toContain('None you can see.')
    locations.mockResolvedValue('ERROR')
    expect((await render()).querySelector('[data-notice]')!.textContent).toBe("Could not read Remote.It's locations.")
  })

  it('says a location’s line with one role on', () => {
    expect(locationLine({ ...IDLE, exit: { since: 'x' } } as any)).toBe('exit · 1 device')
  })
})
