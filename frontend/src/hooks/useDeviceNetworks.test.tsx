import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { read, state } = vi.hoisted(() => ({
  read: vi.fn(),
  state: { current: { locks: {} as ILookup<any> } },
}))
vi.mock('../services/graphQLDeviceNetworks', () => ({ graphQLDeviceNetworks: read }))
vi.mock('../services/graphQLDaemon', () => ({ UNSUPPORTED: 'UNSUPPORTED' }))
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: () => 'ACME' }))
vi.mock('react-redux', () => ({ useSelector: (select: any) => select({ accounts: state.current }) }))

import { useDeviceNetworks } from './useDeviceNetworks'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let networks: any
const Probe: React.FC = () => {
  networks = useDeviceNetworks().networks
  return null
}
const render = () => act(async () => root.render(<Probe />))

beforeEach(() => {
  read.mockReset()
  state.current = { locks: {} }
  root = createRoot(document.createElement('div'))
})
afterEach(() => act(() => root.unmount()))

// An organization whose sign-in rule refuses this session: its networks are refused until the session is upgraded.
describe('useDeviceNetworks — a refused read', () => {
  it('is read again when the account is let in, and kept once it answers', async () => {
    state.current = { locks: { ACME: { code: 'SSO_REQUIRED' } } }
    read.mockResolvedValue('ERROR')
    await render()
    expect(networks).toBe('ERROR')

    read.mockResolvedValue([{ id: 'net-1' }])
    state.current = { locks: {} }
    await render()
    expect(read).toHaveBeenCalledTimes(2)
    expect(networks).toEqual([{ id: 'net-1' }])

    // Asked for again on another page: the answer kept.
    await act(() => root.unmount())
    root = createRoot(document.createElement('div'))
    await render()
    expect(read).toHaveBeenCalledTimes(2)
  })
})
