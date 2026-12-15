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
    openExternalLink: vi.fn(),
    sleep: vi.fn(),
    session: { key: 'alice s1' as string | undefined },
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
vi.mock('../services/browser', () => ({ openExternalLink: mocks.openExternalLink }))
vi.mock('../services/oidc', () => ({ oidcSessionKey: () => mocks.session.key }))
vi.mock('../selectors/state', () => ({ getUserId: (state: typeof mocks.state) => state.auth.user?.id || '' }))
vi.mock('react-redux', () => ({ useSelector: (select: (state: unknown) => unknown) => select(mocks.state) }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_: string, fallback: string) => fallback }) }))
vi.mock('../helpers/sleep', () => ({ default: mocks.sleep }))
vi.mock('./ListItemSetting', () => ({
  ListItemSetting: (props: {
    label?: string
    toggle?: boolean
    disabled?: boolean
    button?: string
    onClick?: () => void
    onButtonClick?: () => void
  }) =>
    props.button ? (
      <button data-role="continue" onClick={props.onButtonClick}>
        {props.button}
      </button>
    ) : (
      <button data-role="toggle" disabled={props.disabled} aria-pressed={props.toggle} onClick={props.onClick}>
        {props.label}
      </button>
    ),
}))

import { BackgroundWorkSetting, ENROLLMENT_START_TIMEOUT_MS, CONSENT_LINK_TTL_MS } from './BackgroundWorkSetting'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const URL = 'https://login.remote.it/authorize?state=s'

