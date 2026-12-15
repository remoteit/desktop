import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../store', () => ({ store: { getState: () => ({}) } }))

const { openUrl } = vi.hoisted(() => ({ openUrl: vi.fn() }))
vi.mock('@capacitor/app-launcher', () => ({ AppLauncher: { openUrl } }))

import browser, { getLocalStorage, setLocalStorage, pendingWindow } from './browser'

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

/* A URL that arrives after an await: the web tab must open inside the click (blank), then be
   pointed at the URL; native shells open only once the URL is known. */
describe('pendingWindow', () => {
  const url = 'https://login.remote.it/authorize?login_hint=x'
  const fakeTab = () => ({ opener: window as unknown, closed: false, close: vi.fn(), location: { href: '' } })

  afterEach(() => {
    browser.isNative = browser.isMobile = browser.isElectron = false
    vi.restoreAllMocks()
    openUrl.mockReset()
  })

  it('on the web opens a blank tab at once, cut off from this page, and sends it to the URL later', async () => {
    const tab = fakeTab()
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    const pending = pendingWindow()
    expect(open).toHaveBeenCalledWith('', '_blank')
    expect(tab.opener).toBeNull()
    await expect(pending.open(url)).resolves.toBe(true)
    expect(tab.location.href).toBe(url)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('on the web reports a blocked or closed tab, and close() closes it', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    await expect(pendingWindow().open(url)).resolves.toBe(false)
    const tab = fakeTab()
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    const pending = pendingWindow()
    pending.close()
    expect(tab.close).toHaveBeenCalled()
    tab.closed = true
    await expect(pending.open(url)).resolves.toBe(false)
  })

  it('in Electron opens nothing until the URL is known (the main process takes it to the system browser)', async () => {
    browser.isNative = browser.isElectron = true
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const pending = pendingWindow()
    expect(open).not.toHaveBeenCalled()
    await expect(pending.open(url)).resolves.toBe(true)
    expect(open).toHaveBeenCalledWith(url, '_blank')
  })

  it('in a phone app hands the URL to the system browser, and reports a failure', async () => {
    browser.isNative = browser.isMobile = true
    const open = vi.spyOn(window, 'open')
    openUrl.mockResolvedValueOnce({ completed: true }).mockRejectedValueOnce(new Error('no handler'))
    await expect(pendingWindow().open(url)).resolves.toBe(true)
    await expect(pendingWindow().open(url)).resolves.toBe(false)
    expect(openUrl).toHaveBeenCalledWith({ url })
    expect(open).not.toHaveBeenCalled()
  })
})
