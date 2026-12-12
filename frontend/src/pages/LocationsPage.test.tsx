import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Location } from '../services/graphQLLocations'

const { store, base, offered, access } = vi.hoisted(() => ({
  store: { value: undefined as any },
  base: { value: undefined as any },
  offered: vi.fn(async (_deviceId?: string) => [] as any),
  access: { manages: true, admin: false },
}))
// The account's locations and its base are the store's (hooks/useAccountStore.ts): here, what it holds now.
vi.mock('../hooks/useAccountLocations', () => ({
  useAccountLocations: () => ({ value: store.value, reload: vi.fn() }),
  useAccountProxyBase: () => ({ value: base.value, reload: vi.fn() }),
}))
vi.mock('../hooks/useDeviceDisable', () => ({ useDisabledDevicesAccess: () => access.manages }))
vi.mock('../hooks/useAccountAdmin', () => ({ useAccountAdmin: () => access.admin }))
vi.mock('../services/graphQLDaemon', () => ({ UNSUPPORTED: 'UNSUPPORTED' }))
vi.mock('../services/graphQLLocations', () => ({
  graphQLOfferedLocations: offered,
}))
// A row: where it leads, its icon's colour, its name and its line, and what it holds.
vi.mock('../components/ListItemLocation', () => ({
  ListItemLocation: ({ to, icon, title, subtitle, children, ...props }: any) => (
    <div data-row={props['data-location']} data-to={to} data-color={icon?.props?.color}>
      <div data-name>{title}</div>
      <div data-line>{subtitle}</div>
      {children}
    </div>
  ),
}))
vi.mock('../components/Tags', () => ({
  Tags: ({ tags, onClick, onDelete }: any) => (
    <span data-tags={tags.map((tag: ITag) => tag.name).join('|')}>
      {tags.map((tag: ITag) => (
        <span key={tag.name}>
          {onClick && <button data-tag={tag.name} onClick={() => onClick(tag)} />}
          {onDelete && <button data-untag={tag.name} onClick={() => onDelete(tag)} />}
        </span>
      ))}
    </span>
  ),
}))
vi.mock('../components/NetworkSectionIntro', () => ({
  NetworkSectionIntro: ({ intro, action, to }: any) => (
    <div data-intro={to}>
      {intro}
      {action && <a data-action={to}>{action}</a>}
    </div>
  ),
}))
vi.mock('../components/Container', () => ({
  Container: ({ header, children }: any) => (
    <div>
      <div data-header>{header}</div>
      {children}
    </div>
  ),
}))
vi.mock('../components/Gutters', () => ({ Gutters: ({ children }: any) => <>{children}</> }))
vi.mock('../components/LoadingMessage', () => ({ LoadingMessage: () => <div data-loading /> }))
vi.mock('../components/Notice', () => ({
  Notice: ({ children, severity = 'info' }: any) => <div data-notice={severity}>{children}</div>,
}))
vi.mock('../components/Icon', () => ({ Icon: () => null }))
vi.mock('react-i18next', () => {
  const fill = (text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? '')
  return {
    useTranslation: () => ({
      t: (_key: string, a: any, b?: any) =>
        typeof a === 'string' ? fill(a, b) : fill(a.count === 1 ? a.defaultValue_one : a.defaultValue_other, a),
    }),
  }
})

import { LocationsPage } from './LocationsPage'
import { locationsChanged } from '../services/locationChanges'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const ME = { id: 'ACCOUNT', email: 'me@example.com' }
const PAT = { id: 'PAT', email: 'pat@example.com' }
const LAB = { name: 'lab', color: 1 }

const member = (id: string, state = 'ACTIVE') =>
  ({
    device: { id, name: id },
    serves: ['EXIT'],
    refusals: [],
    state,
    joining: false,
    disabled: false,
    checks: [],
  } as any)

const location = (id: string, name: string, more: Partial<Location> = {}): Location =>
  ({
    id,
    name,
    label: name.toLowerCase(),
    remoteit: false,
    owner: ME,
    manage: true,
    created: '2026-11-01T00:00:00Z',
    place: null,
    settings: { offeredTo: 'GRANTS' },
    proxy: null,
    exit: null,
    devices: [],
    access: [],
    tags: [],
    ...more,
  } as any)

const PROXY = { host: 'office-acme.r3proxy.com', local: false } as any
const EXIT = { offered: true, dormant: false, users: 0, serving: null } as any

let root: Root | undefined
async function render() {
  if (root) await act(async () => root!.unmount())
  document.body.innerHTML = ''
  const container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => root!.render(<LocationsPage />))
}
const $ = (selector: string) => document.body.querySelector(selector) as HTMLElement | null
const rows = (section: string) =>
  [...document.body.querySelectorAll(`[data-${section}] [data-row]`)].map(row => [
    row.getAttribute('data-row'),
    row.querySelector('[data-name]')?.textContent,
    row.querySelector('[data-line]')?.textContent,
  ])

