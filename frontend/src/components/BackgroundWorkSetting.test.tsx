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
    claims: { value: { sub: 'sub-a', email: 'alice@x.test' } as { sub: string; email?: string } | undefined },
    tab: { sub: 'sub-a' as string | undefined },
    state: { auth: { user: { id: 'alice', email: 'Alice@x.test' } as { id: string; email: string } | undefined } },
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
vi.mock('../services/oidc', () => ({
  oidcSessionKey: () => mocks.session.key,
  oidcClaims: () => mocks.claims.value,
  oidcTabSubject: () => mocks.tab.sub,
}))
vi.mock('../selectors/state', () => ({ getUserId: (state: typeof mocks.state) => state.auth.user?.id || '' }))
vi.mock('react-redux', () => ({ useSelector: (select: (state: unknown) => unknown) => select(mocks.state) }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_: string, fallback: string) => fallback }) }))
vi.mock('../helpers/sleep', () => ({ default: mocks.sleep }))
vi.mock('./ListItemSetting', () => ({
  ListItemSetting: (props: { label?: string; toggle?: boolean; disabled?: boolean; onClick?: () => void }) => (
    <button data-role="toggle" disabled={props.disabled} aria-pressed={props.toggle} onClick={props.onClick}>
      {props.label}
    </button>
  ),
}))

import {
  BackgroundWorkSetting,
  ENROLLMENT_START_TIMEOUT_MS,
  CONSENT_LINK_TTL_MS,
  STATUS_TIMEOUT_MS,
} from './BackgroundWorkSetting'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const URL = 'https://login.remote.it/authorize?state=s'
const STARTED = { url: URL, subject: 'sub-a' }

