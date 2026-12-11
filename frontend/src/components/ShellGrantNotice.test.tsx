import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockBridge, MockBridgeOptions } from '../services/thisDeviceMock'

// "Update this app's sign-in" (thisDevice 1.15.0), against the real sign-in seam and a mock shell: shown only in an app
// whose shell says its sign-in is stale and can renew it; the button is the shell's round, and the notice goes once the
// grant is replaced.

const { core, mobile } = vi.hoisted(() => ({ core: vi.fn(), mobile: { value: false } }))
vi.mock('../services/browser', () => ({
  default: { isNative: false, isElectron: false },
  leaveTo: vi.fn(),
  windowOpen: vi.fn(),
}))
vi.mock('../services/chatPopout', () => ({ isChatPopout: false }))
vi.mock('../services/CloudSync', () => ({ default: { core } }))
vi.mock('../i18n', () => ({ default: { language: 'en', resolvedLanguage: 'en' } }))
vi.mock('../constants', () => ({
  OAUTH_ISSUER: 'https://login.solo.remote.it',
  OAUTH_CLIENT_ID: 'remoteit_portal',
  OAUTH_GRAPHQL_RESOURCE: 'https://cloud.solo.remote.it/api',
  OAUTH_MCP_RESOURCE: 'https://cloud.solo.remote.it/mcp',
  OAUTH_MCP_DETAIL: 'remoteit_mcp',
  OAUTH_AGENT_ACTOR: 'svc_ai_agent',
  OAUTH_ACCOUNT_RESOURCE: 'https://login.solo.remote.it/account/api',
  PROTOCOL: 'remoteit://',
  EMBEDDED: true,
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_key: string, text: string) => text }) }))
vi.mock('../hooks/useMobile', () => ({ useMobile: () => mobile.value }))
vi.mock('./Notice', () => ({
  Notice: ({ children, button, loading }: any) => (
    <div data-notice data-loading={loading ? '' : undefined}>
      {children}
      <span data-beside>{button}</span>
    </div>
  ),
}))

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const STALE = [{ sub: 'sub-person', email: 'person@example.com', active: true, grantStale: true }]
const TITLE = 'Update this app’s sign-in'

let unmount: (() => void) | undefined
let host: HTMLDivElement

// Each case boots the sign-in again (a module-level decision, made once a page), and the notice over it.
async function show(options: MockBridgeOptions | null, props: { title?: string } = {}) {
  vi.resetModules()
  const bridge = options === null ? undefined : createMockBridge(options)
  const td = await import('../services/thisDevice')
  if (bridge) td.registerBridgeTransport(async () => bridge.transport)
  const oidc = await import('../services/oidc')
  const reload = vi.fn()
  oidc.oidcShellHooks.reload = reload
  await oidc.oidcUseShell()
  const { ShellGrantNotice } = await import('./ShellGrantNotice')
  const root = createRoot(host)
  await act(async () => root.render(<ShellGrantNotice {...props} />))
  unmount = () => act(() => root.unmount())
  const button = () => host.querySelector<HTMLButtonElement>('[data-renew-sign-in]')
  const press = () => act(async () => button()!.click())
  return { bridge, reload, button, press }
}

beforeEach(() => {
  core.mockReset().mockResolvedValue('account')
  mobile.value = false
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no network in this test')))
  host = document.createElement('div')
  document.body.appendChild(host)
})
afterEach(() => {
  unmount?.()
  unmount = undefined
  host.remove()
  vi.unstubAllGlobals()
})

