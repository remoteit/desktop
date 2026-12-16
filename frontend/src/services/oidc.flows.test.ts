import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/* Sign-in flows and tabs (services/oidc): a flow carries the account of the tab that started it; the tab it lands in is
   bound to the account that signed in; only another account arriving moves the browser's default for new tabs. And a
   chat popout acts as its opener's account. */

const { leaveTo, popout } = vi.hoisted(() => ({ leaveTo: vi.fn(), popout: { is: false, key: '' } }))
vi.mock('./browser', () => ({ default: { isNative: false, isElectron: false }, leaveTo }))
vi.mock('./chatPopout', () => ({
  get isChatPopout() {
    return popout.is
  },
  get popoutAccountKey() {
    return popout.key
  },
}))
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
  EMBEDDED: false,
}))

const ISSUER = 'https://login.solo.remote.it'
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const b64u = (s: string) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const jwt = (claims: object) => `${b64u('{"alg":"none"}')}.${b64u(JSON.stringify(claims))}.sig`
const idToken = (sub: string, nonce?: string) => jwt({ sub, email: `${sub}@x.test`, iss: ISSUER, nonce })

let signsInAs = ''
let nonce = ''
const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
  const url = String(input)
  if (url === `${ISSUER}/.well-known/openid-configuration`)
    return json({ authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/token` })
  if (url === `${ISSUER}/token`)
    return json({ access_token: 'at', refresh_token: `rt-${signsInAs}-new`, id_token: idToken(signsInAs, nonce) })
  if (url === `${ISSUER}/revoke`) return new Response(null, { status: 200 })
  throw new Error(`no network in this test: ${url}`)
})

/** x is the browser's default; x and y are saved. */
function savedXY() {
  const x = { refresh_token: 'rt-x', id_token: idToken('x') }
  const y = { refresh_token: 'rt-y', id_token: idToken('y') }
  localStorage.setItem('oidc.tokens', JSON.stringify(x))
  localStorage.setItem('oidc.accounts', JSON.stringify({ x, y }))
}
const load = async () => {
  vi.resetModules()
  return import('./oidc')
}
/** The browser's default account: its key, or — not taken in yet — the active set a bundle before this one left. */
const defaultSub = () =>
  JSON.parse(localStorage.getItem('oidc.default') ?? 'null')?.sub ??
  JSON.parse(atob(JSON.parse(localStorage.getItem('oidc.tokens')!).id_token.split('.')[1])).sub

/** This tab, bound to `sub`, leaves for the AS; then the AS comes back as `as`, in this tab or a new one. */
async function signInFrom(
  sub: string,
  as: string,
  opts: { prompt?: 'none' | 'select_account'; newTab?: boolean; expect?: string; refused?: boolean } = {}
) {
  let oidc = await load()
  oidc.oidcSetTabSubject(sub)
  await oidc.oidcStart({ prompt: opts.prompt, loginHint: `${sub}@x.test`, expect: opts.expect })
  const authorize = new URL(leaveTo.mock.calls.at(-1)![0])
  nonce = authorize.searchParams.get('nonce')!
  signsInAs = as
  if (opts.newTab) sessionStorage.clear()
  history.replaceState({}, '', `/authCallback?code=c&state=${authorize.searchParams.get('state')}`)
  oidc = await load()
  if (opts.refused) await expect(oidc.oidcCompleteFromUrl()).rejects.toMatchObject({ code: 'refused' })
  else expect(await oidc.oidcCompleteFromUrl()).toMatchObject({ sub: as })
  return oidc
}

beforeEach(async () => {
  localStorage.clear()
  sessionStorage.clear()
  history.replaceState({}, '', '/')
  leaveTo.mockReset()
  popout.is = false
  popout.key = ''
  vi.stubGlobal('fetch', fetchSpy)
  if (!globalThis.crypto?.subtle) vi.stubGlobal('crypto', (await import('node:crypto')).webcrypto)
})
afterEach(() => vi.unstubAllGlobals())

describe('a sign-in flow and the default for new tabs', () => {
  it('a grant heal or step-up of this tab’s account leaves the browser’s default where it is', async () => {
    savedXY()
    const oidc = await signInFrom('y', 'y', { prompt: 'none' })
    expect(oidc.oidcTabSubject()).toBe('y')
    expect(defaultSub()).toBe('x')
    expect(JSON.parse(localStorage.getItem('oidc.account:y')!).refresh_token).toBe('rt-y-new')
  })

  it('another account arriving in this tab binds the tab to it and becomes the default', async () => {
    savedXY()
    const oidc = await signInFrom('y', 'z', { prompt: 'select_account' })
    expect(oidc.oidcTabSubject()).toBe('z')
    expect(defaultSub()).toBe('z')
  })

  it('a sign-in finished in a new tab (an email link) binds that tab to the account that signed in', async () => {
    savedXY()
    const oidc = await signInFrom('y', 'y', { newTab: true })
    expect(oidc.oidcTabSubject()).toBe('y')
    expect(defaultSub()).toBe('x')
  })

  it('"Sign in again" that comes back as another account is refused, and the tab and the default stay as they were', async () => {
    savedXY()
    const oidc = await signInFrom('y', 'z', { expect: 'y', refused: true })
    expect(oidc.oidcTabSubject()).toBe('y')
    expect(defaultSub()).toBe('x')
    expect(localStorage.getItem('oidc.account:z')).toBeNull()
  })

  it('signing the same account in again with no default here makes it the default', async () => {
    savedXY()
    localStorage.removeItem('oidc.tokens')
    await signInFrom('y', 'y', { prompt: 'none' })
    expect(defaultSub()).toBe('y')
  })
})

describe('the chat popout', () => {
  it('acts as the account of the tab that opened it, not the browser’s default', async () => {
    savedXY()
    const oidc = await load()
    popout.is = true
    popout.key = oidc.oidcAccountKey('y')
    oidc.oidcBootTab()
    expect(oidc.oidcTabSubject()).toBe('y')
    expect(oidc.oidcClaims()?.sub).toBe('y')
  })

  it('one whose account is no longer saved here acts as no one, not as the browser’s default', async () => {
    savedXY()
    const oidc = await load()
    popout.is = true
    popout.key = oidc.oidcAccountKey('gone')
    oidc.oidcBootTab()
    expect(oidc.oidcTabSubject()).toBeUndefined()
    expect(oidc.oidcClaims()).toBeUndefined()
    expect(oidc.oidcSignedIn()).toBe(false)
  })

  it('names that account in the address it opens with', async () => {
    savedXY()
    const oidc = await load()
    oidc.oidcSetTabSubject('y')
    expect(oidc.oidcTabAccountKey()).toBe(oidc.oidcAccountKey('y'))
    expect(oidc.oidcCacheKey()).toBe(`app:${oidc.oidcAccountKey('y')}`)
  })
})

describe('the address', () => {
  it('a key for another account put on it in this tab reloads the page onto that account; this tab’s own does not', async () => {
    savedXY()
    const oidc = await load()
    oidc.oidcSetTabSubject('x')
    const reload = vi.spyOn(oidc.oidcShellHooks, 'reload').mockImplementation(() => {})
    oidc.oidcFollowAddress()
    window.location.hash = `#/u/${oidc.oidcAccountKey('x')}/devices`
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    expect(reload).not.toHaveBeenCalled()
    window.location.hash = `#/u/${oidc.oidcAccountKey('y')}/devices/123`
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('a link with no key followed in a tab puts the tab’s account back on the address', async () => {
    savedXY()
    const oidc = await load()
    oidc.oidcSetTabSubject('y')
    oidc.oidcFollowAddress()
    window.location.hash = '#/devices/123'
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    expect(window.location.hash).toBe(`#/u/${oidc.oidcAccountKey('y')}/devices/123`)
  })
})

