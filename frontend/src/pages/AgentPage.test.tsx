import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const list = vi.hoisted(() => ({
  items: [] as { id: string; title: string | null; createdAt: string; updatedAt: string }[],
  currentId: '',
}))
const push = vi.hoisted(() => vi.fn())
const chat = vi.hoisted(() => ({ loadConversations: vi.fn(), newConversation: vi.fn(), openConversation: vi.fn() }))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, text?: unknown) => (typeof text === 'string' ? text : key) }),
}))
vi.mock('react-redux', () => ({ useDispatch: () => ({ chat }) }))
vi.mock('react-router-dom', () => ({ useHistory: () => ({ push }) }))
vi.mock('../components/Chat/Conversations', async importOriginal => ({
  ...(await importOriginal<object>()),
  useConversationList: () => list,
  DeleteConversation: ({ conversation }: { conversation: { id: string } | null }) =>
    conversation ? <div data-deleting={conversation.id} /> : null,
}))
vi.mock('../components/Container', () => ({
  Container: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock('../components/Timestamp', () => ({ Timestamp: () => null }))
vi.mock('../components/Icon', () => ({ Icon: () => null }))
vi.mock('../hooks/useReadAgain', () => ({
  useReadEffect: (effect: () => void) => React.useEffect(effect, []),
}))

import { AgentPage } from './AgentPage'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const conversation = (id: string, title: string | null) => ({ id, title, createdAt: '', updatedAt: '' })

describe('AgentPage', () => {
  let root: Root
  let container: HTMLDivElement

  const render = (items = list.items, currentId = '') => {
    Object.assign(list, { items, currentId })
    act(() => root.render(<AgentPage />))
  }
  const row = (label: string) =>
    Array.from(container.querySelectorAll<HTMLElement>('.MuiListItemButton-root')).find(item =>
      item.textContent?.startsWith(label)
    )!

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    push.mockReset()
    Object.values(chat).forEach(fn => fn.mockReset())
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('reads the list when it shows', () => {
    render([])
    expect(chat.loadConversations).toHaveBeenCalledTimes(1)
    expect(row('No past conversations')).toBeTruthy()
  })

  it('starts a new chat on its own screen', () => {
    render([conversation('a', 'Router check')], 'a')
    act(() => row('New chat').click())
    expect(chat.newConversation).toHaveBeenCalled()
    expect(push).toHaveBeenCalledWith('/agent/chat')
  })

  it('opens another conversation, and marks the open one', () => {
    render([conversation('a', 'Router check'), conversation('b', null)], 'b')
    expect(row('New conversation').classList.contains('Mui-selected')).toBe(true)
    expect(row('Router check').classList.contains('Mui-selected')).toBe(false)
    act(() => row('Router check').click())
    expect(chat.openConversation).toHaveBeenCalledWith('a')
    expect(push).toHaveBeenCalledWith('/agent/chat')
  })

  it('shows the open conversation without loading it again', () => {
    render([conversation('a', 'Router check')], 'a')
    act(() => row('Router check').click())
    expect(chat.openConversation).not.toHaveBeenCalled()
    expect(push).toHaveBeenCalledWith('/agent/chat')
  })

  it('asks before deleting, and does not open the conversation it deletes', () => {
    render([conversation('a', 'Router check')])
    act(() => row('Router check').querySelector<HTMLButtonElement>('.remove')!.click())
    expect(container.querySelector('[data-deleting="a"]')).toBeTruthy()
    expect(chat.openConversation).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })
})
