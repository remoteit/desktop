import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createMockBridge, MockBridgeOptions } from './thisDeviceMock'

// The token-source seam (services/oidc, "the SHELL's sign-in"): with thisDevice present and offering `auth`, the
// portal starts no flow, stores nothing, and asks the shell for every token, proof and account change; a plain
// browser (no transport) keeps its own sign-in.

const { leaveTo, windowOpen } = vi.hoisted(() => ({ leaveTo: vi.fn(), windowOpen: vi.fn() }))
vi.mock('./browser', () => ({ default: { isNative: false, isElectron: false }, leaveTo, windowOpen }))
vi.mock('./chatPopout', () => ({ isChatPopout: false }))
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

const API = 'https://cloud.solo.remote.it/api'

async function boot(options?: MockBridgeOptions | null) {
  vi.resetModules()
  const bridge = options === null ? undefined : createMockBridge(options)
  const td = await import('./thisDevice')
  if (bridge) td.registerBridgeTransport(async () => bridge.transport)
  const oidc = await import('./oidc')
  const reload = vi.fn()
  oidc.oidcShellHooks.reload = reload
  const used = await oidc.oidcUseShell()
  return { oidc, bridge, reload, used }
}

const fetchSpy = vi.fn()
beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  leaveTo.mockReset()
  fetchSpy.mockReset().mockRejectedValue(new Error('no network in this test'))
  vi.stubGlobal('fetch', fetchSpy)
})
afterEach(() => vi.unstubAllGlobals())

const headersFor = (oidc: typeof import('./oidc')) =>
  oidc.oidcAuthorized('POST', API + '/graphql', API, async headers => headers, () => undefined)

const stored = () => [...Object.keys(localStorage), ...Object.keys(sessionStorage)]