describe('a sign-in the storage cannot keep', () => {
  it('leaves the account’s working sign-in, and revokes the new family nothing holds', async () => {
    savedXY()
    let oidc = await load()
    oidc.oidcSetTabSubject('y')
    await oidc.oidcStart({ prompt: 'none', loginHint: 'y@x.test' })
    const authorize = new URL(leaveTo.mock.calls.at(-1)![0])
    nonce = authorize.searchParams.get('nonce')!
    signsInAs = 'y'
    history.replaceState({}, '', `/authCallback?code=c&state=${authorize.searchParams.get('state')}`)
    oidc = await load()
    const revoked: string[] = []
    const fetching = fetchSpy.getMockImplementation()!
    fetchSpy.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/revoke')) revoked.push(new URLSearchParams(String(init?.body)).get('token')!)
      return fetching(input as any)
    })
    const setItem = Storage.prototype.setItem
    const full = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(function (this: Storage, k: string, v: string) {
        if (k === 'oidc.account:y') throw new DOMException('full', 'QuotaExceededError')
        return setItem.call(this, k, v)
      })
    try {
      await expect(oidc.oidcCompleteFromUrl()).rejects.toMatchObject({ code: 'unavailable' })
    } finally {
      full.mockRestore()
      fetchSpy.mockImplementation(fetching)
    }
    expect(revoked).toEqual(['rt-y-new'])
    expect(oidc.oidcIsSavedAccount('y')).toBe(true)
  })
})

