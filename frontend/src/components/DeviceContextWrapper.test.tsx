import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi } from 'vitest'

/* A device page of a device another account lists: its detail read is its own (models/lists), not the list of the
   account in use — voided by a forgetting or a let-in, it is read again here. */

const { state, fetchSingleFull, fetchNetwork, route, shown } = vi.hoisted(() => ({
  route: { deviceID: 'D' } as any,
  shown: { network: undefined as any },
  state: {
    user: {},
    backend: {},
    connections: { all: [] },
    lists: { entries: { devices: { ME: { loaded: true, stale: false, from: 0 } } }, run: {}, reading: {} },
  } as any,
  fetchSingleFull: vi.fn(),
  fetchNetwork: vi.fn(),
}))
const device = { id: 'D', accountId: 'ORG', loaded: true, services: [] }
vi.mock('react-redux', () => ({
  useSelector: (select: any) => select(state),
  useDispatch: () => ({ devices: { fetchSingleFull }, networks: { fetchSingle: fetchNetwork } }),
  shallowEqual: (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b),
}))
vi.mock('react-router-dom', () => ({
  useParams: () => route,
  useLocation: () => ({ pathname: '/devices/D' }),
}))
vi.mock('../selectors/devices', () => ({
  selectDeviceService: () => [undefined, device],
  selectDeviceModelAttributes: () => ({ fetching: false, initialized: true }),
}))
vi.mock('../models/networks', () => ({ selectNetwork: () => shown.network, selectSharedNetwork: () => shown.network }))
vi.mock('../selectors/connections', () => ({ selectConnection: () => undefined }))
vi.mock('../helpers/uiHelper', () => ({ isRemoteUI: () => false }))
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: () => 'ME' }))
vi.mock('../constants', () => ({ REGEX_FIRST_PATH: /^\/\w+/, REGEX_SERVICE_ID: /^\w+$/ }))
vi.mock('../services/Context', async () => ({ DeviceContext: (await import('react')).createContext({}) }))

import { DeviceContextWrapper } from './DeviceContextWrapper'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

