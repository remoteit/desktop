import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { open, openUrl, set } = vi.hoisted(() => ({ open: vi.fn(), openUrl: vi.fn(), set: vi.fn() }))

vi.mock('@capacitor/browser', () => ({ Browser: { open, close: vi.fn() } }))
vi.mock('@capacitor/app-launcher', () => ({ AppLauncher: { openUrl } }))
vi.mock('../store', () => ({ store: { getState: () => ({}), dispatch: { ui: { set } } } }))
vi.mock('../helpers/versionHelper', () => ({ fullVersion: () => 'test' }))

import browser, { windowOpen } from './browser'

/* Every "open this link" passes through windowOpen, and its console reaches Airbrake with the next error: it names
   where a link goes, never what the link carries. */
const EMAIL = 'person@example.com'
const AUTHORIZE = `https://login.remote.it/authorize?login_hint=${encodeURIComponent(EMAIL)}&state=st4te#frag`
const LAUNCH = 'ssh://admin:hunter2@10.0.0.5:22'
const SECRETS = [EMAIL, encodeURIComponent(EMAIL), 'st4te', 'frag', 'admin', 'hunter2', '10.0.0.5']

describe('windowOpen logging', () => {
  const shell = { isMobile: browser.isMobile }
  let log: ReturnType<typeof vi.spyOn>
  let error: ReturnType<typeof vi.spyOn>
  const logged = () =>
    JSON.stringify([...log.mock.calls, ...error.mock.calls], (_, v) => (v instanceof Error ? v.message : v))
  const leaks = (text: string) => SECRETS.filter(secret => text.includes(secret))

  beforeEach(() => {
    log = vi.spyOn(console, 'log').mockImplementation(() => {})
    error = vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    Object.assign(browser, shell)
    vi.restoreAllMocks()
    open.mockReset()
    openUrl.mockReset()
    set.mockReset()
  })

  it('logs a web link by its scheme, host and path, and still opens the whole link', async () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    await windowOpen(AUTHORIZE, '_blank')
    expect(log).toHaveBeenCalledWith('WINDOW OPEN', {
      url: 'https://login.remote.it/authorize',
      windowName: '_blank',
      external: undefined,
    })
    expect(opened).toHaveBeenCalledWith(AUTHORIZE, '_blank')
    expect(leaks(logged())).toEqual([])
  })

  it('logs a launch URL of another scheme by its scheme alone', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    await windowOpen(LAUNCH, '_blank', true)
    expect(log).toHaveBeenCalledWith('WINDOW OPEN', { url: 'ssh:', windowName: '_blank', external: true })
  })

  it('names only the host, never the exception, when the browser refuses to open it', async () => {
    vi.spyOn(window, 'open').mockImplementation(() => {
      // A browser's error for a bad URL can quote the URL whole.
      throw new Error(`Failed to execute 'open' on 'Window': ${AUTHORIZE}`)
    })
    await windowOpen(AUTHORIZE, '_blank')
    expect(set).toHaveBeenCalledWith({ errorMessage: "Couldn't open login.remote.it. Try again." })
    expect(error).toHaveBeenCalledWith('window.open error:', {
      error: 'Error',
      url: 'https://login.remote.it/authorize',
      windowName: '_blank',
    })
    expect(leaks(logged() + JSON.stringify(set.mock.calls))).toEqual([])
  })

  it('on a phone, logs and reports a link nothing opens without what it carries', async () => {
    browser.isMobile = true
    openUrl.mockRejectedValue(new Error(`no handler for ${LAUNCH}`))
    await windowOpen(LAUNCH, '_blank', true)
    expect(openUrl).toHaveBeenCalledWith({ url: LAUNCH })
    expect(error).toHaveBeenCalledWith('URL error:', {
      error: 'Error',
      url: 'ssh:',
      windowName: '_blank',
      external: true,
    })
    expect(set).toHaveBeenCalledWith({
      errorMessage: 'No app on your device opens ssh links. Install one, then try again.',
    })
    expect(leaks(logged() + JSON.stringify(set.mock.calls))).toEqual([])
  })

  it('logs nothing about a missing link', async () => {
    await windowOpen(undefined)
    expect(log).toHaveBeenCalledWith('WINDOW OPEN', { url: '', windowName: undefined, external: undefined })
  })
})