beforeEach(() => {
  store.value = { own: [], shared: [] }
  base.value = undefined
  access.manages = true
  access.admin = false
  offered.mockReset().mockResolvedValue([])
})

describe('the Locations page', () => {
  it('loads, then says why there is nothing: not on this server, or not read', async () => {
    store.value = undefined
    await render()
    expect($('[data-loading]')).not.toBeNull()
    store.value = 'UNSUPPORTED'
    await render()
    expect($('[data-notice="info"]')?.textContent).toBe('Locations aren’t available on this server.')
    store.value = 'ERROR'
    await render()
    expect($('[data-notice="error"]')?.textContent).toBe('Couldn’t load your locations. Try again.')
  })

  it('offers Create location to whoever may manage, and says there are none yet', async () => {
    await render()
    expect($('[data-action]')?.getAttribute('data-action')).toBe('/locations/new')
    expect($('[data-action]')?.textContent).toBe('Create location')
    expect($('[data-empty]')).not.toBeNull()
    access.manages = false
    await render()
    expect($('[data-action]')).toBeNull()
  })

  it('lists your locations: roles on · devices · place, each to its page, lit while a device carries it', async () => {
    store.value = {
      own: [
        location('L1', 'Office', {
          proxy: PROXY,
          exit: EXIT,
          devices: [member('D1'), member('D2', 'DRAINING')],
          place: { latitude: null, longitude: null, provider: 'Portland' },
        }),
        location('L2', 'Lab', { exit: { ...EXIT, serving: { devices: 1, carrying: 0, healthy: 0, draining: 0 } } }),
        location('L3', 'Spare'),
        location('L4', 'Printers', { proxy: { ...PROXY, local: true }, devices: [member('D3')] }),
      ],
      shared: [],
    }
    await render()
    expect(rows('own')).toEqual([
      ['L1', 'Office', 'Proxy server and exit · 2 devices · Portland'],
      ['L2', 'Lab', 'Exit · No devices'],
      ['L3', 'Spare', 'No roles on · No devices'],
      ['L4', 'PrintersLocal network', 'Proxy server · 1 device'],
    ])
    expect($('[data-row="L1"]')?.getAttribute('data-to')).toBe('/locations/L1')
    expect($('[data-row="L1"]')?.getAttribute('data-color')).toBe('primary')
    expect($('[data-row="L2"]')?.getAttribute('data-color')).toBe('grayDark')
    expect($('[data-empty]')).toBeNull()
  })

  it('narrows your locations to a tag clicked, and back', async () => {
    store.value = {
      own: [location('L1', 'Office', { tags: [LAB] }), location('L2', 'Lab')],
      shared: [],
    }
    await render()
    await act(async () => $('[data-tag="lab"]')!.click())
    expect(rows('own').map(([id]) => id)).toEqual(['L1'])
    expect($('[data-tag-filter]')?.getAttribute('data-tag-filter')).toBe('lab')
    await act(async () => $('[data-tag-filter] [data-untag="lab"]')!.click())
    expect(rows('own').map(([id]) => id)).toEqual(['L1', 'L2'])
  })

  it('lists those shared with you, then Remote.It’s offered to you and not listed already, badged', async () => {
    const remoteit = location('R1', 'Portland', {
      remoteit: true,
      manage: false,
      owner: { id: 'REMOTEIT', email: null },
      exit: EXIT,
      settings: { offeredTo: 'PLAN' } as any,
      place: { latitude: 45.5, longitude: -122.7, provider: 'AWS us-west-2' },
    })
    const shared = location('S1', 'Pat’s exit', { owner: PAT, manage: false, exit: EXIT })
    store.value = { own: [], shared: [shared] }
    offered.mockResolvedValue([remoteit, { ...shared, remoteit: false }, location('X1', 'Other', { remoteit: false })])
    await render()
    expect(rows('shared')).toEqual([['S1', 'Pat’s exit', 'Exit']])
    expect(rows('remoteit')).toEqual([['R1', 'PortlandRemote.It', 'Exit · AWS us-west-2']])
    expect($('[data-row="R1"] [data-remoteit-badge]')).not.toBeNull()
    expect($('[data-row="S1"] [data-remoteit-badge]')).toBeNull()

    // A change to locations, made anywhere: Remote.It's offered are read again, one no longer offered gone.
    offered.mockResolvedValue([])
    await act(async () => locationsChanged())
    expect(rows('remoteit')).toEqual([])
  })

  it('links the account’s own domain to an admin of the account, at /locations/base', async () => {
    base.value = null
    await render()
    expect($('[data-proxy-base]')).toBeNull()
    access.admin = true
    await render()
    expect($('[data-proxy-base]')?.getAttribute('data-proxy-base')).toBe('none')
    expect($('[data-proxy-base] [data-to]')?.getAttribute('data-to')).toBe('/locations/base')
    expect($('[data-proxy-base] [data-name]')?.textContent).toBe('Not set up')
  })
})
