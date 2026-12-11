import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONNECTION, DEFAULT_SERVICE } from '@common/constants'

// A peer-to-peer service in a browser: Launch Desktop in place of Connect, a plain button.
vi.mock('../../services/browser', () => ({ default: { hasBackend: false, isPortal: true }, windowOpen: vi.fn() }))
vi.mock('../../constants', () => ({ DESKTOP_PROTOCOL: 'remoteit://', EMBEDDED: false }))
vi.mock('../ConnectButton', () => ({ ConnectButton: () => <button data-testid="connect" /> }))
vi.mock('../../components/Notice', () => ({ Notice: () => null }))
// As the real one: what it does not use itself goes on to the button.
vi.mock('../DynamicButton', () => ({
  DynamicButton: ({ title, color, size, iconType, iconSize, icon, loading, fullWidth, ...rest }: any) => (
    <button {...rest}>{title}</button>
  ),
}))

import { ComboButton } from './ComboButton'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const service: IService = { ...DEFAULT_SERVICE, id: 'S1', deviceID: 'D1', attributes: { route: 'p2p' } }
let container: HTMLDivElement
let root: Root
let errors: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  container = document.createElement('div')
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  errors.mockRestore()
})

describe('Launch Desktop', () => {
  it('is given a button’s props alone: none of Connect’s own reaches the DOM', async () => {
    await act(async () =>
      root.render(
        <ComboButton
          size="large"
          fullWidth
          service={service}
          connection={{ ...DEFAULT_CONNECTION, id: 'S1' }}
          permissions={['CONNECT']}
          arrival
          all
          hold
          onClick={() => {}}
        />
      )
    )
    const button = container.querySelector('button')!
    expect(button.textContent).toBe('Launch Desktop')
    expect(container.querySelector('[data-testid="connect"]')).toBeNull()
    expect(errors).not.toHaveBeenCalled()
    expect(
      [...button.attributes].map(a => a.name).filter(n => /arrival|hold|permissions|service|connection|^all$/.test(n))
    ).toEqual([])
  })
})
