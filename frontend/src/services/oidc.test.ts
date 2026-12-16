import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('./browser', () => ({ default: {}, leaveTo: vi.fn(), windowOpen: vi.fn() }))
vi.mock('./chatPopout', () => ({ isChatPopout: false }))
vi.mock('../i18n', () => ({ default: { language: 'en' } }))
vi.stubGlobal(
  'fetch',
  vi.fn(() => Promise.reject(new Error('offline')))
)

import {
  oidcReconcileIssuer,
  oidcSignedIn,
  oidcSessionKey,
  oidcTokenSubject,
  oidcTabSubject,
  oidcClearLocal,
  oidcClaims,
  oidcSetTabSubject,
  oidcAccounts,
  oidcPicture,
  oidcSetPicture,
  oidcSubscribe,
  oidcAccessToken,
  invalidateOidcToken,
  oidcStart,
  oidcReopen,
  oidcCompleteFromUrl,
  oidcFlowPending,
  oidcCallbackReason,
  oidcActivateAccount,
  oidcTakeSwitched,
  oidcRefreshBrowserAccounts,
  oidcOpenUpgrade,
  oidcReturnHere,
} from './oidc'
import browser, { leaveTo, windowOpen } from './browser'
import { OAUTH_ACCOUNT_RESOURCE, OAUTH_ISSUER, PROTOCOL } from '../constants'

const stubDiscovery = (
  doc: object,
  otherwise: (url: unknown, init?: RequestInit) => Promise<Response> = () => Promise.reject(new Error('offline'))
) =>
  vi
    .mocked(fetch)
    .mockImplementation((url, init) =>
      String(url).endsWith('/.well-known/openid-configuration')
        ? Promise.resolve(new Response(JSON.stringify(doc)))
        : otherwise(url, init)
    )

// Every test is a tab of its own: the account a tab is bound to lives in its sessionStorage.
beforeEach(() => window.sessionStorage.clear())

const OTHER = 'https://login.other.test'
const idToken = (sub: string, iss: string | null, nonce?: string) =>
  [
    'e30',
    btoa(JSON.stringify({ sub, iss: iss ?? undefined, email: `${sub}@x.test`, nonce })).replace(/=+$/, ''),
    'sig',
  ].join('.')
const signIn = (active: string | null = OAUTH_ISSUER, saved: string | null = OAUTH_ISSUER) => {
  window.localStorage.setItem('oidc.tokens', JSON.stringify({ refresh_token: 'r1', id_token: idToken('a', active) }))
  window.localStorage.setItem(
    'oidc.accounts',
    JSON.stringify({
      a: { refresh_token: 'r1', id_token: idToken('a', active) },
      b: { refresh_token: 'r2', id_token: idToken('b', saved) },
    })
  )
}

describe('oidcReconcileIssuer', () => {
  beforeEach(() => window.localStorage.clear())

  it('keeps a session across boots on the same login server', () => {
    signIn()
    oidcReconcileIssuer()
    oidcReconcileIssuer()
    expect(oidcSignedIn()).toBe(true)
    expect(oidcAccounts()).toHaveLength(2)
  })

  it('adopts an install that predates the record, without signing it out', () => {
    signIn()
    oidcReconcileIssuer()
    expect(oidcSignedIn()).toBe(true)
    expect(oidcAccounts()).toHaveLength(2)
    expect(window.localStorage.getItem('oidc.issuer')).toBe(OAUTH_ISSUER)
  })

  it('adopts tokens that carry no issuer at all', () => {
    signIn(null, null)
    oidcReconcileIssuer()
    expect(oidcSignedIn()).toBe(true)
    expect(oidcAccounts()).toHaveLength(2)
  })

  it('judges a session stored before the record by its own issuer', () => {
    signIn(OTHER, OTHER)
    oidcReconcileIssuer()
    expect(oidcSignedIn()).toBe(false)
    expect(oidcAccounts()).toHaveLength(0)
  })

  it('drops only the saved accounts another login server issued', () => {
    signIn(OAUTH_ISSUER, OTHER)
    oidcReconcileIssuer()
    expect(oidcSignedIn()).toBe(true)
    expect(oidcAccounts().map(account => account.sub)).toEqual(['a'])
  })

  it('drops the session and every saved account once the marker names another login server', () => {
    signIn()
    window.localStorage.setItem('oidc.issuer', OTHER)
    oidcReconcileIssuer()
    expect(oidcSignedIn()).toBe(false)
    expect(oidcAccounts()).toHaveLength(0)
    expect(window.localStorage.getItem('oidc.issuer')).toBe(OAUTH_ISSUER)
  })
})