describe('ShellGrantNotice', () => {
  it('shows nothing in a browser, in an older app, or where the app’s sign-in is current', async () => {
    await show(null)
    expect(host.textContent).toBe('')
    unmount!()
    // An app from before 1.15.0 says nothing of its sign-in.
    await show({ info: { bridgeVersion: '1.14.0' } })
    expect(host.textContent).toBe('')
    unmount!()
    // And could not renew it if it did.
    await show({ accounts: STALE, info: { bridgeVersion: '1.14.0' } })
    expect(host.textContent).toBe('')
    unmount!()
    await show({ renew: 'renewed' })
    expect(host.textContent).toBe('')
  })

  it('says the sign-in is older than the app, and renews it on the person’s press alone', async () => {
    const { bridge, button, press, reload } = await show({ accounts: STALE, renew: 'renewed' })
    expect(host.textContent).toContain(TITLE)
    expect(host.textContent).toContain('you stay signed in')
    expect(button()!.textContent).toBe('Update sign-in')
    expect(bridge!.calls.some(c => c.method === 'auth.renew')).toBe(false)
    await press()
    expect(bridge!.calls.filter(c => c.method === 'auth.renew')).toHaveLength(1)
    // Renewed: nothing left to ask, the account read again, and the page not reloaded.
    expect(host.textContent).toBe('')
    expect(core).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()
  })

  it('is busy while the browser is open: no second round', async () => {
    const { bridge, button } = await show({ accounts: STALE, renew: 'renewed' })
    const call = bridge!.transport.call
    let finish: () => void = () => {}
    bridge!.transport.call = (async (method: any, args: any) => {
      if (method === 'auth.renew') await new Promise<void>(resolve => (finish = resolve))
      return call(method, args)
    }) as typeof call
    await act(async () => button()!.click())
    expect(button()!.disabled).toBe(true)
    expect(host.querySelector('[data-notice]')!.hasAttribute('data-loading')).toBe(true)
    await act(async () => {
      finish()
      await new Promise(r => setTimeout(r))
    })
    expect(host.textContent).toBe('')
  })

  it('says nothing changed where the round left the sign-in as it was: not finished, or another account’s', async () => {
    const { button, press } = await show({ accounts: STALE, renew: 'unchanged' })
    await press()
    expect(host.textContent).toContain(
      'Nothing changed: the sign-in was not finished in the browser, or the browser answered as another account.'
    )
    expect(button()!.disabled).toBe(false)
    expect(core).not.toHaveBeenCalled()
  })

  it('says nothing of a cancel, and a short error of a failure', async () => {
    const cancelled = await show({ accounts: STALE, renew: 'cancelled' })
    await cancelled.press()
    expect(host.querySelector('[data-renew-problem]')).toBeNull()
    expect(host.textContent).toContain(TITLE)
    unmount!()
    const failed = await show({ accounts: STALE, renew: 'failed' })
    await failed.press()
    expect(host.querySelector('[data-renew-problem]')!.textContent).toBe('The sign-in could not be updated. Try again.')
    expect(failed.button()!.disabled).toBe(false)
  })

  it('says a sign-in is already open where the app is still waiting on an earlier one', async () => {
    const { press } = await show({ accounts: STALE, renew: 'busy' })
    await press()
    expect(host.querySelector('[data-renew-problem]')!.textContent).toBe(
      'A sign-in is already open in your browser. Finish it there, or try again in a few minutes.'
    )
  })

  it('goes when the shell says the sign-in is current again (renewed from the app itself)', async () => {
    const { bridge } = await show({ accounts: STALE, renew: 'renewed' })
    expect(host.textContent).toContain(TITLE)
    await act(async () => {
      bridge!.accounts = [{ sub: 'sub-person', email: 'person@example.com', active: true }]
      bridge!.emit('auth', { active: bridge!.accounts[0] })
      await new Promise(r => setTimeout(r))
    })
    expect(host.textContent).toBe('')
    expect(core).toHaveBeenCalledTimes(1) // the account read again, as after this page's own round
  })

  it('puts the button under the words at a phone’s width, and takes a page’s own title', async () => {
    mobile.value = true
    const { button } = await show({ accounts: STALE, renew: 'renewed' }, { title: 'Joined accounts need it' })
    expect(host.textContent).toContain('Joined accounts need it')
    expect(host.textContent).not.toContain(TITLE)
    expect(button()).not.toBeNull()
    expect(host.querySelector('[data-beside] button')).toBeNull()
  })
})
