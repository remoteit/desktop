import { describe, expect, it, vi } from 'vitest'

vi.mock('../selectors/organizations', () => ({ selectUserLimitsLookup: (state: any) => state.limits }))
vi.mock('../services/browser', () => ({ default: {} }))
vi.mock('./useViewportWidth', () => ({}))

import { selectChatEnabled, selectChatProbesHealth } from './useChatEnabled'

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
