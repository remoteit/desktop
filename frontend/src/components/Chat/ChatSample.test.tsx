import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const agent = vi.hoisted(() => ({
  streamChat: vi.fn(),
  confirmTool: vi.fn(),
  backgroundDisable: vi.fn(),
  fetchConversation: vi.fn(),
  listConversations: vi.fn(),
  deleteConversation: vi.fn(),
  fetchUsage: vi.fn(),
  agentHealth: vi.fn(),
}))
const ui = vi.hoisted(() => ({ testUI: 'ON', chatPreview: true, chatSample: true } as Record<string, unknown>))
const live = vi.hoisted(() => ({ reply: { role: 'assistant', text: 'A real reply in flight', toolCalls: [] } }))

vi.mock('../../services/agent', () => ({
  ...agent,
  UsageLimitError: class UsageLimitError extends Error {},
  AgentAuthError: class AgentAuthError extends Error {},
  AgentStreamEndedError: class AgentStreamEndedError extends Error {},
  AgentNotLicensedError: class AgentNotLicensedError extends Error {},
}))
vi.mock('../../services/chatPopout', () => ({
  isChatPopout: false,
  broadcastChatSignout: vi.fn(),
  openChatPopout: vi.fn(),
  popIn: vi.fn(),
}))
vi.mock('../../services/oidc', () => ({ oidcLeaveRefused: () => true }))
vi.mock('../../services/browser', () => ({ default: {} }))
vi.mock('../../selectors/accounts', () => ({ selectActiveAccountId: () => '', isUserAccount: () => true }))
vi.mock('../../store', () => ({ store: { getState: () => state() } }))
vi.mock('../../i18n', () => ({ default: { t: (k: string) => k } }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, text?: any) =>
      typeof text === 'string' ? text : text?.defaultValue_other ?? text?.defaultValue ?? key,
  }),
  Trans: ({ defaults }: { defaults: string }) => defaults,
}))
vi.mock('react-redux', () => ({
  useSelector: (select: (s: any) => any) => select(state()),
  useDispatch: () => ({ chat: { set: vi.fn(), send: vi.fn(), stop: vi.fn(), confirm: vi.fn(), signIn: vi.fn() } }),
}))
vi.mock('../GuideBubble', () => ({ GuideBubble: ({ children }: { children: React.ReactNode }) => children }))
vi.mock('../Icon', () => ({ Icon: () => null }))
vi.mock('./ChatIntro', () => ({ ChatIntro: () => 'intro' }))

import { lightColors } from '../../styling'
import { ChatBody } from './ChatBody'
import chatModel, { defaultChatState } from '../../models/chat'

function state() {
  return { ui: { ...ui }, chat: { ...defaultChatState, conversationId: 'mine' }, chatLive: live, auth: {} } as any
}

Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  ResizeObserver: class {
    observe() {}
    disconnect() {}
  },
})
HTMLElement.prototype.scrollTo = () => {}

const theme = createTheme({
  palette: Object.fromEntries(Object.entries(lightColors).map(([name, main]) => [name, { main }])) as any,
})

describe('the sample conversation', () => {
  let root: Root
  let container: HTMLDivElement

  beforeEach(() => {
    Object.assign(ui, { testUI: 'ON', chatPreview: true, chatSample: true })
    Object.values(agent).forEach(fn => fn.mockReset())
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })
  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  const render = () =>
    act(() =>
      root.render(
        <ThemeProvider theme={theme}>
          <ChatBody />
        </ThemeProvider>
      )
    )

  it('renders each kind of item the chat shows', () => {
    render()
    const text = container.textContent || ''
    expect(text).toContain('Which of my devices are offline?')
    expect(container.querySelectorAll('ul li').length).toBeGreaterThan(0)
    expect(container.querySelectorAll('ol li').length).toBeGreaterThan(0)
    expect(container.querySelector('p code')).not.toBeNull()
    expect(container.querySelector('pre code')).not.toBeNull()
    expect(container.querySelector('a[href]')).not.toBeNull()
    expect(container.querySelector('table td')).not.toBeNull()
    expect(text).toContain('open_terminal')
    expect(text).toContain('office-nas has no SSH service')
    expect(text).toContain('restart_agent …')
    expect(container.querySelector('[role=progressbar]')).not.toBeNull()
    expect(text).toContain('Interrupted')
    expect(text).toContain('The agent wants to run')
    expect(text).toContain('Approve')
    expect(text).toContain('didn’t answer')
    expect(container.querySelector('[aria-valuenow="74"]')).not.toBeNull()
    expect(text).not.toContain('A real reply in flight')
    expect(container.querySelector('textarea')?.disabled).toBe(true)
  })

  it('shows the real conversation when the sample is off', () => {
    ui.chatSample = false
    render()
    expect(container.textContent).toContain('A real reply in flight')
    expect(container.textContent).not.toContain('Which of my devices are offline?')
  })

  it('needs Test UI on as well', () => {
    ui.testUI = undefined
    render()
    expect(container.textContent).not.toContain('Which of my devices are offline?')
  })

  it('asks the agent service for nothing while it shows', async () => {
    const dispatch = {
      chat: {
        set: vi.fn(),
        stop: vi.fn(),
        clearConversation: vi.fn(),
        loadConversations: vi.fn(),
        addUserMessage: vi.fn(),
        endTurn: vi.fn(),
      },
      chatLive: { clear: vi.fn() },
      organization: { fetch: vi.fn() },
    }
    const effects = (chatModel as any).effects(dispatch)
    const sample = {
      ...state(),
      chat: {
        ...defaultChatState,
        conversationId: 'mine',
        pendingConfirmation: { toolUseId: 't', toolName: 'x', input: {} },
        turnId: 'turn',
      },
    }
    await effects.send('hello', sample)
    await effects.confirm(true, sample)
    await effects.checkHealth(undefined, sample)
    await effects.syncTranscript(undefined, sample)
    await effects.loadUsage(undefined, sample)
    await effects.loadConversations(undefined, sample)
    await effects.openConversation('other', sample)
    await effects.removeConversation('mine', sample)
    Object.values(agent).forEach(fn => expect(fn).not.toHaveBeenCalled())
    expect(dispatch.chat.addUserMessage).not.toHaveBeenCalled()
  })
})