describe('oidcPicture', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.localStorage.setItem(
      'oidc.accounts',
      JSON.stringify({
        a: { email: 'Ada@X.test', picture: 'https://idp.example/ada.jpg' },
        b: { email: 'bob@x.test' },
      })
    )
  })

  it("finds a signed-in account's picture by email, ignoring case", () => {
    expect(oidcPicture('ada@x.test')).toBe('https://idp.example/ada.jpg')
  })

  it('answers null for an account here without one, and nothing for an email not signed in here', () => {
    expect(oidcPicture('bob@x.test')).toBeNull()
    expect(oidcPicture('eve@x.test')).toBeUndefined()
    expect(oidcPicture(undefined)).toBeUndefined()
  })

  it("sets the signed-in account's picture, tells subscribers, and is read back at once", () => {
    window.localStorage.setItem(
      'oidc.tokens',
      JSON.stringify({ refresh_token: 'r1', id_token: idToken('a', OAUTH_ISSUER) })
    )
    expect(oidcPicture('ada@x.test')).toBe('https://idp.example/ada.jpg')
    const heard = vi.fn()
    const unsubscribe = oidcSubscribe(heard)

    oidcSetPicture('https://login.example/avatar/a?v=2')
    expect(heard).toHaveBeenCalledTimes(1)
    expect(oidcPicture('ada@x.test')).toBe('https://login.example/avatar/a?v=2')

    oidcSetPicture(null)
    expect(oidcPicture('ada@x.test')).toBeNull()

    unsubscribe()
    oidcSetPicture('https://login.example/avatar/a?v=3')
    expect(heard).toHaveBeenCalledTimes(2)
  })
})

describe('a refresh that brings no new id_token', () => {
  afterEach(() => vi.mocked(fetch).mockImplementation(() => Promise.reject(new Error('offline'))))

  it("keeps the picture set since sign-in rather than the sign-in id_token's", async () => {
    window.sessionStorage.clear()
    window.localStorage.clear()
    const tokens = { refresh_token: 'r1', id_token: idToken('a', OAUTH_ISSUER) }
    window.localStorage.setItem('oidc.tokens', JSON.stringify(tokens))
    window.localStorage.setItem('oidc.accounts', JSON.stringify({ a: { ...tokens, email: 'a@x.test' } }))
    oidcSetPicture('https://login.example/avatar/a?v=2')
    stubDiscovery(
      { authorization_endpoint: 'https://login.test/authorize', token_endpoint: 'https://login.test/token' },
      (_, init) =>
        String(init?.body ?? '').includes('grant_type=refresh_token')
          ? Promise.resolve(new Response(JSON.stringify({ refresh_token: 'r2', access_token: 'at', expires_in: 300 })))
          : Promise.reject(new Error('offline'))
    )
    invalidateOidcToken()

    expect(await oidcAccessToken()).toBe('at')
    expect(oidcPicture('a@x.test')).toBe('https://login.example/avatar/a?v=2')
  })
})

describe('oidcReopen', () => {
  const sharedFlows = () => Object.keys(window.localStorage).filter(key => key.startsWith('oidc.flow:'))

  beforeEach(() => {
    window.sessionStorage.clear()
    window.localStorage.clear()
    vi.mocked(leaveTo).mockClear()
    stubDiscovery({ authorization_endpoint: 'https://login.test/authorize' })
  })
  afterEach(() => vi.mocked(fetch).mockImplementation(() => Promise.reject(new Error('offline'))))

  it('sends the person back to the outstanding authorize without starting another flow', async () => {
    expect(await oidcStart()).toBe(true)
    const flows = sharedFlows()

    expect(await oidcReopen()).toBe(true)
    expect(leaveTo).toHaveBeenCalledTimes(2)
    expect(vi.mocked(leaveTo).mock.calls[1][0]).toBe(vi.mocked(leaveTo).mock.calls[0][0])
    expect(sharedFlows()).toEqual(flows)
  })

  it('resolves false when no flow is outstanding', async () => {
    expect(await oidcReopen()).toBe(false)
    expect(leaveTo).not.toHaveBeenCalled()
  })
})

