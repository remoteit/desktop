import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { agentOwnedMessage } from '@common/agentOwner'

const auth = { signIn: vi.fn(), set: vi.fn(), switchStage: vi.fn(), signInAgain: vi.fn(), switchAccount: vi.fn() }
let authState: any
const { browser, oidcReopen, autoStart, tab } = vi.hoisted(() => ({
  browser: { isElectron: true, isNative: true },
  oidcReopen: vi.fn(),
  autoStart: { spent: false },
  tab: { gone: undefined as string | undefined },
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_: string, fallback: any, values?: Record<string, string>) =>
      typeof fallback === 'string'
        ? fallback.replace(/{{(\w+)}}/g, (__, name) => values?.[name] ?? '')
        : String(fallback.count === 1 ? fallback.defaultValue_one : fallback.defaultValue_other).replace(
            '{{count}}',
            fallback.count
          ),
  }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}))
vi.mock('react-redux', () => ({
  useSelector: (select: (state: any) => any) => select({ auth: authState, ui: {} }),
  useDispatch: () => ({ auth, ui: { set: vi.fn() } }),
}))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./CopyCodeBlock', () => ({ CopyCodeBlock: ({ value }: { value: string }) => <code>{value}</code> }))
vi.mock('../services/browser', () => ({ default: browser }))
vi.mock('../services/oidc', () => ({
  oidcAutoStartExhausted: () => autoStart.spent,
  oidcIsSupportTab: () => false,
  oidcLeaveRefused: () => false,
  oidcReopen,
  oidcShell: () => false,
  oidcSubscribe: () => () => {},
  oidcTabAccountGone: () => tab.gone,
}))

import { SignInApp } from './SignInApp'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const screens: Record<string, any> = {
  ready: {},
  waiting: { signingIn: true },
  failed: { signInFailed: true },
  clock: { signInFailed: true, signInErrorCode: 'clock', signInClockOffset: -3600 },
  agentOwned: {
    signInFailed: true,
    signInErrorCode: 'agentOwned',
    signInError: agentOwnedMessage({ username: 'jamie@remote.it', command: 'sudo remoteit signout' }),
  },
}