describe('the default’s mark of what it saw', () => {
  it('is no copy of a refresh token', async () => {
    savedXY()
    const oidc = await load()
    oidc.oidcActivateAccount('y') // with x’s set from an older tab still in the old keys
    const stored = localStorage.getItem('oidc.default')!
    expect(stored).not.toContain('rt-x')
    expect(JSON.parse(stored).sub).toBe('y')
  })
})

describe('a support tab', () => {
  it('puts no account key on its address', async () => {
    sessionStorage.setItem('oidc.support', '1')
    sessionStorage.setItem(
      'oidc.tokens',
      JSON.stringify({ id_token: idToken('s'), support: { access_token: 'a', exp: 1e10 } })
    )
    const oidc = await load()
    expect(oidc.oidcTabBasename()).toBe('')
  })
})

describe('a link for an account not signed in here', () => {
  it('is said once the sign-in it led to is in, in the page the sign-in returns to', async () => {
    history.replaceState({}, '', '/#/u/zzzzzz/devices')
    let oidc = await load()
    oidc.oidcBootTab()
    await oidc.oidcStart({ prompt: 'select_account' })
    const authorize = new URL(leaveTo.mock.calls.at(-1)![0])
    nonce = authorize.searchParams.get('nonce')!
    signsInAs = 'y'
    history.replaceState({}, '', `/authCallback?code=c&state=${authorize.searchParams.get('state')}`)
    oidc = await load()
    expect(await oidc.oidcCompleteFromUrl()).toMatchObject({ sub: 'y' })
    expect(oidc.oidcTakeUnknownLink()).toBe(true)
    expect(oidc.oidcTakeUnknownLink()).toBe(false)
  })
})

describe('switching this tab to another account', () => {
  it('tells the page it is leaving nothing: it is replaced, not re-rendered as the new account', async () => {
    savedXY()
    const oidc = await load()
    oidc.oidcSetTabSubject('x')
    const heard = vi.fn()
    oidc.oidcSubscribe(heard)
    expect(oidc.oidcActivateAccount('y')).toBe(true)
    expect(heard).not.toHaveBeenCalled()
    expect(oidc.oidcTabBasename()).toBe(`/u/${oidc.oidcAccountKey('y')}`) // what the next page boots as
  })
})

describe('the tab’s account is known', () => {
  it('only once boot has decided who signs in for the page', async () => {
    const oidc = await load()
    let known = false
    void oidc.oidcTabReady().then(() => (known = true))
    await new Promise(r => setTimeout(r, 0))
    expect(known).toBe(false)
    await oidc.oidcUseShell()
    await new Promise(r => setTimeout(r, 0))
    expect(known).toBe(true)
  })
})

describe('a page the desktop app’s local backend serves', () => {
  it('puts no account key on its address: a switch there releases the agent first, which a link would not', async () => {
    savedXY()
    const oidc = await load()
    const browser = (await import('./browser')).default as any
    browser.hasBackend = true
    try {
      oidc.oidcSetTabSubject('y')
      expect(oidc.oidcTabBasename()).toBe('')
    } finally {
      browser.hasBackend = false
    }
  })
})
