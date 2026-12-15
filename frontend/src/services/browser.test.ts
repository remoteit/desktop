import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { open, openUrl, set, isPluginAvailable } = vi.hoisted(() => ({
  open: vi.fn(),
  openUrl: vi.fn(),
  set: vi.fn(),
  isPluginAvailable: vi.fn(),
}))

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios', isPluginAvailable },
}))
vi.mock('@capacitor/browser', () => ({ Browser: { open, close: vi.fn() } }))
vi.mock('@capacitor/app-launcher', () => ({ AppLauncher: { openUrl } }))
vi.mock('../store', () => ({ store: { getState: () => ({}), dispatch: { ui: { set } } } }))
vi.mock('../helpers/versionHelper', () => ({ fullVersion: () => 'test' }))

import browser, { getLocalStorage, openServiceURL, pendingWindow, setLocalStorage, windowOpen } from './browser'

const URL = 'https://homeassistant-evan.on.solo.remote.it'

describe('windowOpen on a phone', () => {
  beforeEach(() => {
    open.mockReset()
    openUrl.mockReset()
    set.mockReset()
    isPluginAvailable.mockReset().mockReturnValue(false)
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('opens a web service in the in-app browser in the legacy mobile app', async () => {
    open.mockResolvedValue(undefined)
    await openServiceURL(URL)
    expect(open).toHaveBeenCalledWith({ url: URL, windowName: '_blank' })
    expect(openUrl).not.toHaveBeenCalled()
    expect(set).not.toHaveBeenCalled()
  })

  it.each([URL, 'http://127.0.0.1:33000'])(
    'opens the service %s directly in the system browser on Solo iOS',
    async url => {
      isPluginAvailable.mockImplementation(name => name === 'ThisDevice')
      openUrl.mockResolvedValue({ completed: true })
      await openServiceURL(url)
      expect(openUrl).toHaveBeenCalledExactlyOnceWith({ url })
      expect(open).not.toHaveBeenCalled()
      expect(set).not.toHaveBeenCalled()
    }
  )

  it('reports a refused external service launch', async () => {
    isPluginAvailable.mockImplementation(name => name === 'ThisDevice')
    openUrl.mockResolvedValue({ completed: false })
    await openServiceURL(URL)
    expect(set).toHaveBeenCalledWith({ errorMessage: `We couldn't open ${URL}` })
  })

  it('presents the in-app browser from the active scene on the first launch in the iOS shell', async () => {
    isPluginAvailable.mockImplementation(name => name === 'ThisDevice')
    open.mockResolvedValue(undefined)
    await windowOpen(URL, '_blank')
    expect(open).toHaveBeenCalledExactlyOnceWith({ url: URL, windowName: '_blank', presentationStyle: 'popover' })
    expect(openUrl).not.toHaveBeenCalled()
  })

  it('hands a web link the in-app browser refuses to the system browser', async () => {
    open.mockRejectedValue(new Error('Unable to display URL'))
    openUrl.mockResolvedValue({ completed: true })
    await windowOpen(URL, '_blank')
    expect(openUrl).toHaveBeenCalledWith({ url: URL })
    expect(set).not.toHaveBeenCalled()
  })

  it('names the whole URL and the reason when nothing opens it', async () => {
    open.mockRejectedValue(new Error('Unable to display URL'))
    openUrl.mockResolvedValue({ completed: false })
    await windowOpen(URL, '_blank')
    expect(set).toHaveBeenCalledWith({ errorMessage: `We couldn't open ${URL} (Unable to display URL)` })
  })

  it('does not retry an app link the system could not open', async () => {
    openUrl.mockRejectedValue(new Error('Invalid URL'))
    await windowOpen('vnc://user@host:5900', '_blank', true)
    expect(openUrl).toHaveBeenCalledOnce()
    expect(set).toHaveBeenCalledWith({ errorMessage: "We couldn't open vnc://user@host:5900 (Invalid URL)" })
  })
})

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
  const shell = { isNative: browser.isNative, isMobile: browser.isMobile, isElectron: browser.isElectron }
  const as = (kind: 'web' | 'electron' | 'phone') =>
    Object.assign(browser, { isNative: kind !== 'web', isMobile: kind === 'phone', isElectron: kind === 'electron' })

  afterEach(() => {
    Object.assign(browser, shell)
    vi.restoreAllMocks()
    openUrl.mockReset()
  })

  it('on the web opens a blank tab at once, cut off from this page, and sends it to the URL later', async () => {
    as('web')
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
    as('web')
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
    as('electron')
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const pending = pendingWindow()
    expect(open).not.toHaveBeenCalled()
    await expect(pending.open(url)).resolves.toBe(true)
    expect(open).toHaveBeenCalledWith(url, '_blank')
  })

  it('in a phone app hands the URL to the system browser, and reports a failure', async () => {
    as('phone')
    const open = vi.spyOn(window, 'open')
    openUrl.mockResolvedValueOnce({ completed: true }).mockRejectedValueOnce(new Error('no handler'))
    await expect(pendingWindow().open(url)).resolves.toBe(true)
    await expect(pendingWindow().open(url)).resolves.toBe(false)
    expect(openUrl).toHaveBeenCalledWith({ url })
    expect(open).not.toHaveBeenCalled()
  })
})