describe('oidcTakeSwitched', () => {
  beforeEach(() => {
    window.sessionStorage.clear()
    window.localStorage.clear()
  })

  it('answers true once, for the boot a saved-account switch causes, and not for a later reload', () => {
    signIn()
    expect(oidcTakeSwitched()).toBe(false)
    expect(oidcActivateAccount('b')).toBe(true)
    expect(oidcTakeSwitched()).toBe(true)
    expect(oidcTakeSwitched()).toBe(false)
  })
})

describe('oidcCallbackReason', () => {
  const ownState = () => JSON.parse(window.sessionStorage.getItem('oidc.flow') || 'null')?.state

  beforeEach(() => {
    window.sessionStorage.clear()
    window.localStorage.clear()
    stubDiscovery({ authorization_endpoint: 'https://login.test/authorize' })
  })
  afterEach(() => vi.mocked(fetch).mockImplementation(() => Promise.reject(new Error('offline'))))

  it('names the automatic reason the callback’s authorize was started with', async () => {
    await oidcStart({ prompt: 'none', loginHint: 'a@x.test', auto: 'heal' })
    expect(oidcCallbackReason(`?error=login_required&state=${ownState()}`)).toBe('heal')
  })

  it('is undefined for an authorize someone clicked for, and for a callback with no flow', async () => {
    await oidcStart({ prompt: 'select_account' })
    expect(oidcCallbackReason(`?code=c&state=${ownState()}`)).toBeUndefined()
    expect(oidcCallbackReason('?code=c&state=unknown')).toBeUndefined()
  })
})

describe('oidcCompleteFromUrl with no flow for the callback', () => {
  let warn: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    window.sessionStorage.clear()
    window.localStorage.clear()
    vi.mocked(fetch).mockClear()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    window.history.replaceState({}, '', '/?code=c2&state=already-used')
  })
  afterEach(() => warn.mockRestore())

  it('ignores the callback when a session is already stored, so the first tab’s sign-in stands', async () => {
    signIn()
    await expect(oidcCompleteFromUrl()).resolves.toBeUndefined()
    expect(window.location.search).toBe('')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('still fails as expired when no session is stored', async () => {
    await expect(oidcCompleteFromUrl()).rejects.toMatchObject({ code: 'expired' })
    expect(window.location.search).toBe('')
  })

  it('reads a deep link handed to the live window instead of the window’s own URL', async () => {
    window.history.replaceState({ key: 'k' }, '', '/#/devices')
    await expect(oidcCompleteFromUrl()).resolves.toBeUndefined()
    await expect(oidcCompleteFromUrl('?code=c2&state=already-used')).rejects.toMatchObject({ code: 'expired' })
    expect(window.history.state).toEqual({ key: 'k' })
  })
})

describe('oidcCompleteFromUrl with a flow begun on another login server', () => {
  let warn: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    window.sessionStorage.clear()
    window.localStorage.clear()
    vi.mocked(fetch).mockClear()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const flow = { verifier: 'v', state: 's-old', nonce: 'n', redirectUri: `${PROTOCOL}authCallback`, issuer: OTHER }
    window.sessionStorage.setItem('oidc.flow', JSON.stringify(flow))
    window.localStorage.setItem('oidc.flow:s-old', JSON.stringify({ ...flow, at: Date.now() }))
    window.history.replaceState({}, '', '/?code=c-other&state=s-old')
  })
  afterEach(() => warn.mockRestore())

  it('drops it without exchanging its code, so a stage switch mid sign-in lands on the sign-in screen', async () => {
    await expect(oidcCompleteFromUrl()).resolves.toBeUndefined()
    expect(fetch).not.toHaveBeenCalled()
    expect(window.sessionStorage.getItem('oidc.flow')).toBeNull()
    expect(window.localStorage.getItem('oidc.flow:s-old')).toBeNull()
    expect(window.location.search).toBe('')
  })
})

