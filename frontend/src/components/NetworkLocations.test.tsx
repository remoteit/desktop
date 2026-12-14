import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'
// No store here: no account is locked (hooks/useAccountLocked).
vi.mock('react-redux', async importOriginal => ({
  ...(await importOriginal<typeof import('react-redux')>()),
  useSelector: (select: any) => select({}),
}))

const { networkLocations, setNetworkLocation, accountLocations } = vi.hoisted(() => ({
  networkLocations: vi.fn(async (_accountId?: string) => new Map() as any),
  setNetworkLocation: vi.fn(async (_networkId: string, _location: string, _available: boolean) => true as any),
  accountLocations: vi.fn(async (_accountId: string) => ({ own: [], shared: [] } as any)),
}))
vi.mock('../services/graphQLLocations', () => ({
  graphQLNetworkLocations: networkLocations,
  graphQLSetNetworkLocation: setNetworkLocation,
  graphQLAccountLocations: accountLocations,
  isRefused: (value: any) => !!value && typeof value === 'object' && 'reason' in value,
}))
vi.mock('./Gutters', () => ({ Gutters: ({ children }: any) => <>{children}</> }))
vi.mock('./Notice', () => ({ Notice: ({ children }: any) => <div data-notice>{children}</div> }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('../buttons/IconButton', () => ({
  IconButton: ({ title, icon, onClick, disabled }: any) => (
    <button data-icon={icon} disabled={disabled} onClick={onClick}>
      {title}
    </button>
  ),
}))
// The add choice: each location a button that picks it.
vi.mock('@mui/material', async () => {
  const actual: any = await vi.importActual('@mui/material')
  return {
    ...actual,
    TextField: ({ children, onChange }: any) => (
      <div data-choose>
        {React.Children.map(children, (child: any) => (
          <button data-pick={child.props.value} onClick={() => onChange({ target: { value: child.props.value } })}>
            {child.props.children}
          </button>
        ))}
      </div>
    ),
  }
})
vi.mock('react-i18next', () => {
  const fill = (text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? '')
  return { useTranslation: () => ({ t: (_key: string, text: string, values?: any) => fill(text, values) }) }
})

import { NetworkLocations, locationLine } from './NetworkLocations'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const t = ((_key: string, text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? '')) as any
const PAT = { id: 'PAT', email: 'pat@example.com' }
const network = (extra: any = {}) =>
  ({
    id: 'N1',
    name: 'Office',
    kind: 'NETWORK',
    permissions: ['VIEW', 'CONNECT', 'MANAGE'],
    owner: PAT,
    ...extra,
  } as any)
const location = (id: string, name: string, exit: any, extra: any = {}) => ({
  id,
  name,
  remoteit: false,
  owner: PAT,
  manage: true,
  settings: { offeredTo: 'GRANTS' },
  exit,
  ...extra,
})
const mac = location('xmac', 'Office Mac', {
  dormant: false,
  serving: { devices: 1, carrying: 1, healthy: 1, draining: 0 },
})
const router = location('xrouter', 'Home router', {
  dormant: false,
  serving: { devices: 1, carrying: 1, healthy: 1, draining: 0 },
})
const spare = location('xspare', 'Spare', {
  dormant: true,
  serving: { devices: 1, carrying: 0, healthy: 0, draining: 0 },
})
const off = location('xoff', 'Closet', null)
const plan = location(
  'xplan',
  'Portland',
  { dormant: false, serving: { devices: 1, carrying: 1, healthy: 1, draining: 0 } },
  { settings: { offeredTo: 'PLAN' } }
)
const theirs = location(
  'xtheirs',
  'Not mine',
  { dormant: false, serving: { devices: 1, carrying: 1, healthy: 1, draining: 0 } },
  { manage: false }
)

async function render(props: any = {}) {
  document.body.innerHTML = ''
  const container = document.createElement('div')
  document.body.appendChild(container)
  await act(async () => createRoot(container).render(<NetworkLocations network={network(props)} accountId="PAT" />))
  return container
}
const click = async (button: Element) => act(async () => (button as HTMLElement).click())

beforeEach(() => {
  networkLocations.mockReset().mockResolvedValue(new Map([['N1', [mac]]]))
  setNetworkLocation.mockReset().mockResolvedValue(true)
  accountLocations.mockReset().mockResolvedValue({ own: [router, mac, spare, off, plan, theirs], shared: [] })
})

describe('a network’s locations', () => {
  it('lists the locations it offers, each with what its devices may do with it now', async () => {
    const page = await render()
    expect(networkLocations).toHaveBeenCalledWith('PAT')
    expect(page.textContent).toContain('Devices in this network can route through these locations.')
    expect(page.querySelector('[data-network-location="xmac"]')?.textContent).toContain('Ready')
  })

  it('its managers add one of the account’s own locations they manage — not one already, nor one offered by plan', async () => {
    const page = await render()
    expect(page.querySelector('[data-add-location]')?.textContent).toBe('Add location')
    await click(page.querySelector('[data-add-location]')!)
    expect([...page.querySelectorAll('[data-pick]')].map(b => b.getAttribute('data-pick'))).toEqual([
      'xrouter',
      'xspare',
      'xoff',
    ])
    expect(page.querySelector('[data-pick="xspare"]')?.textContent).toBe('Spare · waiting for a device')
    expect(page.querySelector('[data-pick="xoff"]')?.textContent).toBe('Closet · exit off')
    networkLocations.mockResolvedValue(new Map([['N1', [mac, router]]]))
    await click(page.querySelector('[data-pick="xrouter"]')!)
    expect(setNetworkLocation).toHaveBeenCalledWith('N1', 'xrouter', true)
    expect(page.querySelector('[data-network-location="xrouter"]')).not.toBeNull()
  })

  it('and remove one; a refusal is said in graphql’s words', async () => {
    const page = await render()
    setNetworkLocation.mockResolvedValue({ reason: 'Not yours to give' })
    await click(page.querySelector('[data-icon="times"]')!)
    expect(setNetworkLocation).toHaveBeenCalledWith('N1', 'xmac', false)
    expect(page.querySelector('[data-notice]')?.textContent).toBe('Not yours to give')
  })

  it('a refusal without words is said as a failure', async () => {
    const page = await render()
    setNetworkLocation.mockResolvedValue({ reason: '' })
    await click(page.querySelector('[data-icon="times"]')!)
    expect(page.querySelector('[data-notice]')?.textContent).toBe('Couldn’t change the locations. Try again.')
  })

  it('one who sees it without managing it: the locations, neither add nor remove, the account’s not asked', async () => {
    const page = await render({ permissions: ['VIEW', 'CONNECT'] })
    expect(page.textContent).toContain('Office Mac')
    expect(page.querySelector('[data-add-location]')).toBeNull()
    expect(page.querySelector('[data-icon="times"]')).toBeNull()
    expect(accountLocations).not.toHaveBeenCalled()
  })

  it('none offered yet: says what one would do', async () => {
    networkLocations.mockResolvedValue(new Map([['N1', []]]))
    expect((await render()).textContent).toContain(
      'No locations yet. Add one so devices in this network can route through it.'
    )
  })

  it('nothing on a link, or where the API has no network locations', async () => {
    expect((await render({ kind: 'LINK' })).textContent).toBe('')
    networkLocations.mockResolvedValue('UNSUPPORTED')
    expect((await render()).textContent).toBe('')
  })

  it('says an exit off, with no device available, or none carrying it — not whether it is offered to the person looking — and whose it is when another account’s', () => {
    expect(locationLine(t, off as any, 'PAT')).toBe('Exit off')
    expect(
      locationLine(
        t,
        { ...mac, exit: { dormant: true, serving: { devices: 1, carrying: 0, healthy: 0, draining: 0 } } } as any,
        'PAT'
      )
    ).toBe('Waiting for a device')
    expect(
      locationLine(
        t,
        { ...mac, exit: { dormant: false, serving: { devices: 1, carrying: 0, healthy: 0, draining: 0 } } } as any,
        'PAT'
      )
    ).toBe('Not available now')
    expect(locationLine(t, { ...mac, owner: { id: 'NED', email: 'ned@example.com' } } as any, 'PAT')).toBe(
      'Ready · from ned@example.com'
    )
  })
})
