import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'
// No store here: no account is locked (hooks/useAccountLocked).
vi.mock('react-redux', async importOriginal => ({
  ...(await importOriginal<typeof import('react-redux')>()),
  useSelector: (select: any) => select({}),
}))

// Making a public address: the location choice defaults to the nearest shared location, which shows its name like any
// other choice and sends no location; a location chosen — Remote.It's by its badge and place, an own one by its proxy
// server's host, a local network one marked so — is sent by its id. Only locations with their proxy server on are
// offered.
const { create, endpoints, usage, offered } = vi.hoisted(() => ({
  create: vi.fn(async () => ({} as any)),
  endpoints: vi.fn(async () => [] as any),
  usage: vi.fn(async (_accountId?: string) => [] as any),
  offered: vi.fn(async () => [] as any),
}))
const location = (id: string, name: string, fields: any) => ({
  id,
  name,
  remoteit: false,
  place: null,
  settings: { policy: 'NONE' },
  exit: null,
  ...fields,
})
const LOCATIONS = [
  location('L1', 'Portland', {
    remoteit: true,
    place: { provider: 'AWS us-west-2 (Boardman)' },
    settings: { policy: 'STAGE' },
    proxy: { host: 'pdx1a-r3.solo.r3proxy.com', local: false, publicEndpoints: true },
  }),
  location('L2', 'Office gateway', {
    proxy: { host: 'gw-acme.solo.r3proxy.com', local: false, publicEndpoints: true },
  }),
  location('L3', 'Printers', { proxy: { host: 'printers-acme.solo.r3proxy.com', local: true, publicEndpoints: true } }),
  location('L4', 'Home exit', { proxy: null, exit: { offered: true } }),
]
vi.mock('../services/graphQLLocations', () => ({ graphQLOfferedLocations: offered }))
const proxy = vi.hoisted(() => ({ enabled: true, save: vi.fn(), changed: vi.fn() }))
vi.mock('../hooks/useDeviceSessionInfo', () => ({ useDeviceSessionInfo: () => ({ publicProxy: { SERVICE: proxy.enabled } }) }))
vi.mock('../services/deviceSessionInfo', () => ({ publicProxyChanged: proxy.changed }))
vi.mock('../services/graphQLProxy', () => ({
  graphQLSetServicePublicProxy: proxy.save,
  graphQLServiceEndpoints: endpoints,
  graphQLCreateEndpoint: create,
  graphQLRemoveEndpoint: vi.fn(),
  // As graphQLProxy's own: graphql's url, a tcp or udp one's without its scheme.
  endpointAddress: (endpoint: any) =>
    endpoint.kind === 'https' ? endpoint.url : endpoint.url.replace(/^(tcp|udp):\/\//, ''),
}))
vi.mock('../services/graphQLDaemon', () => ({ UNSUPPORTED: 'UNSUPPORTED' }))
vi.mock('../buttons/IconButton', () => ({
  IconButton: ({ title, onClick }: any) => (
    <button onClick={e => onClick({ ...e, stopPropagation() {} })}>{title}</button>
  ),
}))
vi.mock('../buttons/ConfirmIconButton', () => ({ ConfirmIconButton: ({ title }: any) => <span data-action={title} /> }))
vi.mock('../buttons/CopyIconButton', () => ({ CopyIconButton: ({ value }: any) => <span data-copy={value} /> }))
vi.mock('./Timestamp', async importOriginal => ({
  ...(await importOriginal<object>()),
  Timestamp: () => null,
}))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./ProxyAccessList', () => ({
  ProxyAccessList: ({ scope }: any) => <div data-visitors>{scope.serviceId}</div>,
}))
vi.mock('../services/transferUsage', () => ({ fetchTransferUsage: usage, UNSUPPORTED: 'UNSUPPORTED' }))
vi.mock('../helpers/dateHelper', () => ({ getLocale: () => 'en-US' }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? ''),
  }),
}))

import { EndpointsAccordion } from './EndpointsAccordion'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const NEAREST = 'The nearest shared location'

async function openForm() {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const device = { id: 'DEVICE', permissions: ['MANAGE'] } as any
  await act(async () => root.render(<EndpointsAccordion device={device} service={{ id: 'SERVICE' } as any} />))
  const add = [...container.querySelectorAll('button')].find(b => b.textContent === 'Add public address')!
  await act(async () => add.click())
  return container
}