describe('oidcCompleteFromUrl keeps the flow until its exchange settles', () => {
  let exchange: () => Promise<Response>
  const ownFlow = () => JSON.parse(window.sessionStorage.getItem('oidc.flow') || 'null')

  beforeEach(async () => {
    window.sessionStorage.clear()
    window.localStorage.clear()
    stubDiscovery(
      { authorization_endpoint: 'https://login.test/authorize', token_endpoint: 'https://login.test/token' },
      (_, init) =>
        String(init?.body ?? '').includes('grant_type=authorization_code')
          ? exchange()
          : Promise.reject(new Error('offline'))
    )
    await oidcStart()
    window.history.replaceState({}, '', `/?code=c1&state=${ownFlow().state}`)
  })
  afterEach(() => vi.mocked(fetch).mockImplementation(() => Promise.reject(new Error('offline'))))

  it('still holds the flow mid-exchange, so a reload by the second tab’s callback can complete', async () => {
    const state = ownFlow().state
    exchange = () => new Promise(() => {})
    void oidcCompleteFromUrl()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(ownFlow()?.state).toBe(state)
    expect(window.localStorage.getItem(`oidc.flow:${state}`)).not.toBeNull()
  })

  it('stores nothing and revokes the new tokens when admit refuses the account', async () => {
    const { nonce } = ownFlow()
    exchange = () =>
      Promise.resolve(
        new Response(JSON.stringify({ refresh_token: 'r-new', id_token: idToken('b', null, nonce), access_token: 'a' }))
      )
    const admit = vi.fn(async () => false)
    await expect(oidcCompleteFromUrl(undefined, admit)).resolves.toBeUndefined()
    expect(admit).toHaveBeenCalledWith(expect.objectContaining({ sub: 'b' }))
    expect(oidcSignedIn()).toBe(false)
    expect(oidcAccounts()).toHaveLength(0)
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(([url, init]) => String(url).endsWith('/revoke') && String(init?.body).includes('r-new'))
    ).toBe(true)
  })

  it('revokes the new tokens when admit throws, too', async () => {
    const { nonce } = ownFlow()
    exchange = () =>
      Promise.resolve(
        new Response(
          JSON.stringify({ refresh_token: 'r-thrown', id_token: idToken('b', null, nonce), access_token: 'a' })
        )
      )
    await expect(oidcCompleteFromUrl(undefined, async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom')
    expect(oidcSignedIn()).toBe(false)
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(([url, init]) => String(url).endsWith('/revoke') && String(init?.body).includes('r-thrown'))
    ).toBe(true)
  })

  it('drops the flow once the exchange fails', async () => {
    const state = ownFlow().state
    exchange = () => Promise.resolve(new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }))
    await expect(oidcCompleteFromUrl()).rejects.toMatchObject({ oauthError: 'invalid_grant' })
    expect(ownFlow()).toBeNull()
    expect(window.localStorage.getItem(`oidc.flow:${state}`)).toBeNull()
  })
})

