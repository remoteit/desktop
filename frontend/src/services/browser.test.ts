import { describe, it, expect, vi, beforeEach } from 'vitest'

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

import { getLocalStorage, openServiceURL, setLocalStorage, windowOpen } from './browser'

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

  it.each([URL, 'http://127.0.0.1:33000'])('opens the service %s directly in the system browser on Solo iOS', async url => {
    isPluginAvailable.mockImplementation(name => name === 'ThisDevice')
    openUrl.mockResolvedValue({ completed: true })
    await openServiceURL(url)
    expect(openUrl).toHaveBeenCalledExactlyOnceWith({ url })
    expect(open).not.toHaveBeenCalled()
    expect(set).not.toHaveBeenCalled()
  })

  it('reports a refused external service launch', async () => {
    isPluginAvailable.mockImplementation(name => name === 'ThisDevice')
    openUrl.mockResolvedValue({ completed: false })
    await openServiceURL(URL)
    expect(set).toHaveBeenCalledWith({ errorMessage: "Couldn't open homeassistant-evan.on.solo.remote.it. Try again." })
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

  it('names the host, never the whole URL or the exception, when nothing opens it', async () => {
    open.mockRejectedValue(new Error('Unable to display URL'))
    openUrl.mockResolvedValue({ completed: false })
    await windowOpen(URL, '_blank')
    expect(set).toHaveBeenCalledWith({ errorMessage: "Couldn't open homeassistant-evan.on.solo.remote.it. Try again." })
  })

  it('does not retry an app link the system could not open', async () => {
    openUrl.mockRejectedValue(new Error('Invalid URL'))
    await windowOpen('vnc://user@host:5900', '_blank', true)
    expect(openUrl).toHaveBeenCalledOnce()
    expect(set).toHaveBeenCalledWith({
      errorMessage: 'No app on your device opens vnc links. Install one, then try again.',
    })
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