const proxyField = (container: HTMLElement) =>
  [...container.querySelectorAll('.MuiFormControl-root')].find(
    f => f.querySelector('label')?.textContent === 'Location'
  )!

const makeIt = async (container: HTMLElement) => {
  const button = [...container.querySelectorAll('button')].find(b => b.textContent === 'Create public address')!
  await act(async () => button.click())
}

beforeEach(() => offered.mockReset().mockResolvedValue(LOCATIONS))

describe('the public address form’s location choice', () => {
  beforeEach(() => {
    create.mockClear()
    endpoints.mockResolvedValue([])
    document.body.innerHTML = ''
  })

  it('shows the nearest choice by name, the label raised above it', async () => {
    const field = proxyField(await openForm())
    expect(field.querySelector('.MuiSelect-select')?.textContent).toBe(NEAREST)
    expect(field.querySelector('label')?.getAttribute('data-shrink')).toBe('true')
  })

  it('sends no location for the nearest choice', async () => {
    await makeIt(await openForm())
    expect(create).toHaveBeenCalledTimes(1)
    expect((create.mock.calls[0] as any[])[1].location).toBeUndefined()
  })

  it('shows and sends a named location, never one with its proxy server off', async () => {
    const container = await openForm()
    const field = proxyField(container)
    await act(async () => (field.closest('.MuiListItemButton-root') as HTMLElement).click())
    const options = [...document.querySelectorAll('[role="option"]')].map(o => o.textContent)
    expect(options).toEqual([
      NEAREST,
      'Portland · Remote.It · AWS us-west-2 (Boardman)',
      'Office gateway · gw-acme.solo.r3proxy.com',
      'Printers · printers-acme.solo.r3proxy.com · Local network',
    ])
    const option = [...document.querySelectorAll('[role="option"]')].find(o =>
      o.textContent?.includes('gw-acme.solo.r3proxy.com')
    ) as HTMLElement
    await act(async () => option.click())
    expect(field.querySelector('.MuiSelect-select')?.textContent).toBe('Office gateway · gw-acme.solo.r3proxy.com')
    await makeIt(container)
    expect((create.mock.calls[0] as any[])[1].location).toBe('L2')
  })

  it('marks a location reached on its devices’ own network only', async () => {
    const field = proxyField(await openForm())
    await act(async () => (field.closest('.MuiListItemButton-root') as HTMLElement).click())
    const options = [...document.querySelectorAll('[role="option"]')].map(o => o.textContent)
    expect(options).toContain('Printers · printers-acme.solo.r3proxy.com · Local network')
    expect(options).toContain('Office gateway · gw-acme.solo.r3proxy.com')
  })
})

const field = (container: HTMLElement, label: string) =>
  [...container.querySelectorAll('.MuiFormControl-root')].find(f => f.querySelector('label')?.textContent === label)!

describe('a new public address: who may use it', () => {
  beforeEach(() => {
    create.mockClear()
    document.body.innerHTML = ''
  })

  it('defaults to people who may connect, signed in, even for whoever manages the service', async () => {
    const container = await openForm()
    expect(field(container, 'Who may use it').querySelector('.MuiSelect-select')?.textContent).toBe(
      'People who may connect, signed in'
    )
    await makeIt(container)
    expect((create.mock.calls[0] as any[])[1]).toMatchObject({
      kind: 'https',
      access: 'signed-in',
      lifetime: 'temporary',
    })
  })

  it('lists open to anyone last, and never falls back to it where signing in is not possible', async () => {
    const container = await openForm()
    await act(async () =>
      (field(container, 'Who may use it').closest('.MuiListItemButton-root') as HTMLElement).click()
    )
    const options = [...document.querySelectorAll('[role="option"]')].map(o => o.textContent)
    expect(options[0]).toBe('People who may connect, signed in')
    expect(options[options.length - 1]).toBe('Anyone with the address')
    await act(async () => (document.querySelector('[role="option"]') as HTMLElement).click())

    await act(async () => (field(container, 'Kind').closest('.MuiListItemButton-root') as HTMLElement).click())
    const tcp = [...document.querySelectorAll('[role="option"]')].find(
      o => o.textContent === 'TCP (a port)'
    ) as HTMLElement
    await act(async () => tcp.click())
    expect(field(container, 'Who may use it').querySelector('.MuiSelect-select')?.textContent).toBe(
      'Only the first person to use it'
    )
    await makeIt(container)
    expect((create.mock.calls[0] as any[])[1]).toMatchObject({ kind: 'tcp', access: 'latch' })
  })
})

