import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const auth = vi.hoisted(() => ({ userId: '' }))

vi.mock('react-redux', () => ({
  useSelector: (select: (state: any) => any) => select({ auth: { user: { id: auth.userId } } }),
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, text?: unknown) => (typeof text === 'string' ? text : key) }),
}))
vi.mock('./ChatUsage', () => ({ ChatUsage: () => null }))
vi.mock('../../buttons/IconButton', () => ({
  IconButton: ({ title, onClick }: { title: string; onClick: () => void }) => (
    <button title={title} onClick={onClick} />
  ),
}))

import { ChatInput } from './ChatInput'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

describe('ChatInput', () => {
  let root: Root
  let container: HTMLDivElement
  const onSend = vi.fn()

  const mount = () => {
    root = createRoot(container)
    act(() => root.render(<ChatInput disabled={false} streaming={false} onSend={onSend} onStop={() => {}} />))
  }
  const textarea = () => container.querySelector('textarea')!
  const type = (value: string) => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    act(() => {
      setValue.call(textarea(), value)
      textarea().dispatchEvent(new Event('input', { bubbles: true }))
    })
  }

  let people = 0

  beforeEach(() => {
    auth.userId = `user-${++people}`
    container = document.createElement('div')
    document.body.appendChild(container)
    onSend.mockReset()
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('keeps the draft when the composer moves to the full page', () => {
    mount()
    type('Which devices are offline?')
    act(() => root.unmount())
    mount()
    expect(textarea().value).toBe('Which devices are offline?')
  })

  it('starts the next composer empty once the draft is sent', () => {
    mount()
    type('Which devices are offline?')
    act(() => textarea().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    expect(onSend).toHaveBeenCalledWith('Which devices are offline?')
    act(() => root.unmount())
    mount()
    expect(textarea().value).toBe('')
  })

  it('does not offer the draft to the next person to sign in', () => {
    mount()
    type('My router password is…')
    act(() => root.unmount())
    auth.userId = 'someone-else'
    mount()
    expect(textarea().value).toBe('')
  })
})