describe('BackgroundWorkSetting', () => {
  let root: Root
  let container: HTMLDivElement
  const flush = () => act(async () => {})
  const render = () => act(() => root.render(<BackgroundWorkSetting />))
  const toggle = () => container.querySelector<HTMLButtonElement>('[data-role="toggle"]')!
  const continueAction = () =>
    [...container.querySelectorAll('button')].find(button => button.textContent === 'Continue to sign in') ?? null
  const alert = () => container.querySelector('[role="alert"]')?.textContent
  const turnOn = async () => {
    await act(() => toggle().click())
    await flush()
  }

  beforeEach(async () => {
    mocks.state.auth.user = { id: 'alice', email: 'Alice@x.test' }
    mocks.session.key = 'alice s1'
    mocks.claims.value = { sub: 'sub-a', email: 'alice@x.test' }
    mocks.tab.sub = 'sub-a'
    mocks.startBackgroundEnrollment.mockReset().mockResolvedValue(STARTED)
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
    let answer: (started: typeof STARTED) => void = () => {}
    mocks.startBackgroundEnrollment.mockReturnValue(new Promise(resolve => (answer = resolve)))
    await act(() => toggle().click())
    expect(toggle().disabled).toBe(true)
    await act(async () => answer(STARTED))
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
    let answer: (started: typeof STARTED) => void = () => {}
    // Stands in for a start stalled before its fetch: it never looks at the signal
    mocks.startBackgroundEnrollment.mockReturnValue(new Promise(resolve => (answer = resolve)))
    await act(() => toggle().click())
    await act(async () => vi.advanceTimersByTime(ENROLLMENT_START_TIMEOUT_MS - 1))
    expect(toggle().disabled).toBe(true)
    await act(async () => vi.advanceTimersByTime(1))
    expect(mocks.startBackgroundEnrollment.mock.calls[0][0].aborted).toBe(true)
    expect(toggle().disabled).toBe(false)
    expect(alert()).toBe("Couldn't reach the agent service. Try again.")
    await act(async () => answer(STARTED))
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
    let answer: (started: typeof STARTED) => void = () => {}
    mocks.startBackgroundEnrollment.mockReturnValue(new Promise(resolve => (answer = resolve)))
    await act(() => toggle().click())
    mocks.session.key = 'bob s2'
    await act(async () => answer(STARTED))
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
    mocks.state.auth.user = { id: 'bob', email: 'bob@x.test' }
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

  it('a retry’s Continue while the last status read is out keeps the watch going', async () => {
    let reads = 0
    let retry = async () => {}
    mocks.backgroundStatus.mockImplementation(async () => {
      reads++
      if (reads === 31) {
        // The watch's last read, after its 30 polls: the person retries and clicks Continue meanwhile.
        await retry()
        return false
      }
      return reads > 31
    })
    await turnOn()
    retry = async () => {
      toggle().click()
      await new Promise(resolve => setTimeout(resolve, 0))
      continueAction()!.click()
      await new Promise(resolve => setTimeout(resolve, 0))
    }
    await act(() => continueAction()!.click())
    await act(() => new Promise(resolve => setTimeout(resolve, 50)))
    expect(reads).toBeGreaterThan(31)
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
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

  describe('the account this tab shows, the session and the token must be one person', () => {
    it('starts nothing when another tab switched the shared session to someone else', async () => {
      mocks.claims.value = { sub: 'sub-b', email: 'bob@x.test' }
      await act(() => toggle().click())
      await flush()
      expect(mocks.startBackgroundEnrollment).not.toHaveBeenCalled()
      expect(continueAction()).toBeNull()
      expect(alert()).toBeUndefined()
    })

    it('starts nothing when the session is another subject with the same email', async () => {
      mocks.claims.value = { sub: 'sub-b', email: 'alice@x.test' }
      await act(() => toggle().click())
      await flush()
      expect(mocks.startBackgroundEnrollment).not.toHaveBeenCalled()
      expect(continueAction()).toBeNull()
    })

    it('starts for the tab’s subject even when the API’s email for it differs from the provider’s', async () => {
      mocks.state.auth.user = { id: 'alice', email: 'alice.new@x.test' }
      await render()
      await turnOn()
      expect(mocks.startBackgroundEnrollment).toHaveBeenCalledTimes(1)
      expect(continueAction()).not.toBeNull()
    })

    it('starts nothing in a tab that has not recorded whose token loaded it', async () => {
      mocks.tab.sub = undefined
      await act(() => toggle().click())
      await flush()
      expect(mocks.startBackgroundEnrollment).not.toHaveBeenCalled()
    })

    it('opens nothing when the tab’s recorded subject changed between Continue and the click', async () => {
      await turnOn()
      mocks.tab.sub = 'sub-b'
      mocks.claims.value = { sub: 'sub-b', email: 'bob@x.test' }
      await act(() => continueAction()!.click())
      await flush()
      expect(mocks.openExternalLink).not.toHaveBeenCalled()
    })

    it('offers no Continue when the request carried another subject’s token', async () => {
      mocks.startBackgroundEnrollment.mockResolvedValue({ url: URL, subject: 'sub-b' })
      await turnOn()
      expect(continueAction()).toBeNull()
      expect(toggle().disabled).toBe(false)
    })

    it('offers no Continue when the token’s subject is unknown', async () => {
      mocks.startBackgroundEnrollment.mockResolvedValue({ url: URL, subject: undefined })
      await turnOn()
      expect(continueAction()).toBeNull()
    })

    it('opens nothing when the store switched to another person between Continue and the click', async () => {
      await turnOn()
      // Same session key shape is irrelevant: the person behind it is someone else now
      mocks.claims.value = { sub: 'sub-b', email: 'bob@x.test' }
      await act(() => continueAction()!.click())
      await flush()
      expect(mocks.openExternalLink).not.toHaveBeenCalled()
      expect(continueAction()).toBeNull()
    })
  })

  it('once status confirms it, a retry’s Continue and error are gone and a late retry changes nothing', async () => {
    let approve = false
    mocks.backgroundStatus.mockImplementation(async () => approve)
    let finishRetry: (started: typeof STARTED) => void = () => {}
    let polled = 0
    mocks.sleep.mockImplementation(async () => {
      polled++
      if (polled === 2) approve = true
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    await turnOn()
    await act(() => continueAction()!.click())
    // A retry while the first consent page is open: still running when the first one is approved
    mocks.startBackgroundEnrollment.mockReturnValue(new Promise(resolve => (finishRetry = resolve)))
    await act(() => toggle().click())
    await act(() => new Promise(resolve => setTimeout(resolve, 20)))
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
    expect(toggle().disabled).toBe(false)
    await act(async () => finishRetry(STARTED))
    expect(continueAction()).toBeNull()
    expect(alert()).toBeUndefined()
  })

  it('a status read that hangs does not hold the watcher: it reads as not yet, and the poll goes on', async () => {
    vi.useFakeTimers()
    let reads = 0
    mocks.backgroundStatus.mockImplementation(
      (signal?: AbortSignal) =>
        new Promise<boolean>(resolve => {
          reads++
          // The first poll's read never answers; the next says on
          if (reads === 2) return
          if (reads > 2) resolve(true)
          else resolve(false)
          void signal
        })
    )
    await turnOn()
    await act(() => continueAction()!.click())
    await act(async () => vi.advanceTimersByTime(STATUS_TIMEOUT_MS))
    await act(async () => vi.advanceTimersByTime(STATUS_TIMEOUT_MS))
    expect(reads).toBeGreaterThan(2)
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
  })

  it('a phone browser that opens after the page has gone starts no poll and reports nothing', async () => {
    let launched: (opened: boolean) => void = () => {}
    mocks.openExternalLink.mockReturnValue(new Promise(resolve => (launched = resolve)))
    await turnOn()
    await act(() => continueAction()!.click())
    const readsBefore = mocks.backgroundStatus.mock.calls.length
    act(() => root.unmount())
    await act(async () => launched(false))
    await act(async () => launched(true))
    expect(mocks.backgroundStatus.mock.calls.length).toBe(readsBefore)
    expect(mocks.sleep).not.toHaveBeenCalled()
    root = createRoot(container) // for afterEach
  })

  it('a phone browser that opens after an account switch starts no poll for the next account', async () => {
    let launched: (opened: boolean) => void = () => {}
    mocks.openExternalLink.mockReturnValue(new Promise(resolve => (launched = resolve)))
    await turnOn()
    await act(() => continueAction()!.click())
    mocks.state.auth.user = { id: 'bob', email: 'bob@x.test' }
    await render()
    await act(async () => launched(false))
    expect(alert()).toBeUndefined()
    expect(mocks.sleep).not.toHaveBeenCalled()
  })

  it('puts Continue in the flow under its hint, not over the row where it could cover the hint', async () => {
    await turnOn()
    const button = continueAction()!
    expect(button.closest('.MuiListItemSecondaryAction-root')).toBeNull()
    const hint = [...container.querySelectorAll('span, p')].find(node =>
      node.textContent?.startsWith('Sign in with this account')
    )!
    expect(hint).toBeTruthy()
    expect(hint.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(hint.parentElement).toBe(button.parentElement)
  })
})
