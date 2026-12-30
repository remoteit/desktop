import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../store', () => ({ store: { getState: () => ({}) } }))

const { openUrl } = vi.hoisted(() => ({ openUrl: vi.fn() }))
vi.mock('@capacitor/app-launcher', () => ({ AppLauncher: { openUrl } }))

import browser, { getLocalStorage, setLocalStorage, openExternalLink } from './browser'

describe('browser — local storage per signed-in user', () => {
  const alice = { auth: { user: { id: 'alice' } } } as any
  const bob = { auth: { user: { id: 'bob' } } } as any

  beforeEach(() => window.localStorage.clear())

  it('keeps false and 0, so a setting turned off stays off', () => {
    setLocalStorage(alice, 'flag', false)
    setLocalStorage(alice, 'count', 0)
    expect(getLocalStorage(alice, 'flag')).toBe(false)
    expect(getLocalStorage(alice, 'count')).toBe(0)
  })

  it('removes the value for null or undefined', () => {
    setLocalStorage(alice, 'flag', true)
    setLocalStorage(alice, 'flag', undefined)
    expect(getLocalStorage(alice, 'flag')).toBeNull()
    setLocalStorage(alice, 'flag', true)
    setLocalStorage(alice, 'flag', null)
    expect(getLocalStorage(alice, 'flag')).toBeNull()
  })

  it('keeps each user’s values apart', () => {
    setLocalStorage(alice, 'flag', false)
    expect(getLocalStorage(bob, 'flag')).toBeNull()
  })
})

/* The consent link opens from the person's click: a new tab, cut off from this page, on the web and the desktop
   shells (whose window.open goes to the system browser); the system browser on a phone. Never logged. */
describe('openExternalLink', () => {
  const url = 'https://login.remote.it/authorize?login_hint=x'

  afterEach(() => {
    browser.isNative = browser.isMobile = browser.isElectron = false
    vi.restoreAllMocks()
    openUrl.mockReset()
  })

  it('opens a new tab without an opener, at once, and logs nothing', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const log = vi.spyOn(console, 'log')
    const opened = openExternalLink(url)
    expect(open).toHaveBeenCalledExactlyOnceWith(url, '_blank', 'noopener')
    await expect(opened).resolves.toBe(true)
    expect(log).not.toHaveBeenCalled()
  })

  it('in Electron leaves it to window.open, which the main process sends to the system browser', async () => {
    browser.isNative = browser.isElectron = true
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    await expect(openExternalLink(url)).resolves.toBe(true)
    expect(open).toHaveBeenCalledExactlyOnceWith(url, '_blank', 'noopener')
  })

  it('in a phone app hands it to the system browser, and reports a failure', async () => {
    browser.isNative = browser.isMobile = true
    const open = vi.spyOn(window, 'open')
    openUrl.mockResolvedValueOnce({ completed: true }).mockRejectedValueOnce(new Error('no handler'))
    await expect(openExternalLink(url)).resolves.toBe(true)
    await expect(openExternalLink(url)).resolves.toBe(false)
    expect(openUrl).toHaveBeenCalledWith({ url })
    expect(open).not.toHaveBeenCalled()
  })
})