describe('oidcStart', () => {
  beforeEach(() => {
    window.sessionStorage.clear()
    vi.mocked(leaveTo).mockClear()
    stubDiscovery({ authorization_endpoint: 'https://login.test/authorize' })
  })
  afterEach(() => vi.mocked(fetch).mockImplementation(() => Promise.reject(new Error('offline'))))

  it('names the hinted provider on the authorize', async () => {
    await oidcStart({ idpHint: 'google' })
    expect(new URL(vi.mocked(leaveTo).mock.calls[0][0]).searchParams.get('idp_hint')).toBe('google')
  })

  it('asks for the account API actions the Joined accounts page calls (GET and DELETE /account/api/joins)', async () => {
    await oidcStart({})
    const details = JSON.parse(new URL(vi.mocked(leaveTo).mock.calls[0][0]).searchParams.get('authorization_details')!)
    const account = details.find((d: { type: string }) => d.type === 'permitteer_account')
    expect(account.actions).toEqual(expect.arrayContaining(['joins.read', 'joins.write']))
  })

  it.each([
    ['supports', ['none', 'login', 'select_account', 'create'], 'https://login.test/authorize'],
    ['lacks', ['none', 'login', 'select_account'], `${OAUTH_ISSUER}/signup`],
  ])('when discovery %s prompt=create, sign-up leaves for the right page', async (_, prompts, page) => {
    vi.resetModules()
    stubDiscovery({ authorization_endpoint: 'https://login.test/authorize', prompt_values_supported: prompts })
    const oidc = await import('./oidc')
    const browser = await import('./browser')
    const started = await oidc.oidcStart({ prompt: 'create' })
    const url = new URL(vi.mocked(browser.leaveTo).mock.calls[0][0])
    expect(url.origin + url.pathname).toBe(page)
    expect(started).toBe(page.endsWith('/authorize'))
    if (started) expect(url.searchParams.get('prompt')).toBe('create')
    else expect(window.sessionStorage.getItem('oidc.flow')).toBeNull()
  })
})

describe('oidcStart on desktop', () => {
  const LOOPBACK = 'http://127.0.0.1:29999/authCallback'
  let authRedirect: () => Promise<Response>
  const authorize = () => new URL(vi.mocked(leaveTo).mock.calls[0][0])

  beforeEach(() => {
    window.sessionStorage.clear()
    vi.mocked(leaveTo).mockClear()
    Object.assign(browser, { isNative: true, isElectron: true })
    stubDiscovery({ authorization_endpoint: 'https://login.test/authorize' }, url =>
      url === '/authRedirect' ? authRedirect() : Promise.reject(new Error('offline'))
    )
  })
  afterEach(() => {
    Object.assign(browser, { isNative: false, isElectron: false })
    vi.mocked(fetch).mockImplementation(() => Promise.reject(new Error('offline')))
  })

  it.each([
    ['deep links are on', () => Promise.resolve(new Response('{}'))],
    ['its server does not answer', () => Promise.reject(new Error('offline'))],
  ])('comes back through the app scheme when %s', async (_, answer) => {
    authRedirect = answer
    await oidcStart()
    expect(authorize().searchParams.get('redirect_uri')).toBe(PROTOCOL + 'authCallback')
  })

  it('comes back to the app’s own server when deep links are off', async () => {
    authRedirect = () => Promise.resolve(new Response(JSON.stringify({ redirectUri: LOOPBACK })))
    await oidcStart()
    expect(authorize().searchParams.get('redirect_uri')).toBe(LOOPBACK)
    expect(oidcFlowPending(authorize().searchParams.get('state')!)).toBe(true)
    expect(oidcFlowPending('someone-else')).toBe(false)
  })
})

