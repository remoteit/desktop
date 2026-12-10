import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi } from 'vitest'

const { on } = vi.hoisted(() => ({ on: vi.fn() }))
vi.mock('../services/multiPortServices', () => ({ multiPortServicesOn: on }))

import { useMultiPortServices } from './useMultiPortServices'
import { forgetAccounts } from '../models/accountScope'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

describe('whether an account’s services take a list of ports, in an open form', () => {
  it('is asked again once the account is let in, keeping what was known meanwhile; a read made before is not taken', async () => {
    let before: (value: boolean) => void = () => {}
    on.mockResolvedValueOnce(false)
    const Show = () => <div>{String(useMultiPortServices('A'))}</div>
    const container = document.createElement('div')
    await act(async () => createRoot(container).render(<Show />))
    expect(container.textContent).toBe('false')

    // Read again (a reload), then the account is let in while that read is out.
    on.mockReturnValueOnce(new Promise<boolean>(resolve => (before = resolve))).mockResolvedValueOnce(true)
    await act(async () => forgetAccounts(['A']))
    expect(on).toHaveBeenCalledTimes(2)
    await act(async () => forgetAccounts(['A']))
    expect(container.textContent).toBe('true')
    await act(async () => before(false))
    expect(container.textContent).toBe('true')

    // Asked again, and the read fails: not known, which is not off — an open form keeps its ports.
    on.mockResolvedValueOnce(undefined)
    await act(async () => forgetAccounts(['A']))
    expect(container.textContent).toBe('true')
  })
})