describe('SignInApp', () => {
  let root: Root
  let container: HTMLDivElement

  const render = (state: any) => {
    authState = { initialized: true, ...state }
    act(() => root.render(<SignInApp />))
  }
  const buttons = () => [...container.querySelectorAll('button')]
  const button = (label: string) => buttons().find(b => b.textContent === label)

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    vi.clearAllMocks()
    Object.assign(browser, { isElectron: true, isNative: true })
    autoStart.spent = false
    tab.gone = undefined
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it.each(Object.keys(screens))('shows one primary button on the %s screen', name => {
    render(screens[name])
    expect(container.querySelectorAll('.MuiButton-contained')).toHaveLength(1)
  })

  it('while waiting, puts Cancel before the primary button that reopens the outstanding sign-in', () => {
    render(screens.waiting)
    const reopen = container.querySelector<HTMLButtonElement>('.MuiButton-contained')!
    const cancel = button('Cancel')!
    expect(reopen.textContent).toBe('Open again')
    expect(buttons().indexOf(cancel)).toBeLessThan(buttons().indexOf(reopen))

    act(() => reopen.click())
    expect(oidcReopen).toHaveBeenCalledTimes(1)
    expect(auth.signIn).not.toHaveBeenCalled()
    act(() => cancel.click())
    expect(auth.set).toHaveBeenCalledWith({ signingIn: false })
  })

  it('says how far off the clock is and how to fix it when the sign-in service refused its time', () => {
    render(screens.clock)
    expect(container.textContent).toContain("This computer's clock is about 60 minutes off")
    expect(container.textContent).toContain('Set the time to update automatically')
  })

  it('still names the clock when it could not measure how far off it is', () => {
    render({ signInFailed: true, signInErrorCode: 'clock' })
    expect(container.textContent).toContain("This computer's date or time is wrong")
  })

  it('gives the agent owner and a copyable command when another account holds the agent', () => {
    render(screens.agentOwned)
    expect(container.textContent).toContain('is still signed in on this computer')
    expect(container.textContent).toContain('sudo remoteit signout')
    expect(container.textContent).not.toContain('Get help')
  })

  it('keeps the waiting actions reachable in the native mobile app', () => {
    Object.assign(browser, { isElectron: false, isNative: true })
    render(screens.waiting)
    expect(container.querySelector('.MuiButton-contained')?.textContent).toBe('Open again')
    expect(button('Cancel')).toBeDefined()
  })

  it.each([
    ['desktop', { isElectron: true, isNative: true }],
    ['the mobile app', { isElectron: false, isNative: true }],
    ['web', { isElectron: false, isNative: false }],
  ])('on %s, the ready screen offers email, Google, Apple and sign-up, each said once', (_, platform) => {
    Object.assign(browser, platform)
    autoStart.spent = true
    render(screens.ready)
    expect(container.textContent).toBe("Sign inContinue with emailorGoogleAppleDon't have an account? Sign up")
    expect(container.querySelector('.MuiButton-contained')?.textContent).toBe('Continue with email')
  })

  it.each([
    ['desktop', { isElectron: true, isNative: true }],
    ['the mobile app', { isElectron: false, isNative: true }],
  ])('on %s, waits for a choice instead of opening the browser by itself', (_, platform) => {
    Object.assign(browser, platform)
    render(screens.ready)
    expect(auth.signIn).not.toHaveBeenCalled()
    expect(container.querySelector('.MuiButton-contained')?.textContent).toBe('Continue with email')
  })

  it('on the web, goes straight to the sign-in page', () => {
    Object.assign(browser, { isElectron: false, isNative: false })
    render(screens.ready)
    expect(auth.signIn).toHaveBeenCalledWith({ auto: 'boot' })
    expect(container.textContent).toBe('Taking you to sign in…')
  })

  it('on the web, a tab whose account was signed out elsewhere stays and asks which account to go on with', () => {
    Object.assign(browser, { isElectron: false, isNative: false })
    tab.gone = 'x@x.test'
    render(screens.ready)
    expect(auth.signIn).not.toHaveBeenCalled()
    expect(container.textContent).toContain('x@x.test is signed out in this browser')
    expect(container.querySelectorAll('.MuiButton-contained')).toHaveLength(1)
    act(() => button('Sign in again')!.click())
    expect(auth.signInAgain).toHaveBeenCalledWith('x@x.test')
    act(() => button('Use another account')!.click())
    expect(auth.switchAccount).toHaveBeenCalledTimes(1)
  })

  it('a "Sign in again" that came back as another account says so, and still offers this account', () => {
    Object.assign(browser, { isElectron: false, isNative: false })
    tab.gone = 'x@x.test'
    render({ signInFailed: true, signInErrorCode: 'otherAccount', signInError: 'Signed in as another account' })
    expect(container.textContent).toContain('That was a different account. Sign in again with this one.')
    expect(button('Sign in again')).toBeTruthy()
    expect(container.querySelectorAll('.MuiButton-contained')).toHaveLength(1)
  })

  it('starts each sign-in path from its own button', () => {
    render(screens.ready)
    act(() => button('Continue with email')!.click())
    expect(auth.signIn).toHaveBeenLastCalledWith()
    act(() => button('Google')!.click())
    expect(auth.signIn).toHaveBeenLastCalledWith({ idpHint: 'google' })
    act(() => button('Apple')!.click())
    expect(auth.signIn).toHaveBeenLastCalledWith({ idpHint: 'apple' })
    act(() => button('Sign up')!.click())
    expect(auth.signIn).toHaveBeenLastCalledWith({ signUp: true })
  })
})