describe('a device page of another account’s device', () => {
  it('reads the device again once its detail read was let go of, though the account in use is read', async () => {
    const root = createRoot(document.createElement('div'))
    const render = () => root.render(<DeviceContextWrapper>{null}</DeviceContextWrapper>)
    await act(async () => render())
    expect(fetchSingleFull).not.toHaveBeenCalled()

    // Voided by a let-in (models/lists): needs reading again.
    state.lists = { ...state.lists, run: { detail: { 'ORG/D': { loaded: true, stale: true, from: 0 } } } }
    await act(async () => render())
    expect(fetchSingleFull).toHaveBeenCalledWith(expect.objectContaining({ id: 'D', accountId: 'ORG' }))
    // Shown already: read again in the background, never sent away from the page should that read fail.
    expect(fetchSingleFull.mock.calls[0][0].redirect).toBeUndefined()
  })

  it('on a service under a cloud network, watches the service’s read and the network’s apart', async () => {
    route.deviceID = undefined
    route.serviceID = 'S'
    shown.network = { id: 'N', accountId: 'ORG', cloud: true, loaded: true }
    fetchSingleFull.mockClear()
    state.lists = { ...state.lists, run: { detail: { 'ORG/S': { loaded: true, stale: true, from: 0 } } } }
    const root = createRoot(document.createElement('div'))
    await act(async () => root.render(<DeviceContextWrapper>{null}</DeviceContextWrapper>))
    expect(fetchNetwork).not.toHaveBeenCalled()
    expect(fetchSingleFull).toHaveBeenCalledWith(expect.objectContaining({ id: 'S', isService: true }))

    fetchSingleFull.mockClear()
    state.lists = { ...state.lists, run: { detail: { 'ORG/N': { loaded: true, stale: true, from: 0 } } } }
    await act(async () => root.render(<DeviceContextWrapper>{null}</DeviceContextWrapper>))
    expect(fetchNetwork).toHaveBeenCalled()
  })

  it('on a device’s page, a cloud network it shares is not its read: let go of, it starts nothing here', async () => {
    route.deviceID = 'D'
    route.serviceID = 'S'
    shown.network = { id: 'N', accountId: 'ORG', cloud: true, loaded: true }
    fetchSingleFull.mockClear()
    fetchNetwork.mockClear()
    state.lists = { ...state.lists, run: { detail: { 'ORG/N': { loaded: true, stale: true, from: 0 } } } }
    const root = createRoot(document.createElement('div'))
    await act(async () => root.render(<DeviceContextWrapper>{null}</DeviceContextWrapper>))
    expect(fetchNetwork).not.toHaveBeenCalled()
    expect(fetchSingleFull).not.toHaveBeenCalled()
  })

  it('a network read again that fails is not read again in a loop: once a letting go', async () => {
    route.deviceID = undefined
    route.serviceID = 'S'
    shown.network = { id: 'N', accountId: 'ORG', cloud: true, loaded: true }
    fetchSingleFull.mockClear()
    fetchNetwork.mockClear()
    const stale = { loaded: true, stale: true, from: 0 }
    state.lists = { ...state.lists, run: { detail: { 'ORG/N': stale } }, reading: {}, voids: { 'detail ORG/N': 1 } }
    const root = createRoot(document.createElement('div'))
    await act(async () => root.render(<DeviceContextWrapper>{null}</DeviceContextWrapper>))
    // Its read out, then failed: stale still.
    state.lists = { ...state.lists, reading: { 'detail ORG/N': { gen: 'g', reads: 1, more: 0 } } }
    await act(async () => root.render(<DeviceContextWrapper>{null}</DeviceContextWrapper>))
    state.lists = { ...state.lists, reading: {} }
    await act(async () => root.render(<DeviceContextWrapper>{null}</DeviceContextWrapper>))
    expect(fetchNetwork).toHaveBeenCalledTimes(1)
    // Let go of again: read once more.
    state.lists = { ...state.lists, voids: { 'detail ORG/N': 2 } }
    await act(async () => root.render(<DeviceContextWrapper>{null}</DeviceContextWrapper>))
    expect(fetchNetwork).toHaveBeenCalledTimes(2)
  })

  it('a device shown from storage whose first read was voided while out is read again', async () => {
    route.deviceID = 'D'
    route.serviceID = undefined
    shown.network = undefined
    fetchSingleFull.mockClear()
    // No entry this run (never read fresh), one read of it voided by a let-in.
    state.lists = { ...state.lists, run: {}, reading: {}, voids: { 'detail ORG/D': 1 } }
    const root = createRoot(document.createElement('div'))
    await act(async () => root.render(<DeviceContextWrapper>{null}</DeviceContextWrapper>))
    expect(fetchSingleFull).toHaveBeenCalledWith(expect.objectContaining({ id: 'D', accountId: 'ORG' }))
  })

  it('a device route never waits on, nor reads again for, a network it does not read', async () => {
    route.deviceID = 'D'
    route.serviceID = 'S'
    shown.network = { id: 'N', accountId: 'ORG', cloud: true, loaded: false }
    fetchSingleFull.mockClear()
    fetchNetwork.mockClear()
    state.lists = { ...state.lists, run: {}, reading: {}, voids: {} }
    const root = createRoot(document.createElement('div'))
    for (let i = 0; i < 3; i++) await act(async () => root.render(<DeviceContextWrapper>{null}</DeviceContextWrapper>))
    expect(fetchSingleFull).not.toHaveBeenCalled()
    expect(fetchNetwork).not.toHaveBeenCalled()
  })

  it('a service route whose network fell back to the built-in one is ready once its service is', async () => {
    route.deviceID = undefined
    route.serviceID = 'S'
    shown.network = { id: 'default', accountId: 'ORG', cloud: false, loaded: false }
    fetchSingleFull.mockClear()
    state.lists = { ...state.lists, run: {}, reading: {}, voids: {} }
    const root = createRoot(document.createElement('div'))
    for (let i = 0; i < 3; i++) await act(async () => root.render(<DeviceContextWrapper>{null}</DeviceContextWrapper>))
    expect(fetchSingleFull).not.toHaveBeenCalled()
  })
})
