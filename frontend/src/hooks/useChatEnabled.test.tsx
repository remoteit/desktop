import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'

const view = vi.hoisted(() => ({ pathname: '/devices', state: {} as any }))

vi.mock('../selectors/organizations', () => ({ selectUserLimitsLookup: (state: any) => state.limits }))
vi.mock('../services/browser', () => ({ default: {} }))
vi.mock('./useViewportWidth', () => ({}))
vi.mock('react-redux', () => ({
  useSelector: (select: (s: any) => any) => select(view.state),
  useDispatch: () => ({ ui: { pop: vi.fn(), setPersistent: vi.fn() } }),
}))
vi.mock('react-router-dom', () => ({ useLocation: () => ({ pathname: view.pathname }) }))

import { selectChatEnabled, selectChatProbesHealth, useChatOpen, useChatShown, useChatToggle } from './useChatEnabled'

const state = (ui: { testUI?: string; chatPreview?: boolean; chatSample?: boolean }, licensed = false) =>
  ({ ui, limits: licensed ? { 'ai-agent': true } : {} } as any)

describe('the chat gate', () => {
  it('opens for an account without the licence only while Test UI and the preview are both on', () => {
    expect(selectChatEnabled(state({ testUI: 'ON', chatPreview: true }))).toBe(true)
    expect(selectChatEnabled(state({ testUI: 'HIGHLIGHT', chatPreview: true }))).toBe(true)
    expect(selectChatEnabled(state({ chatPreview: true }))).toBe(false)
    expect(selectChatEnabled(state({ testUI: 'ON' }))).toBe(false)
    expect(selectChatEnabled(state({}))).toBe(false)
  })

  it('is unchanged for a licensed account', () => {
    expect(selectChatEnabled(state({}, true))).toBe(true)
    expect(selectChatEnabled(state({ testUI: 'ON', chatPreview: true }, true))).toBe(true)
    expect(selectChatProbesHealth(state({}, true))).toBe(true)
    expect(selectChatProbesHealth(state({ testUI: 'ON', chatPreview: true }, true))).toBe(true)
  })

  it('skips the health probe only while previewing without the licence', () => {
    expect(selectChatProbesHealth(state({ testUI: 'ON', chatPreview: true }))).toBe(false)
    expect(selectChatProbesHealth(state({ chatPreview: true }))).toBe(true)
  })
})

describe('the side panel and the Agent page', () => {
  const read = (pathname: string, ui: { chatOpen?: boolean; chatPoppedOut?: boolean }) => {
    view.pathname = pathname
    view.state = { ui: { chatOpen: false, chatPoppedOut: false, ...ui }, limits: { 'ai-agent': true } }
    const seen: { shown?: boolean; open?: boolean; button?: boolean; held?: boolean } = {}
    const Probe = () => {
      const toggle = useChatToggle()
      seen.shown = useChatShown()
      seen.open = useChatOpen()
      seen.button = toggle.show
      seen.held = toggle.open
      return null
    }
    const root = createRoot(document.createElement('div'))
    act(() => root.render(<Probe />))
    act(() => root.unmount())
    return seen
  }

  it('stands the side panel and its button aside on the Agent page, where the chat still shows', () => {
    expect(read('/agent', {})).toEqual({ shown: true, open: false, button: false, held: false })
    expect(read('/agent/chat', { chatOpen: true })).toEqual({ shown: true, open: false, button: false, held: true })
  })

  it('shows the side panel elsewhere only once it is opened', () => {
    expect(read('/devices', {})).toEqual({ shown: false, open: false, button: true, held: false })
    expect(read('/devices', { chatOpen: true })).toEqual({ shown: true, open: true, button: true, held: true })
    expect(read('/agents', { chatOpen: true })).toEqual({ shown: true, open: true, button: true, held: true })
  })

  it('shows the chat nowhere in this window while it is popped out', () => {
    const hidden = { shown: false, open: false, button: false, held: false }
    expect(read('/agent/chat', { chatOpen: true, chatPoppedOut: true })).toEqual(hidden)
    expect(read('/devices', { chatOpen: true, chatPoppedOut: true })).toEqual(hidden)
  })
})
