import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi } from 'vitest'

/* A device page of a device another account lists: its detail read is its own (models/lists), not the list of the
   account in use — voided by a forgetting or a let-in, it is read again here. */

const { state, fetchSingleFull } = vi.hoisted(() => ({
  state: {
    user: {},
    backend: {},
    connections: { all: [] },
    lists: { entries: { devices: { ME: { loaded: true, stale: false, from: 0 } } }, details: {}, reading: {} },
  } as any,
  fetchSingleFull: vi.fn(),
}))
const device = { id: 'D', accountId: 'ORG', loaded: true, services: [] }
vi.mock('react-redux', () => ({
  useSelector: (select: any) => select(state),
  useDispatch: () => ({ devices: { fetchSingleFull }, networks: {} }),
  shallowEqual: (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b),
}))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ deviceID: 'D' }),
  useLocation: () => ({ pathname: '/devices/D' }),
}))
vi.mock('../selectors/devices', () => ({
  selectDeviceService: () => [undefined, device],
  selectDeviceModelAttributes: () => ({ fetching: false, initialized: true }),
}))
vi.mock('../models/networks', () => ({ selectNetwork: () => undefined, selectSharedNetwork: () => undefined }))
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
    state.lists = { ...state.lists, details: { 'ORG/D': { loaded: true, stale: true, from: 0 } } }
    await act(async () => render())
    expect(fetchSingleFull).toHaveBeenCalledWith(expect.objectContaining({ id: 'D', accountId: 'ORG' }))
  })
})