describe('a public address on a local network proxy server', () => {
  const local = (kind: 'https' | 'tcp') => ({
    id: `EP-${kind}`,
    serviceId: 'SERVICE',
    location: {
      id: 'L3',
      name: 'Printers',
      remoteit: false,
      settings: { policy: 'NONE' },
      proxy: { host: 'printers-acme.solo.r3proxy.com', local: true },
    },
    kind,
    lifetime: 'permanent',
    access: 'public',
    lockedIp: null,
    allow: null,
    host: kind === 'https' ? 'ipp-acme.solo.r3proxy.com' : 'printers-acme.solo.r3proxy.com',
    port: kind === 'https' ? null : 40001,
    url: kind === 'https' ? 'https://ipp-acme.solo.r3proxy.com' : 'tcp://printers-acme.solo.r3proxy.com:40001',
    // An https one at its .local name alone: at an IP, no name tells its devices which endpoint is asked for.
    localAddresses: kind === 'https' ? ['https://ipp-acme.local'] : ['printers-acme.local:40001', '192.168.1.20:40001'],
    created: '2026-11-01T00:00:00.000Z',
    createdBy: kind === 'https' ? { id: 'U1', email: 'pat@example.com' } : null,
    expires: null,
  })

  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('its public name first; Local network only; then its .local name and a tcp one’s each device’s IP and port, an https one’s with the browser’s warning', async () => {
    endpoints.mockResolvedValue([local('https'), local('tcp')])
    const container = document.createElement('div')
    document.body.appendChild(container)
    const device = { id: 'DEVICE', permissions: ['CONNECT'] } as any
    await act(async () =>
      createRoot(container).render(<EndpointsAccordion device={device} service={{ id: 'SERVICE' } as any} />)
    )
    await act(async () => {})
    const [https, tcp] = [...container.querySelectorAll('li.MuiListItem-root')]
    expect(https.querySelector('.MuiListItemText-primary')?.textContent).toBe('https://ipp-acme.solo.r3proxy.com')
    expect(https.querySelector('.MuiListItemText-secondary')?.textContent).toContain(
      'at Printers · Local network only · Made by pat@example.com'
    )
    // One graphql names no maker of says nothing of it.
    expect(tcp.querySelector('.MuiListItemText-secondary')?.textContent).not.toContain('Made by')
    expect([...https.querySelectorAll('[data-local-address]')].map(line => line.textContent)).toEqual([
      'https://ipp-acme.local · the browser warns about the certificate here',
    ])
    expect(tcp.querySelector('.MuiListItemText-primary')?.textContent).toBe('printers-acme.solo.r3proxy.com:40001')
    expect([...tcp.querySelectorAll('[data-local-address]')].map(line => line.textContent)).toEqual([
      'printers-acme.local:40001',
      '192.168.1.20:40001',
    ])
  })
})

describe('a public address on a proxy server with an own name', () => {
  // As graphql gives them once its own name is active: an https one under it, a tcp one at it.
  const named = (kind: 'https' | 'tcp') => ({
    id: `EP-${kind}`,
    serviceId: 'SERVICE',
    location: {
      id: 'L2',
      name: 'Office gateway',
      remoteit: false,
      settings: { policy: 'NONE' },
      proxy: { host: 'gw-acme.solo.r3proxy.com', local: false },
    },
    kind,
    lifetime: 'permanent',
    access: 'public',
    lockedIp: null,
    allow: null,
    host: kind === 'https' ? 'pi.office.example.com' : 'office.example.com',
    port: kind === 'https' ? null : 40001,
    url: kind === 'https' ? 'https://pi.office.example.com' : 'tcp://office.example.com:40001',
    localAddresses: [],
    created: '2026-11-01T00:00:00.000Z',
    expires: null,
  })

  it('is shown, and copied, at graphql’s address for it: under the name', async () => {
    document.body.innerHTML = ''
    endpoints.mockResolvedValue([named('https'), named('tcp')])
    const container = document.createElement('div')
    document.body.appendChild(container)
    const device = { id: 'DEVICE', permissions: ['CONNECT'] } as any
    await act(async () =>
      createRoot(container).render(<EndpointsAccordion device={device} service={{ id: 'SERVICE' } as any} />)
    )
    await act(async () => {})
    const items = [...container.querySelectorAll('li.MuiListItem-root')]
    expect(items.map(item => item.querySelector('.MuiListItemText-primary')?.textContent)).toEqual([
      'https://pi.office.example.com',
      'office.example.com:40001',
    ])
    expect(items.map(item => item.querySelector('[data-copy]')?.getAttribute('data-copy'))).toEqual([
      'https://pi.office.example.com',
      'office.example.com:40001',
    ])
  })
})

