import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi } from 'vitest'

const { runs } = vi.hoisted(() => ({ runs: vi.fn() }))
vi.mock('../services/graphQLLocations', () => ({ graphQLDeviceLocation: runs }))
vi.mock('./useDeviceSessions', () => ({ useDeviceSessions: () => true }))

import { useDeviceCarries } from './useDeviceCarries'
import { setDeviceCarries } from '../services/deviceCarries'
import { forgetAccounts } from '../models/accountScope'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const Show: React.FC<{ id?: string }> = ({ id = 'D1' }) => <div>{String(useDeviceCarries({ id }))}</div>

describe('whether a device serves a location', () => {
  it('is asked again for a device still shown when the cache is dropped with any account forgotten', async () => {
    runs.mockResolvedValue({ device: { id: 'D1' }, state: 'ACTIVE' })
    const container = document.createElement('div')
    await act(async () => createRoot(container).render(<Show />))
    expect(container.textContent).toBe('true')
    expect(runs).toHaveBeenCalledTimes(1)

    // An organization left, a role changed: every cache beside the store is dropped, with no account let in.
    await act(async () => forgetAccounts(['OTHER']))
    expect(runs).toHaveBeenCalledTimes(2)
    expect(container.textContent).toBe('true')
  })

  it('keeps what a change answered since says over the answer to a read made before it', async () => {
    let answer: (value: unknown) => void = () => {}
    runs.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    const container = document.createElement('div')
    await act(async () => createRoot(container).render(<Show id="D2" />))
    // Removed from its location, the change answered; the read from before answers after.
    await act(async () => setDeviceCarries('D2', false))
    await act(async () => answer({ device: { id: 'D2' }, state: 'ACTIVE' }))
    expect(container.textContent).toBe('false')
  })
})

describe('a device that serves none by nature', () => {
  it('a virtual device is never asked, and serves none', async () => {
    runs.mockClear()
    const Virtual: React.FC = () => <div>{String(useDeviceCarries({ id: 'V1', virtual: true }))}</div>
    const container = document.createElement('div')
    await act(async () => createRoot(container).render(<Virtual />))
    expect(container.textContent).toBe('false')
    expect(runs).not.toHaveBeenCalled()
  })
})