describe('with the shell signing in', () => {
  it('asks the shell for a new token, not the one it holds, after the API calls its token stale', async () => {
    const { oidc, bridge } = await boot()
    let calls = 0
    const send = async () => ({ status: ++calls === 1 ? 401 : 200 })
    const answer = (r: any) => ({ status: r.status, header: () => undefined, code: async () => 'STALE_SESSION' })
    expect(await oidc.oidcAuthorized('POST', API + '/graphql', API, send, answer)).toEqual({ status: 200 })
    const asked = bridge!.calls.filter(c => c.method === 'auth.accessToken').map(c => c.args)
    expect(asked).toEqual([{ resource: API }, { resource: API, fresh: true }])
  })

  it('opens a session upgrade in the shell’s sign-in surface, and says when the person is back', async () => {
    const { oidc, bridge } = await boot({ upgrades: true })
    const url = 'https://login.solo.remote.it/upgrade?sid=s1&need=acr%3Amfa&account=a%40x.test'
    expect(await oidc.oidcOpenUpgrade(url)).toBe('returned')
    expect(bridge!.calls.find(c => c.method === 'auth.upgrade')!.args).toEqual({ url })
  })

  it('opens it in the system browser from a shell without upgrades', async () => {
    const { oidc } = await boot()
    const browser = await import('./browser')
    const url = 'https://login.solo.remote.it/upgrade?sid=s1&need=acr%3Amfa'
    expect(await oidc.oidcOpenUpgrade(url)).toBe('opened')
    expect(browser.windowOpen).toHaveBeenCalledWith(url, '_blank', true)
  })

  it('opens no page but an upgrade', async () => {
    const { oidc, bridge } = await boot({ upgrades: true })
    for (const url of ['http://login.solo.remote.it/upgrade', 'https://login.solo.remote.it/account', 'javascript:x'])
      expect(await oidc.oidcOpenUpgrade(url)).toBe(false)
    expect(bridge!.calls.some(c => c.method === 'auth.upgrade')).toBe(false)
  })

  it('takes the shell’s person as signed in, with no flow and nothing stored', async () => {
    const { oidc, used } = await boot()
    expect(used).toBe(true)
    expect(oidc.oidcShell()).toBe(true)
    expect(oidc.oidcSignedIn()).toBe(true)
    expect(oidc.oidcClaims()).toMatchObject({ sub: 'sub-person', email: 'person@example.com' })
    expect(await oidc.oidcCompleteFromUrl()).toBeUndefined()
    expect(oidc.oidcGrantStale()).toBe(false)
    expect(oidc.oidcActor()).toBeNull()
    expect(stored()).toEqual([])
    expect(fetchSpy).not.toHaveBeenCalled() // no discovery, no token endpoint, no MCP metadata
  })

  it('asks the shell for an access token per resource, once while it is fresh', async () => {
    const { oidc, bridge } = await boot()
    expect(await oidc.oidcAccessToken(API)).toBe('token-for:sub-person:' + API)
    expect(await oidc.oidcAccessToken(API)).toBe('token-for:sub-person:' + API)
    const account = 'https://login.solo.remote.it/account/api'
    expect(await oidc.oidcAccessToken(account)).toBe('token-for:sub-person:' + account)
    const asked = bridge!.calls.filter(c => c.method === 'auth.accessToken').map(c => c.args.resource)
    expect(asked).toEqual([API, account])
    expect(await headersFor(oidc)).toEqual({ authorization: 'Bearer token-for:sub-person:' + API })
    expect(stored()).toEqual([])
  })

  it('presents a DPoP-bound token with the shell’s proof, and makes no key of its own', async () => {
    const { oidc, bridge } = await boot({ tokenType: 'DPoP' })
    const headers = await headersFor(oidc)
    expect(headers).toEqual({ authorization: 'DPoP token-for:sub-person:' + API, DPoP: 'proof:POST:' + API + '/graphql' })
    expect(bridge!.calls.find(c => c.method === 'auth.dpopProof')!.args).toEqual({
      method: 'POST',
      url: API + '/graphql',
      accessToken: 'token-for:sub-person:' + API,
    })
  })

  it('is signed out when the shell is: no token, and no flow of its own', async () => {
    const { oidc } = await boot({ accounts: [] })
    expect(oidc.oidcSignedIn()).toBe(false)
    expect(await oidc.oidcAccessToken(API)).toBe('')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('signs in through the shell, never leaving for the AS, and reloads as the new person', async () => {
    const { oidc, bridge, reload } = await boot({ accounts: [] })
    expect(await oidc.oidcStart({ prompt: 'select_account' })).toBe(true)
    expect(bridge!.calls.find(c => c.method === 'auth.signIn')!.args).toEqual({ addAccount: false })
    expect(leaveTo).not.toHaveBeenCalled()
    expect(reload).toHaveBeenCalled()
    expect(stored().filter(k => !k.startsWith('oidc.autoStarts'))).toEqual([])
  })

  it('leaves silent rounds to the shell', async () => {
    const { oidc, bridge } = await boot()
    expect(await oidc.oidcStart({ prompt: 'none', loginHint: 'person@example.com' })).toBe(false)
    expect(bridge!.calls.some(c => c.method === 'auth.signIn')).toBe(false)
  })

  it('signs out through the shell, and its own sign-out does not reload the page', async () => {
    const { oidc, bridge, reload } = await boot()
    expect(await oidc.oidcEndSession()).toBe(204)
    expect(bridge!.calls.find(c => c.method === 'auth.signOut')!.args).toEqual({ sub: 'sub-person' })
    oidc.oidcClearLocal()
    expect(oidc.oidcSignedIn()).toBe(false)
    await new Promise(r => setTimeout(r)) // the shell's auth event
    expect(reload).not.toHaveBeenCalled()
  })

  it('lists the shell’s accounts and switches through it', async () => {
    const { oidc, bridge, reload } = await boot({
      accounts: [
        { sub: 'sub-person', email: 'person@example.com', active: true },
        { sub: 'sub-other', email: 'other@example.com', active: false },
      ],
    })
    expect(oidc.oidcAccounts().map(a => [a.email, a.active, a.known])).toEqual([
      ['person@example.com', true, false],
      ['other@example.com', false, false],
    ])
    expect(oidc.oidcActivateAccount('sub-other')).toBe(false)
    expect(await oidc.oidcSelectKnownAccount('sub-other')).toBe(true)
    expect(bridge!.calls.find(c => c.method === 'auth.switch')!.args).toEqual({ sub: 'sub-other' })
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('reloads when the shell’s person changes under it (the menu signed someone else in)', async () => {
    const { bridge, reload } = await boot()
    bridge!.emit('auth', { active: { sub: 'sub-person', email: 'person@example.com', active: true } })
    await new Promise(r => setTimeout(r))
    expect(reload).not.toHaveBeenCalled()
    bridge!.emit('auth', { active: { sub: 'sub-else', email: 'else@example.com', active: true } })
    await new Promise(r => setTimeout(r))
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

// thisDevice 1.15.0: the shell's sign-in was written from an older build's declaration; the page says so and asks the
// shell for the authorize round that renews it, then goes on with the new grant's tokens.
describe('with a sign-in older than the app', () => {
  const STALE = [{ sub: 'sub-person', email: 'person@example.com', active: true, grantStale: true }]

  it('is stale as the shell says of the active account, only where the shell can renew it', async () => {
    expect((await boot({ accounts: STALE, renew: 'renewed' })).oidc.oidcShellGrantStale()).toBe(true)
    // No word from the shell (an older one, or a sign-in that is current): not stale.
    expect((await boot({ renew: 'renewed' })).oidc.oidcShellGrantStale()).toBe(false)
    // A shell from before auth.renew: nothing to offer, whatever it says.
    const old = await boot({ accounts: STALE, info: { bridgeVersion: '1.14.0' } })
    expect(old.oidc.oidcShellGrantStale()).toBe(false)
    // Another account's is not the one in use.
    const other = await boot({
      accounts: [
        { sub: 'sub-person', email: 'person@example.com', active: true },
        { sub: 'sub-other', email: 'other@example.com', active: false, grantStale: true },
      ],
      renew: 'renewed',
    })
    expect(other.oidc.oidcShellGrantStale()).toBe(false)
    // A plain browser heals its own grant.
    const web = await boot(null)
    expect(web.oidc.oidcShellGrantStale()).toBe(false)
    expect(await web.oidc.oidcRenewShellGrant()).toBe('failed')
  })

  it('renews through the shell: new tokens, no longer stale, and no reload — the person stays signed in', async () => {
    const { oidc, bridge, reload } = await boot({ accounts: STALE, renew: 'renewed' })
    const told = vi.fn()
    oidc.oidcShellSubscribe(told)
    expect(await oidc.oidcAccessToken(API)).toBe('token-for:sub-person:' + API)
    expect(await oidc.oidcRenewShellGrant()).toBe('renewed')
    expect(bridge!.calls.find(c => c.method === 'auth.renew')!.args).toEqual({})
    // Already on the new grant as the renewal answers, whenever the shell's auth event is handled.
    expect(oidc.oidcShellGrantStale()).toBe(false)
    expect(told).toHaveBeenCalled()
    expect(await oidc.oidcAccessToken(API)).toBe('token-for:sub-person:' + API + ':grant-1')
    await new Promise(r => setTimeout(r)) // the shell's auth event
    expect(reload).not.toHaveBeenCalled()
    expect(oidc.oidcClaims()).toMatchObject({ sub: 'sub-person' })
  })

  // The first token the shell makes is answered late: after whatever the case does meanwhile.
  const holdFirstToken = (bridge: NonNullable<Awaited<ReturnType<typeof boot>>['bridge']>) => {
    const call = bridge.transport.call
    const hold = { release: () => {} }
    let held = false
    bridge.transport.call = (async (method: any, args: any) => {
      const made = await call(method, args)
      if (method === 'auth.accessToken' && !held) {
        held = true
        await new Promise<void>(resolve => (hold.release = resolve))
      }
      return made
    }) as typeof call
    return hold
  }
  const failAccounts = (bridge: NonNullable<Awaited<ReturnType<typeof boot>>['bridge']>) => {
    const call = bridge.transport.call
    bridge.transport.call = (async (method: any, args: any) => {
      if (method === 'auth.accounts') throw new Error('not now')
      return call(method, args)
    }) as typeof call
  }

  it('never keeps or hands out a token the shell answered across the renewal: asked again on the new grant', async () => {
    const { oidc, bridge } = await boot({ accounts: STALE, renew: 'renewed', tokenType: 'DPoP' })
    const hold = holdFirstToken(bridge!)
    const asked = headersFor(oidc)
    await new Promise(r => setTimeout(r))
    expect(await oidc.oidcRenewShellGrant()).toBe('renewed')
    hold.release()
    // Whole: the new grant's token, bound, with its proof — never the old one, and never as Bearer.
    expect(await asked).toEqual({
      authorization: 'DPoP token-for:sub-person:' + API + ':grant-1',
      DPoP: 'proof:POST:' + API + '/graphql',
    })
    expect(await oidc.oidcAccessToken(API)).toBe('token-for:sub-person:' + API + ':grant-1')
  })

  it('gives a caller no token of another person’s: one asked as the shell switched is not asked again', async () => {
    const { oidc, bridge, reload } = await boot({
      accounts: [
        { sub: 'sub-person', email: 'person@example.com', active: true },
        { sub: 'sub-other', email: 'other@example.com', active: false },
      ],
    })
    const hold = holdFirstToken(bridge!)
    const asked = oidc.oidcAccessToken(API)
    await new Promise(r => setTimeout(r))
    bridge!.accounts = bridge!.accounts.map(a => ({ ...a, active: a.sub === 'sub-other' }))
    bridge!.emit('auth', { active: bridge!.accounts[1] })
    await new Promise(r => setTimeout(r))
    hold.release()
    expect(await asked).toBe('')
    expect(bridge!.calls.filter(c => c.method === 'auth.accessToken')).toHaveLength(1)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('drops its tokens before saying the sign-in is current, whichever read of the accounts found it so', async () => {
    const { oidc, bridge } = await boot({ accounts: STALE, renew: 'renewed' })
    expect(await oidc.oidcAccessToken(API)).toBe('token-for:sub-person:' + API)
    // Renewed from another window; the menu's refresh reads the accounts before the auth event lands here.
    await bridge!.transport.call('auth.renew', {})
    const heard: string[] = []
    oidc.oidcShellSubscribe(() => void oidc.oidcAccessToken(API).then(token => heard.push(token)))
    await oidc.oidcRefreshBrowserAccounts()
    expect(oidc.oidcShellGrantStale()).toBe(false)
    await new Promise(r => setTimeout(r))
    expect(heard[0]).toBe('token-for:sub-person:' + API + ':grant-1')
  })

  it('keeps the newer word: an accounts read asked before the renewal does not land over the one after it', async () => {
    const { oidc, bridge } = await boot({ accounts: STALE, renew: 'renewed' })
    const call = bridge!.transport.call
    let late: () => void = () => {}
    let held = false
    // The menu's refresh: answered by the shell while stale, delivered after the renewal.
    bridge!.transport.call = (async (method: any, args: any) => {
      const made = await call(method, args)
      if (method === 'auth.accounts' && !held) {
        held = true
        await new Promise<void>(resolve => (late = resolve))
      }
      return made
    }) as typeof call
    const refresh = oidc.oidcRefreshBrowserAccounts()
    await new Promise(r => setTimeout(r))
    const renewal = oidc.oidcRenewShellGrant()
    await new Promise(r => setTimeout(r))
    late()
    await refresh
    expect(await renewal).toBe('renewed')
    await new Promise(r => setTimeout(r))
    expect(oidc.oidcShellGrantStale()).toBe(false)
  })

  it('holds no token from before the shell said its sign-in changed, even while the accounts are being read', async () => {
    const { oidc, bridge } = await boot({ accounts: STALE, renew: 'renewed' })
    expect(await oidc.oidcAccessToken(API)).toBe('token-for:sub-person:' + API)
    const emit = bridge!.emit
    bridge!.emit = () => {}
    await bridge!.transport.call('auth.renew', {}) // another window's
    emit('auth', { active: bridge!.accounts[0] })
    expect(await oidc.oidcAccessToken(API)).toBe('token-for:sub-person:' + API + ':grant-1')
  })

  it('is current after a renewal whose read of the accounts failed: the shell’s answer is enough', async () => {
    const { oidc, bridge } = await boot({ accounts: STALE, renew: 'renewed' })
    expect(await oidc.oidcAccessToken(API)).toBe('token-for:sub-person:' + API)
    failAccounts(bridge!)
    expect(await oidc.oidcRenewShellGrant()).toBe('renewed')
    expect(oidc.oidcShellGrantStale()).toBe(false)
    expect(oidc.oidcClaims()).toMatchObject({ sub: 'sub-person', email: 'person@example.com' })
    expect(await oidc.oidcAccessToken(API)).toBe('token-for:sub-person:' + API + ':grant-1')
  })

  it('takes the auth event’s word for the active account where the accounts cannot be read', async () => {
    const { oidc, bridge, reload } = await boot({ accounts: STALE, renew: 'renewed' })
    await bridge!.transport.call('auth.accessToken', { resource: API })
    expect(await oidc.oidcAccessToken(API)).toBe('token-for:sub-person:' + API)
    failAccounts(bridge!)
    const emit = bridge!.emit
    bridge!.emit = () => {} // the renewal is another window's: its event reaches this one below
    await bridge!.transport.call('auth.renew', {})
    emit('auth', { active: { sub: 'sub-person', email: 'person@example.com', active: true, grantStale: false } })
    await new Promise(r => setTimeout(r))
    expect(oidc.oidcShellGrantStale()).toBe(false)
    expect(await oidc.oidcAccessToken(API)).toBe('token-for:sub-person:' + API + ':grant-1')
    expect(reload).not.toHaveBeenCalled()
  })

  it('says the app is still waiting on an earlier sign-in, apart from a failure', async () => {
    const { oidc } = await boot({ accounts: STALE, renew: 'busy' })
    expect(await oidc.oidcRenewShellGrant()).toBe('busy')
    expect(oidc.oidcShellGrantStale()).toBe(true)
  })

  it('changes nothing when the round left the sign-in as it was', async () => {
    const { oidc, bridge } = await boot({ accounts: STALE, renew: 'unchanged' })
    expect(await oidc.oidcAccessToken(API)).toBe('token-for:sub-person:' + API)
    expect(await oidc.oidcRenewShellGrant()).toBe('unchanged')
    expect(oidc.oidcShellGrantStale()).toBe(true)
    expect(await oidc.oidcAccessToken(API)).toBe('token-for:sub-person:' + API)
    expect(bridge!.calls.filter(c => c.method === 'auth.accessToken')).toHaveLength(1)
  })

  it('tells a cancel from a failure, and stays stale after either', async () => {
    const cancelled = await boot({ accounts: STALE, renew: 'cancelled' })
    expect(await cancelled.oidc.oidcRenewShellGrant()).toBe('cancelled')
    expect(cancelled.oidc.oidcShellGrantStale()).toBe(true)
    const failed = await boot({ accounts: STALE, renew: 'failed' })
    expect(await failed.oidc.oidcRenewShellGrant()).toBe('failed')
    expect(failed.oidc.oidcShellGrantStale()).toBe(true)
  })

  it('follows the shell’s own word: renewed elsewhere, the auth event says it is no longer stale', async () => {
    const { oidc, bridge, reload } = await boot({ accounts: STALE, renew: 'renewed' })
    const told = vi.fn()
    oidc.oidcShellSubscribe(told)
    bridge!.accounts = [{ sub: 'sub-person', email: 'person@example.com', active: true, grantStale: false }]
    bridge!.emit('auth', { active: bridge!.accounts[0] })
    await new Promise(r => setTimeout(r))
    expect(oidc.oidcShellGrantStale()).toBe(false)
    expect(told).toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })
})

describe('with the shell not able to say yet (its device has not said its stage)', () => {
  it('is not signed in meanwhile, and reloads as the person when the shell can say', async () => {
    const { oidc, bridge, reload, used } = await boot({ authUnavailable: true })
    expect(used).toBe(true)
    expect(oidc.oidcShell()).toBe(true)
    expect(oidc.oidcSignedIn()).toBe(false)
    expect(fetchSpy).not.toHaveBeenCalled() // no flow of its own meanwhile
    bridge!.authUnavailable = false
    bridge!.emit('auth', { active: { sub: 'sub-person', email: 'person@example.com', active: true } })
    await new Promise(r => setTimeout(r))
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('stays as it is when the shell then says no one is signed in', async () => {
    const { bridge, reload } = await boot({ authUnavailable: true, accounts: [] })
    bridge!.authUnavailable = false
    bridge!.emit('auth', {})
    await new Promise(r => setTimeout(r))
    expect(reload).not.toHaveBeenCalled()
  })

  it('asks again once it listens: a change before that is not lost', async () => {
    vi.resetModules()
    const bridge = createMockBridge({ authUnavailable: true })
    const on = bridge.transport.on
    // The shell comes to know its stage between the first answer and the page's listening: no event reaches it.
    bridge.transport.on = (event, listener) => {
      bridge.authUnavailable = false
      return on(event, listener)
    }
    const td = await import('./thisDevice')
    td.registerBridgeTransport(async () => bridge.transport)
    const oidc = await import('./oidc')
    const reload = vi.fn()
    oidc.oidcShellHooks.reload = reload
    expect(await oidc.oidcUseShell()).toBe(true)
    expect(oidc.oidcSignedIn()).toBe(true)
    expect(oidc.oidcClaims()).toMatchObject({ sub: 'sub-person' })
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads when the shell turns out not to sign in here, so the page reads what it offers', async () => {
    const { bridge, reload } = await boot({ authUnavailable: true })
    bridge!.authUnavailable = false
    ;(bridge!.transport as any).call = async () => {
      throw Object.assign(new Error('auth.accounts is not offered here'), { code: 'unsupported' })
    }
    bridge!.emit('auth', {})
    await new Promise(r => setTimeout(r))
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

// 1.7.0: whose sign-in the page is — the shell's or its own — is decided at boot from what the shell offered; when that
// changes (the info event), the page reloads once and decides again.
describe('when what the shell offers changes', () => {
  const desktop = ['status', 'vpn', 'exit', 'settings', 'access', 'protect'] as const
  const settle = () => new Promise(r => setTimeout(r))

  it('reloads when the shell comes to sign in here', async () => {
    const { bridge, reload, used } = await boot({ capabilities: [...desktop] })
    expect(used).toBe(false)
    bridge!.offer([...desktop, 'auth'])
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('reloads when the shell no longer signs in here', async () => {
    const { bridge, reload, used } = await boot({ capabilities: [...desktop, 'auth'] })
    expect(used).toBe(true)
    bridge!.offer([...desktop])
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does not reload for a change that is not the sign-in’s', async () => {
    const { bridge, reload, oidc } = await boot({ capabilities: [...desktop, 'auth'] })
    bridge!.offer([...desktop, 'auth', 'services', 'logging'])
    bridge!.offer([...desktop, 'auth'])
    await settle()
    expect(reload).not.toHaveBeenCalled()
    expect(oidc.oidcSignedIn()).toBe(true)
  })
})

describe('without the shell signing in', () => {
  it('a plain browser (no transport) keeps its own sign-in', async () => {
    const { oidc, used } = await boot(null)
    expect(used).toBe(false)
    expect(oidc.oidcShell()).toBe(false)
    expect(oidc.oidcSignedIn()).toBe(false)
  })

  it('a shell that does not offer auth leaves the sign-in to the page', async () => {
    const { oidc, used, bridge } = await boot({ capabilities: ['status', 'vpn'] })
    expect(used).toBe(false)
    expect(oidc.oidcShell()).toBe(false)
    // info alone: as it booted, and once more as it listened for a change (1.7.0)
    expect(new Set(bridge!.calls.map(c => c.method))).toEqual(new Set(['info']))
  })

  it('a shell of another major version is not used', async () => {
    const { used } = await boot({ info: { bridgeVersion: '2.0.0' } })
    expect(used).toBe(false)
  })
})

// Which of the browser's accounts is asking, as the AS's pages opened from here take it (oidcAccountHint): the operator
// signed in here, never both hints, and nothing rather than a name the AS knows no one by.
describe('naming the account signed in here to the AS', () => {
  const jwt = (claims: object) => ['e30', btoa(JSON.stringify(claims)).replace(/=+$/, ''), 'sig'].join('.')

  it('under a shell: the subject, as login_hint', async () => {
    const { oidc } = await boot({ accounts: [{ sub: 'sub_operator', email: 'op@example.com', active: true }] })
    expect(oidc.oidcSubject()).toBe('sub_operator')
    expect(oidc.oidcAccountHint()).toEqual({ login_hint: 'sub_operator' })
  })

  it('under a shell that knows only the address: the address, never the placeholder subject', async () => {
    const { oidc } = await boot({ accounts: [{ sub: 'email:op@example.com', email: 'op@example.com', active: true }] })
    expect(oidc.oidcSubject()).toBeUndefined()
    expect(oidc.oidcAccountHint()).toEqual({ login_hint: 'op@example.com' })
  })

  it('under a shell with nobody signed in: nothing', async () => {
    const { oidc } = await boot({ accounts: [{ sub: 'sub_other', email: 'o@example.com', active: false }] })
    expect(oidc.oidcSubject()).toBeUndefined()
    expect(oidc.oidcAccountHint()).toEqual({})
  })

  it('in a browser holding the id_token: id_token_hint alone', async () => {
    const idToken = jwt({ sub: 'sub_operator', email: 'op@example.com', iss: 'https://login.solo.remote.it' })
    localStorage.setItem('oidc.tokens', JSON.stringify({ refresh_token: 'r1', id_token: idToken }))
    const { oidc } = await boot(null)
    expect(oidc.oidcSubject()).toBe('sub_operator')
    expect(oidc.oidcAccountHint()).toEqual({ id_token_hint: idToken })
  })

  it('in a browser signed out: nothing', async () => {
    const { oidc } = await boot(null)
    expect(oidc.oidcAccountHint()).toEqual({})
  })
})