describe('a service’s web address', () => {
  const endpoint = (id: string, webAddress?: boolean) => ({
    id,
    serviceId: 'SERVICE',
    location: {
      id: 'L1',
      name: 'Portland',
      remoteit: true,
      settings: { policy: 'STAGE' },
      proxy: { host: 'pdx1a-r3.solo.r3proxy.com', local: false },
    },
    kind: 'https',
    lifetime: 'temporary',
    access: 'signed-in',
    lockedIp: null,
    allow: null,
    host: `${id}.solo.r3proxy.com`,
    port: null,
    url: `https://${id}.solo.r3proxy.com`,
    localAddresses: [],
    created: '2026-11-01T00:00:00.000Z',
    expires: '2026-11-01T00:15:00.000Z',
    webAddress,
  })

  it('is said to be that, and has no remove button; a temporary endpoint like it has both as ever', async () => {
    document.body.innerHTML = ''
    endpoints.mockResolvedValue([endpoint('web-acme', true), endpoint('random'), endpoint('other', false)])
    const container = document.createElement('div')
    document.body.appendChild(container)
    const device = { id: 'DEVICE', permissions: ['MANAGE'] } as any
    await act(async () =>
      createRoot(container).render(<EndpointsAccordion device={device} service={{ id: 'SERVICE' } as any} />)
    )
    const items = [...container.querySelectorAll('li.MuiListItem-root')].slice(0, 3)
    const second = items.map(item => item.querySelector('.MuiListItemText-secondary')?.textContent)
    expect(second[0]).toBe('Web address · People who may connect, signed in · at Portland')
    expect(second[1]).toContain('People who may connect, signed in · ends if unused')
    expect(second[2]).toBe(second[1])
    expect(items.map(item => !!item.querySelector('[data-action="Remove"]'))).toEqual([false, true, true])
    expect(items.map(item => item.querySelector('[data-copy]')?.getAttribute('data-copy'))).toEqual([
      'https://web-acme.solo.r3proxy.com',
      'https://random.solo.r3proxy.com',
      'https://other.solo.r3proxy.com',
    ])
  })
})

describe('who used the endpoints', () => {
  it('is shown to whoever manages the service, and to no one else', async () => {
    document.body.innerHTML = ''
    const render = async (permissions: string[]) => {
      const container = document.createElement('div')
      document.body.appendChild(container)
      const device = { id: 'DEVICE', permissions } as any
      await act(async () =>
        createRoot(container).render(<EndpointsAccordion device={device} service={{ id: 'SERVICE' } as any} />)
      )
      return container
    }
    expect((await render(['MANAGE'])).querySelector('[data-visitors]')?.textContent).toBe('SERVICE')
    expect((await render(['CONNECT'])).querySelector('[data-visitors]')).toBeNull()
  })
})

