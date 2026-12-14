import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { read, removed, pushed, opened, usage } = vi.hoisted(() => ({
  read: vi.fn(async (_accountId?: string): Promise<any> => ({ addresses: [], devices: 0, total: 0 })),
  removed: vi.fn(async (_id: string): Promise<any> => ({})),
  pushed: vi.fn(),
  opened: vi.fn(),
  usage: { value: null as null | { text: string; over: boolean } },
}))
// Portland charges public transfer as the stage's (policy STAGE); Office, the account's own, does not.
const store = vi.hoisted(() => ({
  active: 'ACCOUNT',
  accounts: {} as { locks?: Record<string, boolean>; letIn?: number },
}))
vi.mock('react-redux', () => ({ useSelector: (select: any) => select(store) }))
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: () => store.active }))
vi.mock('react-router-dom', () => ({ useHistory: () => ({ push: pushed }) }))
vi.mock('../services/graphQLDaemon', () => ({ UNSUPPORTED: 'UNSUPPORTED' }))
vi.mock('../services/graphQLPublicAddresses', () => ({ graphQLPublicAddresses: read }))
vi.mock('../services/graphQLProxy', () => ({
  // As graphQLProxy's own: a removal answered says so, and every list of addresses reads again.
  graphQLRemoveEndpoint: async (id: string) => {
    const result = await removed(id)
    void (await import('../services/endpointChanges')).endpointsChanged()
    return result
  },
  endpointAddress: (endpoint: any) => (endpoint.kind === 'https' ? endpoint.url : `${endpoint.host}:${endpoint.port}`),
}))
vi.mock('../services/browser', () => ({ windowOpen: opened }))
vi.mock('../components/TransferUsage', () => ({
  useTransferUsageHint: (_accountId: string, _kind: string, shown: boolean) => (shown ? usage.value : null),
  TransferUsageHintText: ({ hint }: any) => <span data-usage>{hint.text}</span>,
}))
vi.mock('../buttons/CopyIconButton', () => ({ CopyIconButton: ({ value }: any) => <button data-copy={value} /> }))
vi.mock('../buttons/IconButton', () => ({
  IconButton: ({ title, onClick }: any) => (
    <button data-open onClick={onClick}>
      {title}
    </button>
  ),
}))
vi.mock('../buttons/ConfirmIconButton', () => ({
  ConfirmIconButton: ({ onClick, confirmProps }: any) => (
    <button data-remove data-confirm={confirmProps.title} onClick={onClick} />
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
vi.mock('../components/Title', () => ({ Title: ({ children }: any) => <span data-title>{children}</span> }))
vi.mock('../components/Gutters', () => ({ Gutters: ({ children }: any) => <>{children}</> }))
vi.mock('../components/LoadingMessage', () => ({ LoadingMessage: () => <div data-loading /> }))
vi.mock('../components/Notice', () => ({
  Notice: ({ children, severity = 'info', ...props }: any) => (
    <div data-notice={severity} data-partial={props['data-partial'] ? '' : undefined}>
      {children}
    </div>
  ),
}))
vi.mock('../components/Link', () => ({ Link: ({ to, children }: any) => <a data-to={to}>{children}</a> }))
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

import { PublicAddressesPage } from './PublicAddressesPage'
import { endpointsChanged } from '../services/endpointChanges'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const address = (id: string, more: any = {}) => ({
  id,
  serviceId: `S-${id}`,
  location: {
    id: 'L1',
    name: 'Portland',
    remoteit: true,
    settings: { policy: 'STAGE' },
    proxy: { host: 'pdx1a-r3.example', local: false },
  },
  kind: 'https',
  lifetime: 'permanent',
  access: 'signed-in',
  lockedIp: null,
  allow: null,
  host: `${id}.example`,
  port: null,
  url: `https://${id}.example`,
  localAddresses: [],
  created: '2026-11-01',
  createdBy: null,
  expires: null,
  device: { id: 'D1', name: 'lab-printer' },
  service: { id: `S-${id}`, name: 'web' },
  ...more,
})

let root: Root
let host: HTMLDivElement
const render = async () => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => root.render(<PublicAddressesPage />))
}
const text = () => host.textContent ?? ''

beforeEach(() => {
  read.mockReset()
  removed.mockReset().mockResolvedValue({})
  pushed.mockReset()
  opened.mockReset()
  usage.value = null
  act(() => root?.unmount())
  document.body.innerHTML = ''
})

describe('public addresses', () => {
  it('says which is a service’s web address, with no expiry and no remove: its next visit makes it again', async () => {
    read.mockResolvedValue({
      addresses: [address('w', { webAddress: true, lifetime: 'temporary', expires: '2026-12-01T00:00:00Z' })],
      devices: 1,
      total: 1,
    })
    await render()
    const row = host.querySelector('[data-address]')!
    expect(row.querySelector('[data-who]')!.textContent).toBe(
      'Web address · People who may connect, signed in · At Portland'
    )
    expect(row.querySelector('[data-remove]')).toBeNull()
    expect(row.querySelector('[data-copy]')).not.toBeNull()
  })

  it('lists every address with its service, device, who may use it, when it expires and who made it', async () => {
    read.mockResolvedValue({
      addresses: [
        address('a', { createdBy: { id: 'U1', email: 'pat@example.com' } }),
        address('b', {
          createdBy: { id: 'ORG-1', email: null },
          kind: 'tcp',
          host: 'pdx1a-r3.example',
          port: 30001,
          url: 'tcp://pdx1a-r3.example:30001',
          access: 'public',
          lifetime: 'temporary',
          expires: null,
          location: {
            id: 'L2',
            name: 'Office',
            remoteit: false,
            settings: { policy: 'NONE' },
            proxy: { host: 'office-acme.example', local: false },
          },
          device: { id: 'D2', name: 'nas' },
          service: { id: 'S2', name: 'smb' },
        }),
      ],
      devices: 2,
      total: 2,
    })
    await render()
    expect(read).toHaveBeenCalledWith('ACCOUNT')
    const rows = host.querySelectorAll('[data-address]')
    expect(rows.length).toBe(2)
    expect(rows[0].textContent).toContain('https://a.example')
    expect(rows[0].textContent).toContain('web')
    expect(rows[0].textContent).toContain('lab-printer')
    expect(rows[0].textContent).toContain(
      'People who may connect, signed in · Never expires · At Portland · Made by pat@example.com'
    )
    expect(rows[0].querySelector('a')?.getAttribute('data-to')).toBe('/devices/D1/S-a')
    expect(rows[1].textContent).toContain('pdx1a-r3.example:30001')
    expect(rows[1].textContent).toContain('Anyone with the address · Expires when unused · At Office · Made by ORG-1')
  })

  it('copies any address, opens only a web one, and removes one after confirming, then reads them again', async () => {
    read.mockResolvedValue({
      addresses: [address('a'), address('b', { kind: 'udp', host: 'h', port: 1, url: 'udp://h:1' })],
      devices: 1,
      total: 1,
    })
    await render()
    const rows = host.querySelectorAll('[data-address]')
    expect(rows[0].querySelector('[data-copy]')?.getAttribute('data-copy')).toBe('https://a.example')
    expect(rows[1].querySelector('[data-open]')).toBeNull()
    await act(async () => (rows[0].querySelector('[data-open]') as HTMLButtonElement).click())
    expect(opened).toHaveBeenCalledWith('https://a.example', '_blank', true)
    expect(rows[0].querySelector('[data-remove]')?.getAttribute('data-confirm')).toBe('Remove this public address?')
    await act(async () => (rows[0].querySelector('[data-remove]') as HTMLButtonElement).click())
    expect(removed).toHaveBeenCalledWith('a')
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('a removal that fails is said', async () => {
    read.mockResolvedValue({ addresses: [address('a')], devices: 1, total: 1 })
    removed.mockResolvedValue('ERROR')
    await render()
    await act(async () => (host.querySelector('[data-remove]') as HTMLButtonElement).click())
    expect(text()).toContain('Couldn’t remove the address. Try again.')
  })

  it('none yet: says what one is for, with Add public address, which starts from choosing a service', async () => {
    read.mockResolvedValue({ addresses: [], devices: 3, total: 3 })
    await render()
    expect(host.querySelector('[data-empty]')?.textContent).toContain('No public addresses yet')
    const add = [...host.querySelectorAll('button')].filter(button => button.textContent === 'Add public address')
    expect(add.length).toBe(1)
    await act(async () => add[0].click())
    expect(pushed).toHaveBeenCalledWith('/public-addresses/new')
  })

  it('says when the account has more devices than were read', async () => {
    read.mockResolvedValue({ addresses: [address('a')], devices: 1000, total: 1500 })
    await render()
    expect(text()).toContain('Showing addresses for the first 1000 of your 1500 devices.')
  })

  it('shows the month’s public transfer where an address is on a location that charges it', async () => {
    read.mockResolvedValue({ addresses: [address('a')], devices: 1, total: 1 })
    usage.value = { text: '1.2 of 5 GB this month', over: false }
    await render()
    expect(host.querySelector('[data-usage]')?.textContent).toBe('1.2 of 5 GB this month')
    expect(text()).toContain('Public transfer this month, charged to your plan')
  })

  it('no transfer where every address is on a location that does not charge it, or there are none', async () => {
    usage.value = { text: '1.2 of 5 GB this month', over: false }
    read.mockResolvedValue({
      addresses: [
        address('a', {
          location: { id: 'L2', name: 'Office', remoteit: false, settings: { policy: 'NONE' }, proxy: null },
        }),
      ],
      devices: 1,
      total: 1,
    })
    await render()
    expect(host.querySelector('[data-usage]')).toBeNull()
    act(() => root.unmount())
    read.mockResolvedValue({ addresses: [], devices: 1, total: 1 })
    await render()
    expect(host.querySelector('[data-usage]')).toBeNull()
  })

  it('loading, a server without them, and a failed read', async () => {
    read.mockReturnValue(new Promise(() => {}))
    await render()
    expect(host.querySelector('[data-loading]')).not.toBeNull()
    act(() => root.unmount())
    read.mockResolvedValue('UNSUPPORTED')
    await render()
    expect(text()).toContain('Public addresses aren’t available on this server.')
    act(() => root.unmount())
    read.mockResolvedValue('ERROR')
    await render()
    expect(host.querySelector('[data-notice="error"]')?.textContent).toBe(
      'Couldn’t load your public addresses. Try again.'
    )
  })

  it('an answer from before the account was let in, landing last, is not shown over the one read since', async () => {
    let refuse: (value: unknown) => void = () => {}
    read.mockReturnValueOnce(new Promise(resolve => (refuse = resolve)))
    store.accounts = { locks: { ACCOUNT: true } }
    await render()
    read.mockResolvedValueOnce({ addresses: [address('a1')], more: false })
    store.accounts = { locks: {}, letIn: 1 }
    await act(async () => root.render(<PublicAddressesPage />))
    expect(text()).toContain('a1.example')

    await act(async () => refuse('ERROR'))
    expect(text()).toContain('a1.example')

    // Locked again while shown: what was read is taken down, and read again.
    read.mockResolvedValueOnce('ERROR')
    store.accounts = { locks: { ACCOUNT: true }, letIn: 1 }
    await act(async () => root.render(<PublicAddressesPage />))
    expect(text()).not.toContain('a1.example')
    store.accounts = {}
  })

  it('a removal ending after another account is chosen reads the account shown, never the one it was made in', async () => {
    read.mockResolvedValueOnce({ addresses: [address('a1')], more: false })
    await render()
    let done: (value: unknown) => void = () => {}
    removed.mockReturnValueOnce(new Promise(resolve => (done = resolve)))
    await act(async () => (host.querySelector('[data-remove]') as HTMLButtonElement).click())

    let answer: (value: unknown) => void = () => {}
    read.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    store.active = 'OTHER'
    await act(async () => root.render(<PublicAddressesPage />))
    expect(read).toHaveBeenLastCalledWith('OTHER')
    // The removal ends: the list shown reads again — the account shown, and its last read is the one kept.
    read.mockResolvedValueOnce({ addresses: [address('b1')], more: false })
    await act(async () => done({}))
    expect(read.mock.calls.map(call => call[0])).toEqual(['ACCOUNT', 'OTHER', 'OTHER'])
    await act(async () => answer({ addresses: [address('b0')], more: false }))
    expect(text()).toContain('b1.example')
    expect(text()).not.toContain('b0.example')
    expect(text()).not.toContain('a1.example')
    store.active = 'ACCOUNT'
  })

  it('an address made on the page beside it, the list still shown, is listed at once', async () => {
    read.mockResolvedValueOnce({ addresses: [address('a1')], more: false })
    await render()
    read.mockResolvedValueOnce({ addresses: [address('a1'), address('a2')], more: false })
    // What graphQLCreateEndpoint and graphQLRemoveEndpoint say once made (services/endpointChanges).
    await act(async () => endpointsChanged())
    expect(read).toHaveBeenCalledTimes(2)
    expect(text()).toContain('a2.example')

    // Gone from the page: it follows nothing more.
    act(() => root.unmount())
    await endpointsChanged()
    expect(read).toHaveBeenCalledTimes(2)
  })
})