describe('a DPoP proof refused for its time', () => {
  const SERVER = Date.UTC(2026, 10, 19, 2, 10, 0)
  const LOCAL = SERVER + 60 * 60 * 1000
  const refusal = () =>
    new Response(
      JSON.stringify({
        error: 'invalid_dpop_proof',
        error_description: 'proof iat is missing or outside the acceptance window',
      }),
      { status: 400 }
    )
  const accessToken = (exp: number) => ['e30', btoa(JSON.stringify({ exp })).replace(/=+$/, ''), 'sig'].join('.')
  let tokenCalls: number
  let serverTimeCalls: number
  let serverTime: () => Promise<Response>
  let token: () => Promise<Response>

  beforeEach(() => {
    window.sessionStorage.clear()
    window.localStorage.clear()
    Object.assign(browser, { hasBackend: true })
    vi.spyOn(Date, 'now').mockReturnValue(LOCAL)
    tokenCalls = 0
    serverTimeCalls = 0
    serverTime = () => Promise.resolve(new Response(JSON.stringify({ serverTime: SERVER })))
    stubDiscovery(
      { authorization_endpoint: 'https://login.test/authorize', token_endpoint: 'https://login.test/token' },
      (url, init) => {
        if (String(url).startsWith('/serverTime')) {
          serverTimeCalls++
          return serverTime()
        }
        if (String(init?.body ?? '').includes('grant_type=')) {
          tokenCalls++
          return token()
        }
        return Promise.reject(new Error('offline'))
      }
    )
    invalidateOidcToken()
  })
  afterEach(() => {
    delete (browser as { hasBackend?: boolean }).hasBackend
    vi.restoreAllMocks()
    vi.mocked(fetch).mockImplementation(() => Promise.reject(new Error('offline')))
  })
  const startExchange = async () => {
    await oidcStart()
    const { state } = JSON.parse(window.sessionStorage.getItem('oidc.flow') || 'null')
    window.history.replaceState({}, '', `/?code=c1&state=${state}`)
  }

  it('retries once on the server’s time, and judges the new token by that time too', async () => {
    const tokens = { refresh_token: 'r1', id_token: idToken('a', OAUTH_ISSUER) }
    window.localStorage.setItem('oidc.tokens', JSON.stringify(tokens))
    window.localStorage.setItem('oidc.accounts', JSON.stringify({ a: tokens }))
    const minted = accessToken(SERVER / 1000 + 300)
    token = () =>
      Promise.resolve(
        tokenCalls === 1 ? refusal() : new Response(JSON.stringify({ refresh_token: 'r2', access_token: minted }))
      )

    expect(await oidcAccessToken()).toBe(minted)
    expect(tokenCalls).toBe(2)
    expect(serverTimeCalls).toBe(1)

    // An hour past the token's expiry by this computer's clock, five minutes before it by the server's.
    expect(await oidcAccessToken()).toBe(minted)
    expect(tokenCalls).toBe(2)
  })

  it('names the clock when the server’s time can’t be learned', async () => {
    serverTime = () => Promise.reject(new Error('no desktop backend'))
    token = () => Promise.resolve(refusal())
    await startExchange()

    await expect(oidcCompleteFromUrl()).rejects.toMatchObject({ code: 'clock', oauthError: 'invalid_dpop_proof' })
    expect(tokenCalls).toBe(1)
  })

  it('asks no desktop backend where the page has none (web, mobile)', async () => {
    delete (browser as { hasBackend?: boolean }).hasBackend
    token = () => Promise.resolve(refusal())
    await startExchange()

    await expect(oidcCompleteFromUrl()).rejects.toMatchObject({ code: 'clock' })
    expect(serverTimeCalls).toBe(0)
  })

  it('takes the server’s time from the refusal itself when the AS exposes its Date', async () => {
    const exposed = refusal()
    exposed.headers.set('date', new Date(SERVER).toUTCString())
    token = () =>
      Promise.resolve(
        tokenCalls === 1 ? exposed : new Response(JSON.stringify({ refresh_token: 'r2', access_token: 'at' }), {})
      )
    await startExchange()

    await oidcCompleteFromUrl().catch(() => undefined)
    expect(serverTimeCalls).toBe(0)
    expect(tokenCalls).toBe(2)
  })

  it('does not blame a clock that matches the server’s', async () => {
    serverTime = () => Promise.resolve(new Response(JSON.stringify({ serverTime: LOCAL + 5000 })))
    token = () => Promise.resolve(refusal())
    await startExchange()

    await expect(oidcCompleteFromUrl()).rejects.toMatchObject({ code: 'refused' })
    expect(tokenCalls).toBe(1)
  })

  it('stops after one retry and reports how far off the clock was', async () => {
    token = () => Promise.resolve(refusal())
    await startExchange()

    await expect(oidcCompleteFromUrl()).rejects.toMatchObject({ code: 'clock', clockOffset: -3600 })
    expect(tokenCalls).toBe(2)
  })
})

