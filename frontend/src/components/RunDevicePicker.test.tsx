import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { state, candidates, addDevice } = vi.hoisted(() => ({
  state: { devices: [] as IDevice[] },
  candidates: vi.fn(async (_location: string, _deviceIds?: string[]) => [] as any),
  addDevice: vi.fn(async (_location: string, _deviceId: string) => ({} as any)),
}))
vi.mock('react-redux', () => ({ useSelector: (select: (state: any) => any) => select(state) }))
vi.mock('../selectors/devices', () => ({ getAllDevices: (store: { devices: IDevice[] }) => store.devices }))
vi.mock('../services/graphQLLocations', () => ({
  graphQLLocationCandidates: candidates,
  graphQLAddLocationDevice: addDevice,
  isRefused: (value: unknown) => !!value && typeof value === 'object' && 'reason' in (value as object),
}))
vi.mock('./LoadingMessage', () => ({ LoadingMessage: () => <div data-loading /> }))
vi.mock('./Notice', () => ({
  Notice: ({ children, severity }: any) => <div data-notice={severity}>{children}</div>,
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

import { RunDevicePicker } from './RunDevicePicker'
import { member } from '../test/locationMember'
import type { Location } from '../services/graphQLLocations'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const OWNER = { id: 'OWNER', email: 'owner@example.com' }
const OFFICE = {
  id: 'L1',
  name: 'Office',
  owner: OWNER,
  settings: { lan: false },
  proxy: null,
  exit: { dormant: false },
} as unknown as Location

// A device weighed: fit, or why not in graphql's words; and the location it serves now.
const candidate = (id: string, name: string, fields: any = {}) => ({
  device: { id, name },
  fit: true,
  refusal: null,
  location: null,
  ...fields,
})

const onAdded = vi.fn()
async function render(props: Partial<React.ComponentProps<typeof RunDevicePicker>> = {}) {
  document.body.innerHTML = ''
  const container = document.createElement('div')
  document.body.appendChild(container)
  await act(async () =>
    createRoot(container).render(<RunDevicePicker location={OFFICE} onAdded={onAdded} {...props} />)
  )
  return container
}
const click = async (element: Element | null | undefined) => act(async () => (element as HTMLElement).click())
const listed = (page: HTMLElement) =>
  [...page.querySelectorAll('[data-candidate]')].map(each => each.getAttribute('data-candidate'))
const row = (page: HTMLElement, id: string) => page.querySelector(`[data-candidate="${id}"]`) as HTMLElement
const add = (page: HTMLElement) => page.querySelector('[data-add]') as HTMLButtonElement
const search = (page: HTMLElement) => page.querySelector('input[type="text"]') as HTMLInputElement | null
async function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const device = (id: string, fields: Partial<IDevice> = {}) =>
  ({ id, name: id, state: 'active', permissions: ['VIEW', 'MANAGE'], owner: OWNER, ...fields } as IDevice)

beforeEach(() => {
  onAdded.mockReset()
  state.devices = []
  addDevice.mockReset().mockImplementation(async (_location, id) => member(id))
  candidates.mockReset().mockResolvedValue([
    candidate('B1', 'Pi'),
    candidate('A1', 'Mac'),
    candidate('C1', 'Router', {
      fit: false,
      refusal: 'the exit role: its administrator’s policy forbids exits on this machine',
    }),
    candidate('P1', 'Phone', { fit: false, refusal: 'it cannot serve a location (a client only)' }),
    candidate('M1', 'Member', {
      fit: false,
      refusal: 'it serves Office already',
      location: { id: 'L1', name: 'Office' },
    }),
    candidate('H1', 'Home Mac', { location: { id: 'L2', name: 'Home' } }),
  ])
})

describe('choosing devices to add to a location', () => {
  it('weighs its owner’s devices: those fit first by name; no client only, no member already', async () => {
    const page = await render()
    expect(candidates).toHaveBeenCalledWith('L1')
    expect(listed(page)).toEqual(['H1', 'A1', 'B1'])
    await click(page.querySelector('[data-show-unfit]'))
    expect(listed(page)).toEqual(['H1', 'A1', 'B1', 'C1'])
  })

  it('one that can’t be added says why in graphql’s words, with how to allow it where its machine forbids it', async () => {
    const page = await render()
    await click(page.querySelector('[data-show-unfit]'))
    const router = row(page, 'C1')
    expect(router.getAttribute('data-fit')).toBe('no')
    expect(router.textContent).toContain('the exit role: its administrator’s policy forbids exits on this machine')
    expect(router.querySelector('[data-how-to]')).not.toBeNull()
  })

  it('one serving another location says adding it moves it', async () => {
    const page = await render()
    expect(row(page, 'H1').textContent).toContain('Serves Home now. Adding it moves it here.')
  })

  it('adds those chosen one after another, hands on each member, and weighs again', async () => {
    const page = await render()
    expect(add(page).disabled).toBe(true)
    await click(row(page, 'A1'))
    await click(row(page, 'B1'))
    expect(add(page).textContent).toBe('Add 2 devices')
    await click(add(page))
    expect(addDevice.mock.calls).toEqual([
      ['L1', 'A1'],
      ['L1', 'B1'],
    ])
    expect(onAdded.mock.calls.map(call => call[0].device.id)).toEqual(['A1', 'B1'])
    expect(candidates).toHaveBeenCalledTimes(2)
  })

  it('a device refused is said by name in graphql’s words; the others are added', async () => {
    addDevice.mockImplementation(async (_location, id) =>
      id === 'A1' ? { reason: 'the device and the location are in different accounts' } : member(id)
    )
    const page = await render()
    await click(row(page, 'A1'))
    await click(row(page, 'B1'))
    await click(add(page))
    expect(page.querySelector('[data-refused="A1"]')!.textContent).toBe(
      'Mac: the device and the location are in different accounts'
    )
    expect(onAdded).toHaveBeenCalledTimes(1)
    expect(onAdded.mock.calls[0][0].device.id).toBe('B1')
  })

  it('an account too large to weigh whole is weighed by the devices listed here that you manage', async () => {
    state.devices = [
      device('A1'),
      device('B1'),
      device('V1', { permissions: ['VIEW'] }),
      device('X1', { owner: { id: 'X', email: '' } }),
    ]
    candidates.mockResolvedValueOnce({ reason: 'more than 1000 devices: name them' } as any)
    await render()
    expect(candidates).toHaveBeenLastCalledWith('L1', ['A1', 'B1'])
  })

  it('a read refused is said; none to add is said', async () => {
    candidates.mockResolvedValue({ reason: 'you do not manage this location' } as any)
    let page = await render()
    expect(page.querySelector('[data-notice="error"]')!.textContent).toBe('you do not manage this location')
    candidates.mockResolvedValue([])
    page = await render()
    expect(page.querySelector('[data-none]')).not.toBeNull()
  })

  it('a search narrows a long list by name', async () => {
    candidates.mockResolvedValue(Array.from({ length: 10 }, (_, i) => candidate(`D${i}`, `Device ${i}`)))
    const page = await render()
    await type(search(page)!, 'device 3')
    expect(listed(page)).toEqual(['D3'])
  })

  it('a location whose exit’s users reach its members’ networks says so, naming those chosen', async () => {
    const page = await render({ location: { ...OFFICE, settings: { ...OFFICE.settings, lan: true } } })
    expect(page.querySelector('[data-lan-warning]')!.textContent).toContain('Each device you add opens its network')
    await click(row(page, 'A1'))
    expect(page.querySelector('[data-lan-warning]')!.textContent).toContain('Adding Mac opens its network to them.')
  })

  it('Done closes it', async () => {
    const onClose = vi.fn()
    const page = await render({ onClose })
    await click(page.querySelector('[data-close]'))
    expect(onClose).toHaveBeenCalled()
    expect((await render()).querySelector('[data-close]')).toBeNull()
  })
})
