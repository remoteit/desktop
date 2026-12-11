import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TopBars } from './TopBars'

// The app-wide bars on a phone: while one shows, the bars keep clear of the status bar and say so; with none, they take
// no room and the panels keep their own inset.

const insets = {
  top: 51,
  bottom: 0,
  left: 0,
  right: 0,
  topPx: '51px',
  bottomPx: '',
  leftPx: '',
  rightPx: '',
} as ILayout['insets']
let host: HTMLDivElement
let height = 0
let restore: PropertyDescriptor | undefined

beforeEach(() => {
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  restore = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => height })
})

afterEach(() => {
  if (restore) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', restore)
  host.remove()
})

async function render(bar: boolean, withInsets = insets) {
  height = bar ? 80 : 0
  const shown = vi.fn()
  const root = createRoot(host)
  await act(async () => {
    root.render(
      <TopBars insets={withInsets} onShown={shown}>
        {bar ? <div>bar</div> : null}
      </TopBars>
    )
  })
  const wrap = host.querySelector('[data-top-bars]') as HTMLElement
  return { shown, wrap, root }
}

describe('TopBars', () => {
  it('keeps a bar clear of the status bar and says a bar shows', async () => {
    const { shown, wrap, root } = await render(true)
    expect(shown).toHaveBeenLastCalledWith(true)
    // The whole inset: the hook's top is the inset less spacing.sm (12).
    expect(getComputedStyle(wrap).paddingTop).toBe('63px')
    // Unmounted with the bar still up (signed out): none shows any more.
    act(() => root.unmount())
    expect(shown).toHaveBeenLastCalledWith(false)
  })

  it('takes no room with no bar, and says none shows', async () => {
    const { shown, wrap, root } = await render(false)
    expect(shown).toHaveBeenLastCalledWith(false)
    expect(getComputedStyle(wrap).paddingTop).toBe('')
    act(() => root.unmount())
  })

  it('adds nothing where there is no inset (a desktop)', async () => {
    const { shown, wrap, root } = await render(true, { ...insets, top: 0, topPx: '' })
    expect(shown).toHaveBeenLastCalledWith(true)
    expect(getComputedStyle(wrap).paddingTop).toBe('')
    act(() => root.unmount())
  })
})