describe("the browser's accounts", () => {
  afterEach(() => vi.mocked(fetch).mockImplementation(() => Promise.reject(new Error('offline'))))

  // The menu opens, which asks the AS who is signed in on this browser, and a click on another saved account makes it
  // the page's person while the answer is on its way: the account that asked is the answer's `current`, and it stays
  // saved, a click away.
  it("keeps the account that asked saved when another was made the page's person while the answer was on its way", async () => {
    window.sessionStorage.clear()
    window.localStorage.clear()
    signIn()
    let answer: (response: Response) => void = () => {}
    const asked = new Promise<void>(heard =>
      stubDiscovery(
        { authorization_endpoint: 'https://login.test/authorize', token_endpoint: 'https://login.test/token' },
        (url, init) => {
          if (String(init?.body ?? '').includes('grant_type=refresh_token'))
            return Promise.resolve(
              new Response(JSON.stringify({ refresh_token: 'r3', access_token: 'at', expires_in: 300 }))
            )
          if (String(url) === `${OAUTH_ACCOUNT_RESOURCE}/accounts`) {
            heard()
            return new Promise<Response>(resolve => (answer = resolve))
          }
          return Promise.reject(new Error('offline'))
        }
      )
    )
    invalidateOidcToken()

    const refreshed = oidcRefreshBrowserAccounts()
    await asked
    expect(oidcActivateAccount('b')).toBe(true)
    answer(
      new Response(
        JSON.stringify({
          multi: true,
          authoritative: true,
          accounts: [
            { sub: 'a', email: 'a@x.test', current: true },
            { sub: 'b', email: 'b@x.test' },
          ],
        })
      )
    )
    await refreshed

    expect(
      oidcAccounts()
        .filter(account => !account.known)
        .map(account => account.sub)
        .sort()
    ).toEqual(['a', 'b'])
  })

  it('still lets go of a saved account the AS no longer lists', async () => {
    window.sessionStorage.clear()
    window.localStorage.clear()
    signIn()
    stubDiscovery(
      { authorization_endpoint: 'https://login.test/authorize', token_endpoint: 'https://login.test/token' },
      (url, init) => {
        if (String(init?.body ?? '').includes('grant_type=refresh_token'))
          return Promise.resolve(
            new Response(JSON.stringify({ refresh_token: 'r3', access_token: 'at', expires_in: 300 }))
          )
        if (String(url) === `${OAUTH_ACCOUNT_RESOURCE}/accounts`)
          return Promise.resolve(
            new Response(
              JSON.stringify({
                multi: true,
                authoritative: true,
                accounts: [{ sub: 'a', email: 'a@x.test', current: true }],
              })
            )
          )
        return Promise.reject(new Error('offline'))
      }
    )
    invalidateOidcToken()

    await oidcRefreshBrowserAccounts()

    expect(oidcAccounts().map(account => account.sub)).toEqual(['a'])
  })
})

describe('back from the issuer’s own pages', () => {
  afterEach(() => Object.assign(browser, { isNative: false, isElectron: false }))

  it('names this page, or a route of it, on the web — and nothing from the desktop app, which looks again itself', () => {
    expect(oidcReturnHere()).toBe(window.location.href)
    expect(oidcReturnHere('/account/joined')).toBe(
      `${window.location.origin}${window.location.pathname}#/account/joined`
    )
    Object.assign(browser, { isNative: true, isElectron: true })
    expect(oidcReturnHere('/account/joined')).toBeUndefined()
  })

  it('opens a session upgrade in a tab that comes back here when it is over', async () => {
    expect(OAUTH_ISSUER).toBeTruthy()
    const url = `${new URL(OAUTH_ISSUER).origin}/upgrade?sid=s1&need=acr%3Amfa`
    expect(await oidcOpenUpgrade(url)).toBe('opened')
    const opened = new URL(vi.mocked(windowOpen).mock.calls.at(-1)![0] as string)
    expect(opened.searchParams.get('return')).toBe(window.location.href)
    expect(opened.searchParams.get('sid')).toBe('s1')
  })
})

/* The consent link is only offered, and opened, for the sign-in that asked for it: the key is that sign-in's
   subject and AS session, read from the store every tab of this browser shares. */