describe('BackgroundWorkSetting', () => {
  let root: Root
  let container: HTMLDivElement
  const flush = () => act(async () => {})
  const render = () => act(() => root.render(<BackgroundWorkSetting />))
  const toggle = () => container.querySelector<HTMLButtonElement>('[data-role="toggle"]')!
  const continueAction = () => container.querySelector<HTMLButtonElement>('[data-role="continue"]')
  const alert = () => container.querySelector('[role="alert"]')?.textContent
  const turnOn = async () => {
    await act(() => toggle().click())
    await flush()
  }

  beforeEach(async () => {
    mocks.state.auth.user = { id: 'alice' }
    mocks.session.key = 'alice s1'
    mocks.startBackgroundEnrollment.mockReset().mockResolvedValue(URL)
    mocks.backgroundStatus.mockReset().mockResolvedValue(false)
    mocks.backgroundDisable.mockReset().mockResolvedValue(undefined)
    mocks.openExternalLink.mockReset().mockResolvedValue(true)
    mocks.sleep.mockReset().mockResolvedValue(undefined)
    container = document.createElement('div')
    root = createRoot(container)
    await render()
    await flush()
  })
  afterEach(() => {
    act(() => root.unmount())
    vi.useRealTimers()
  })

  it('turning it on offers Continue, opens nothing yet, and the click opens the consent page', async () => {
    let answer: (url: string) => void = () => {}
    mocks.startBackgroundEnrollment.mockReturnValue(new Promise(resolve => (answer = resolve)))
    await act(() => toggle().click())
    expect(toggle().disabled).toBe(true)
    await act(async () => answer(URL))
    expect(toggle().disabled).toBe(false)
    expect(continueAction()?.textContent).toBe('Continue to sign in')
    expect(mocks.openExternalLink).not.toHaveBeenCalled()

    mocks.backgroundStatus.mockResolvedValue(true)
    await act(() => continueAction()!.click())
    await flush()
    expect(mocks.openExternalLink).toHaveBeenCalledExactlyOnceWith(URL)
    expect(continueAction()).toBeNull()
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
    expect(alert()).toBeUndefined()
  })

  it('opens the link inside the click, before anything is awaited', async () => {
    await turnOn()
    let openedDuringClick = false
    mocks.openExternalLink.mockImplementation(() => {
      openedDuringClick = true
      return Promise.resolve(true)
    })
    act(() => {
      continueAction()!.click()
      expect(openedDuringClick).toBe(true)
    })
    await flush()
  })

  it('the deadline covers the whole start, a stalled token or issuer check included, and a late answer is dropped', async () => {
    vi.useFakeTimers()
    let answer: (url: string) => void = () => {}
    // Stands in for a start stalled before its fetch: it never looks at the signal
    mocks.startBackgroundEnrollment.mockReturnValue(new Promise(resolve => (answer = resolve)))
    await act(() => toggle().click())
    await act(async () => vi.advanceTimersByTime(ENROLLMENT_START_TIMEOUT_MS - 1))
    expect(toggle().disabled).toBe(true)
    await act(async () => vi.advanceTimersByTime(1))
    expect(mocks.startBackgroundEnrollment.mock.calls[0][0].aborted).toBe(true)
    expect(toggle().disabled).toBe(false)
    expect(alert()).toBe("Couldn't reach the agent service. Try again.")
    await act(async () => answer(URL))
    expect(continueAction()).toBeNull()
  })

  it.each([
    [new mocks.BackgroundEnrollmentError('unreachable'), "Couldn't reach the agent service. Try again."],
    [new mocks.BackgroundEnrollmentError('failed'), "Couldn't start background work. Try again."],
    [new mocks.BackgroundEnrollmentError('unsupported'), 'The agent service cannot turn this on yet. Try again later.'],
    [new mocks.BackgroundEnrollmentError('forbidden'), 'The agent service does not allow background work for you.'],
    [new mocks.AgentAuthError(), 'The agent refused your sign-in. Sign in again, then turn this on.'],
  ])('announces a failed start: %s', async (reason, text) => {
    mocks.startBackgroundEnrollment.mockRejectedValue(reason)
    await turnOn()
    expect(alert()).toBe(text)
    expect(continueAction()).toBeNull()
    expect(toggle().disabled).toBe(false)
  })

  it('says so when a phone could not open the browser', async () => {
    mocks.openExternalLink.mockResolvedValue(false)
    await turnOn()
    await act(() => continueAction()!.click())
    await flush()
    expect(alert()).toBe("Couldn't open your browser. Try again.")
  })

  it('shows no Continue when the session changed while the start ran (another tab signed out or switched)', async () => {
    let answer: (url: string) => void = () => {}
    mocks.startBackgroundEnrollment.mockReturnValue(new Promise(resolve => (answer = resolve)))
    await act(() => toggle().click())
    mocks.session.key = 'bob s2'
    await act(async () => answer(URL))
    expect(continueAction()).toBeNull()
    expect(toggle().disabled).toBe(false)
  })

  it('opens nothing when the session changed between Continue appearing and the click', async () => {
    await turnOn()
    mocks.session.key = undefined
    await act(() => continueAction()!.click())
    await flush()
    expect(mocks.openExternalLink).not.toHaveBeenCalled()
    expect(continueAction()).toBeNull()
  })

  it('a sign-out or account switch here takes the Continue away', async () => {
    await turnOn()
    mocks.state.auth.user = { id: 'bob' }
    await render()
    expect(continueAction()).toBeNull()
  })

  it('Continue expires well before the agent forgets the flow', async () => {
    vi.useFakeTimers()
    await turnOn()
    expect(continueAction()).not.toBeNull()
    expect(CONSENT_LINK_TTL_MS).toBeLessThan(10 * 60_000)
    await act(async () => vi.advanceTimersByTime(CONSENT_LINK_TTL_MS))
    expect(continueAction()).toBeNull()
  })

  it('a retry keeps watching for the consent the first click opened, even when the retry fails', async () => {
    let approve = false
    mocks.backgroundStatus.mockImplementation(async () => approve)
    let polled = 0
    mocks.sleep.mockImplementation(async () => {
      polled++
      // The person approves the FIRST consent page while the second start is failing
      if (polled === 3) approve = true
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    await turnOn()
    await act(() => continueAction()!.click())
    mocks.startBackgroundEnrollment.mockRejectedValue(new mocks.BackgroundEnrollmentError('unreachable'))
    await act(() => toggle().click())
    await act(() => new Promise(resolve => setTimeout(resolve, 20)))
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
  })
})
