import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi } from 'vitest'

const { runs } = vi.hoisted(() => ({ runs: vi.fn() }))
vi.mock('../services/graphQLDeviceRuns', () => ({ graphQLDeviceRuns: runs }))
vi.mock('./useDeviceSessions', () => ({ useDeviceSessions: () => true }))

import { useDeviceCarries } from './useDeviceCarries'
import { setDeviceCarries } from '../services/deviceCarries'
import { forgetAccounts } from '../models/accountScope'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const Show: React.FC<{ id?: string }> = ({ id = 'D1' }) => <div>{String(useDeviceCarries({ id }))}</div>

describe('whether a device carries an exit or a proxy', () => {
  it('is asked again for a device still shown when the cache is dropped with any account forgotten', async () => {
    runs.mockResolvedValue({ exit: { id: 'E1' }, proxy: null })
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
    // Its last run removed, the change answered; the read from before answers after.
    await act(async () => setDeviceCarries('D2', { exit: null, proxy: null } as any))
    await act(async () => answer({ exit: { id: 'E1' }, proxy: null }))
    expect(container.textContent).toBe('false')
  })
})
