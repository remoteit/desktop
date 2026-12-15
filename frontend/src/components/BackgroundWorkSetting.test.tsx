import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const mocks = vi.hoisted(() => {
  class AgentAuthError extends Error {}
  class BackgroundEnrollmentError extends Error {
    constructor(readonly reason: string) {
      super(reason)
    }
  }
  return {
    AgentAuthError,
    BackgroundEnrollmentError,
    startBackgroundEnrollment: vi.fn(),
    backgroundStatus: vi.fn(),
    backgroundDisable: vi.fn(),
    tab: { open: vi.fn(), close: vi.fn() },
    state: { auth: { user: { id: 'alice' } as { id: string } | undefined } },
  }
})
vi.mock('../services/agent', () => ({
  AgentAuthError: mocks.AgentAuthError,
  BackgroundEnrollmentError: mocks.BackgroundEnrollmentError,
  startBackgroundEnrollment: mocks.startBackgroundEnrollment,
  backgroundStatus: mocks.backgroundStatus,
  backgroundDisable: mocks.backgroundDisable,
}))
vi.mock('../services/browser', () => ({ pendingWindow: () => mocks.tab }))
vi.mock('../selectors/state', () => ({ getUserId: (state: typeof mocks.state) => state.auth.user?.id || '' }))
vi.mock('react-redux', () => ({ useSelector: (select: (state: unknown) => unknown) => select(mocks.state) }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_: string, fallback: string) => fallback }) }))
vi.mock('../helpers/sleep', () => ({ default: () => Promise.resolve() }))
vi.mock('./ListItemSetting', () => ({
  ListItemSetting: (props: { label: string; toggle: boolean; disabled?: boolean; onClick: () => void }) => (
    <button disabled={props.disabled} aria-pressed={props.toggle} onClick={props.onClick}>
      {props.label}
    </button>
  ),
}))

import { BackgroundWorkSetting, ENROLLMENT_START_TIMEOUT_MS } from './BackgroundWorkSetting'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const URL = 'https://login.remote.it/authorize?state=s'

/* A start the test answers by hand. It rejects on abort, as fetch does. */
function deferredStart() {
  const calls: Array<{ resolve: (url: string) => void; reject: (error: unknown) => void; signal: AbortSignal }> = []
  mocks.startBackgroundEnrollment.mockImplementation(
    (signal: AbortSignal) =>
      new Promise((resolve, reject) => {
        calls.push({ resolve, reject, signal })
        signal.addEventListener('abort', () => reject(new mocks.BackgroundEnrollmentError('failed')))
      })
  )
  return calls
}

describe('BackgroundWorkSetting', () => {
  let root: Root
  let container: HTMLDivElement
  const flush = () => act(async () => {})
  const render = () => act(() => root.render(<BackgroundWorkSetting />))
  const toggle = () => container.querySelector('button')!
  const click = () => act(() => toggle().click())
  const alert = () => container.querySelector('[role="alert"]')?.textContent

  beforeEach(async () => {
    mocks.state.auth.user = { id: 'alice' }
    mocks.startBackgroundEnrollment.mockReset()
    mocks.backgroundStatus.mockReset().mockResolvedValue(false)
    mocks.backgroundDisable.mockReset().mockResolvedValue(undefined)
    mocks.tab.open.mockReset().mockResolvedValue(true)
    mocks.tab.close.mockReset()
    container = document.createElement('div')
    root = createRoot(container)
    await render()
    await flush()
  })
  afterEach(() => {
    act(() => root.unmount())
    vi.useRealTimers()
  })

  it('sends the reserved tab to the consent page, and is disabled until it is ready', async () => {
    const calls = deferredStart()
    await click()
    expect(toggle().disabled).toBe(true)
    mocks.backgroundStatus.mockResolvedValue(true)
    await act(async () => calls[0].resolve(URL))
    await flush()
    expect(mocks.tab.open).toHaveBeenCalledWith(URL)
    expect(mocks.tab.close).not.toHaveBeenCalled()
    expect(toggle().disabled).toBe(false)
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
    expect(alert()).toBeUndefined()
  })

  it('announces a failure, and closes the reserved tab', async () => {
    mocks.startBackgroundEnrollment.mockRejectedValue(new mocks.BackgroundEnrollmentError('unsupported'))
    await click()
    await flush()
    expect(mocks.tab.close).toHaveBeenCalled()
    expect(alert()).toBe('The agent service cannot turn this on yet. Try again later.')
    expect(toggle().disabled).toBe(false)
  })

  it('says so when the consent page could not be opened', async () => {
    mocks.startBackgroundEnrollment.mockResolvedValue(URL)
    mocks.tab.open.mockResolvedValue(false)
    await click()
    await flush()
    expect(alert()).toMatch(/Could not open the consent page/)
  })

  it('gives up on an agent that does not answer, closing the tab', async () => {
    vi.useFakeTimers()
    const calls = deferredStart()
    await click()
    await act(async () => vi.advanceTimersByTime(ENROLLMENT_START_TIMEOUT_MS - 1))
    expect(calls[0].signal.aborted).toBe(false)
    await act(async () => vi.advanceTimersByTime(1))
    expect(calls[0].signal.aborted).toBe(true)
    expect(mocks.tab.close).toHaveBeenCalled()
    expect(alert()).toBe('Could not reach the agent service. Try again.')
    expect(toggle().disabled).toBe(false)
  })

  it('leaving the page ends the start: nothing opens, the reserved tab closes', async () => {
    mocks.startBackgroundEnrollment.mockImplementation((signal: AbortSignal) => {
      // An answer that arrives after the abort must still be dropped
      return new Promise(resolve => signal.addEventListener('abort', () => resolve(URL)))
    })
    await click()
    act(() => root.unmount())
    await flush()
    expect(mocks.tab.open).not.toHaveBeenCalled()
    expect(mocks.tab.close).toHaveBeenCalled()
    root = createRoot(container) // for afterEach
  })

  it('signing out or switching account ends the start, and a late failure from it shows nothing', async () => {
    mocks.startBackgroundEnrollment.mockImplementation(
      () => new Promise((_, reject) => setTimeout(() => reject(new mocks.BackgroundEnrollmentError('failed')), 50))
    )
    await click()
    mocks.state.auth.user = { id: 'bob' }
    await render()
    expect(mocks.startBackgroundEnrollment.mock.calls[0][0].aborted).toBe(true)
    expect(toggle().disabled).toBe(false)
    // bob starts his own, which succeeds before alice's stale start fails
    mocks.startBackgroundEnrollment.mockResolvedValueOnce(URL)
    mocks.backgroundStatus.mockResolvedValue(true)
    await click()
    await flush()
    await act(() => new Promise(resolve => setTimeout(resolve, 80)))
    expect(mocks.tab.open).toHaveBeenCalledTimes(1)
    expect(alert()).toBeUndefined()
  })
})
