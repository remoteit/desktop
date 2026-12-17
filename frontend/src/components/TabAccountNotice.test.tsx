import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { auth, state, gone } = vi.hoisted(() => ({
  auth: { signInAgain: vi.fn(), switchAccount: vi.fn() },
  state: { auth: { signInFailed: false, signInErrorCode: undefined as string | undefined } },
  gone: { email: 'x@x.test' as string | undefined },
}))
vi.mock('react-redux', () => ({
  useSelector: (select: (s: any) => any) => select(state),
  useDispatch: () => ({ auth }),
}))
vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({
    t: (_: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (__, name) => values?.[name] ?? ''),
  }),
}))
vi.mock('../services/oidc', () => ({ oidcSubscribe: () => () => {}, oidcTabAccountGone: () => gone.email }))
// The store is the app's, never this test's: loaded, it would read oidc through the mock above.
vi.mock('../store', () => ({}))

import { TabAccountNotice } from './TabAccountNotice'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

describe('TabAccountNotice', () => {
  let root: Root
  let container: HTMLDivElement
  beforeEach(() => {
    container = document.createElement('div')
    root = createRoot(container)
    state.auth = { signInFailed: false, signInErrorCode: undefined }
    gone.email = 'x@x.test'
  })
  afterEach(() => act(() => root.unmount()))

  it('says the account is signed out here and offers it again, or another', () => {
    act(() => root.render(<TabAccountNotice bar />))
    expect(container.textContent).toContain('x@x.test is signed out in this browser')
    const [again, another] = [...container.querySelectorAll('button')]
    act(() => again.click())
    act(() => another.click())
    expect(auth.signInAgain).toHaveBeenCalledWith('x@x.test')
    expect(auth.switchAccount).toHaveBeenCalledTimes(1)
  })

  it('across the app, says a "Sign in again" that failed', () => {
    state.auth = { signInFailed: true, signInErrorCode: 'otherAccount' }
    act(() => root.render(<TabAccountNotice bar />))
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      'That was a different account. Sign in again with this one.'
    )
  })

  it('nothing while the tab’s account is signed in', () => {
    gone.email = undefined
    act(() => root.render(<TabAccountNotice bar />))
    expect(container.textContent).toBe('')
  })
})