describe('oidcSessionKey', () => {
  const token = (claims: object) => ['e30', btoa(JSON.stringify(claims)).replace(/=+$/, ''), 'sig'].join('.')
  const signIn = (claims: object) =>
    window.localStorage.setItem('oidc.tokens', JSON.stringify({ refresh_token: 'r', id_token: token(claims) }))
  afterEach(() => window.localStorage.removeItem('oidc.tokens'))

  it('names the subject and the AS session, and changes when either does', () => {
    signIn({ sub: 'a', sid: 's1' })
    const first = oidcSessionKey()
    expect(first).toBeTruthy()
    signIn({ sub: 'a', sid: 's1', email: 'a@x.test' })
    expect(oidcSessionKey()).toBe(first)
    signIn({ sub: 'a', sid: 's2' })
    expect(oidcSessionKey()).not.toBe(first)
    signIn({ sub: 'b', sid: 's1' })
    expect(oidcSessionKey()).not.toBe(first)
  })

  it('is undefined when signed out', () => {
    signIn({ sub: 'a', sid: 's1' })
    expect(oidcSessionKey()).toBeTruthy()
    oidcClearLocal('a')
    expect(oidcSessionKey()).toBeUndefined()
  })
})

/* Whose credential a request carried: the subject of the token in its Authorization header. */
describe('oidcTokenSubject', () => {
  const token = (claims: object) => ['e30', btoa(JSON.stringify(claims)).replace(/=+$/, ''), 'sig'].join('.')

  it('reads the subject from a DPoP or Bearer header', () => {
    expect(oidcTokenSubject(`DPoP ${token({ sub: 'sub-a' })}`)).toBe('sub-a')
    expect(oidcTokenSubject(`Bearer ${token({ sub: 'sub-b' })}`)).toBe('sub-b')
  })

  it('is undefined for no header, an opaque token or a subject that is not a string', () => {
    expect(oidcTokenSubject(undefined)).toBeUndefined()
    expect(oidcTokenSubject('DPoP opaque')).toBeUndefined()
    expect(oidcTokenSubject(`DPoP ${token({ sub: 7 })}`)).toBeUndefined()
  })
})

describe('oidcTabSubject', () => {
  beforeEach(() => window.sessionStorage.clear())

  it("is this tab's, in sessionStorage, and a shared token store moving does not change it", () => {
    oidcSetTabSubject('sub-a')
    expect(oidcTabSubject()).toBe('sub-a')
    window.localStorage.setItem(
      'oidc.tokens',
      JSON.stringify({ refresh_token: 'r', id_token: idToken('b', OAUTH_ISSUER) })
    )
    expect(oidcTabSubject()).toBe('sub-a')
    expect(window.sessionStorage.getItem('oidc.tabSubject')).toBe('sub-a')
  })

  it('forgets it when told nobody', () => {
    oidcSetTabSubject('sub-a')
    oidcSetTabSubject(undefined)
    expect(oidcTabSubject()).toBeUndefined()
  })
})

describe('a tab and the browser’s default', () => {
  beforeEach(() => window.localStorage.clear())

  it('clearing no account named leaves the browser’s default and its accounts alone', () => {
    signIn()
    oidcClearLocal(undefined)
    expect(oidcSignedIn()).toBe(true)
    expect(window.localStorage.getItem('oidc.tokens')).not.toBeNull()
    expect(oidcAccounts()).toHaveLength(2)
  })

  it('a tab whose sessionStorage refuses writes keeps its account in memory, and does not recurse', () => {
    signIn()
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage) {
      if (this === window.sessionStorage) throw new Error('blocked')
      return undefined as any
    })
    try {
      expect(oidcTabSubject()).toBe('a')
      expect(oidcClaims()?.sub).toBe('a')
    } finally {
      setItem.mockRestore()
    }
  })
})

describe('a tab whose sessionStorage refuses a write after it took one', () => {
  beforeEach(() => window.localStorage.clear())

  it('reads the binding it could not write, not the one still stored from before', () => {
    signIn()
    oidcSetTabSubject(undefined) // stored: bound to nobody
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage) {
      if (this === window.sessionStorage) throw new DOMException('full', 'QuotaExceededError')
      return undefined as any
    })
    try {
      oidcSetTabSubject('b')
      expect(oidcTabSubject()).toBe('b')
    } finally {
      setItem.mockRestore()
    }
    oidcSetTabSubject('a') // written again: the stored one is read from here
    expect(window.sessionStorage.getItem('oidc.tabSubject')).toBe('a')
    expect(oidcTabSubject()).toBe('a')
  })
})