describe('the account’s public transfer under the public addresses', () => {
  const resetsAt = '2026-12-01T00:00:00.000Z'
  const resets = new Date(resetsAt).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
  const row = (fields = {}) => ({
    kind: 'proxy',
    month: '2026-11',
    usedBytes: 8.2e9,
    allowanceBytes: 10e9,
    rateBps: 5e6,
    over: false,
    resetsAt,
    devices: [],
    ...fields,
  })
  // On a location charged as the stage's (Portland: policy STAGE), or on one of one's own (policy NONE): each address
  // says its own location's policy.
  const endpoint = (kind: 'charged' | 'own') => ({
    id: `EP-${kind}`,
    serviceId: 'SERVICE',
    location:
      kind === 'charged'
        ? {
            id: 'L1',
            name: 'Portland',
            remoteit: true,
            settings: { policy: 'STAGE' },
            proxy: { host: 'pdx1a-r3.solo.r3proxy.com', local: false },
          }
        : {
            id: 'L2',
            name: 'Office gateway',
            remoteit: false,
            settings: { policy: 'NONE' },
            proxy: { host: 'gw-acme.solo.r3proxy.com', local: false },
          },
    kind: 'https',
    lifetime: 'temporary',
    access: 'public',
    lockedIp: null,
    allow: null,
    host: 'x-acme.solo.r3proxy.com',
    port: null,
    url: 'https://x-acme.solo.r3proxy.com',
    localAddresses: [],
    created: '2026-11-01T00:00:00.000Z',
    expires: null,
  })
  async function render(list: any[], owner: { id: string } | undefined = { id: 'OWNER' }) {
    endpoints.mockResolvedValue(list)
    const container = document.createElement('div')
    document.body.appendChild(container)
    const device = { id: 'DEVICE', permissions: ['CONNECT'], owner } as any
    await act(async () =>
      createRoot(container).render(<EndpointsAccordion device={device} service={{ id: 'SERVICE' } as any} />)
    )
    await act(async () => {})
    return container
  }
  const hint = (c: HTMLElement) => c.querySelector('[data-testid="transfer-usage-hint"]')

  beforeEach(() => {
    document.body.innerHTML = ''
    usage.mockReset()
  })

  it.each([
    ['with an allowance', row(), '8.2 of 10 GB this month'],
    ['over it', row({ usedBytes: 12e9, over: true }), `Slowed to 5 Mbit/s until ${resets}`],
    ['with no allowance', row({ allowanceBytes: null }), '8.2 GB this month'],
  ])('a public address on a location charged as the stage’s, %s: the service’s owner’s', async (_, answer, text) => {
    usage.mockResolvedValue([answer])
    const page = await render([endpoint('own'), endpoint('charged')])
    expect(usage).toHaveBeenCalledTimes(1)
    expect(usage).toHaveBeenCalledWith('OWNER')
    expect(hint(page)!.textContent).toBe(text)
    expect(hint(page)!.getAttribute('data-over')).toBe(answer.over ? 'true' : null)
  })

  it('nothing for public addresses only on uncharged locations, or none, and nothing asked', async () => {
    usage.mockResolvedValue([row()])
    expect(hint(await render([endpoint('own')]))).toBeNull()
    expect(hint(await render([]))).toBeNull()
    expect(usage).not.toHaveBeenCalled()
  })

  it('nothing where the usage cannot be read, the endpoints still listed', async () => {
    usage.mockRejectedValue(new Error('network'))
    let page = await render([endpoint('charged')])
    expect(hint(page)).toBeNull()
    expect(page.querySelector('li')).not.toBeNull()
    for (const answer of ['ERROR', 'UNSUPPORTED', [], [{ ...row(), kind: 'exit' }]]) {
      usage.mockReset().mockResolvedValue(answer)
      page = await render([endpoint('charged')])
      expect(hint(page)).toBeNull()
      expect(page.querySelector('li')).not.toBeNull()
    }
  })
})


it('only a manager can disable proxy endpoints, after confirmation', async () => {
  endpoints.mockResolvedValue([])
  proxy.save.mockResolvedValue(true)
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
  const container = document.createElement('div')
  const root = createRoot(container)
  const render = (permissions: string[]) => act(async () => root.render(
    <EndpointsAccordion device={{ id: 'DEVICE', permissions } as any} service={{ id: 'SERVICE' } as any} />
  ))
  const toggle = () => container.querySelector<HTMLInputElement>('input[aria-label="Public proxy"]')
  try {
    await render(['CONNECT'])
    expect(toggle()).toBeNull()
    await render(['MANAGE'])
    await act(async () => toggle()!.click())
    expect(proxy.save).not.toHaveBeenCalled()
    await act(async () => toggle()!.click())
    expect(proxy.save).toHaveBeenCalledWith('SERVICE', false)
    expect(proxy.changed).toHaveBeenCalledWith('DEVICE', 'SERVICE', false)
    proxy.enabled = false
    await render(['MANAGE'])
    expect(toggle()?.checked).toBe(false)
    expect(container.textContent).not.toContain('Add public address')
  } finally {
    proxy.enabled = true
    confirm.mockRestore()
    await act(async () => root.unmount())
  }
})
