import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/* REFRESH-TOKEN ROTATION ACROSS TABS. Every tab of a browser shares one storage, and a refresh token is single-use: a
   spent one redeemed again makes the sign-in service end that account's whole sign-in. These tests run several tabs —
   each its own instance of the module, on the one storage and one set of Web Locks — against a sign-in service that
   does exactly that, and hold every test to one rule: no spent refresh token is ever redeemed, and none is left stored
   where a later refresh would read it. A tab still running the bundle before the per-account registry
   (oidcBefore.fixture) takes part as such tabs do until they reload. */

vi.mock('./browser', () => ({ default: {}, leaveTo: vi.fn(), windowOpen: vi.fn() }))
vi.mock('./chatPopout', () => ({ isChatPopout: false }))
vi.mock('../i18n', () => ({ default: { language: 'en' } }))

import { OAUTH_ISSUER } from '../constants'

const b64u = (value: object) => btoa(JSON.stringify(value)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
const jwt = (claims: object) => `e30.${b64u(claims)}.sig`
const idToken = (sub: string) => jwt({ sub, iss: OAUTH_ISSUER, email: `${sub}@x.test` })

/** A sign-in service with rotating, single-use refresh tokens: a spent token redeemed again ends its account's sign-in. */
class SignInService {
  private families = new Map<string, { sub: string; current?: string; n: number; ended: boolean }>()
  private byToken = new Map<string, string>()
  /** Every spent token redeemed again: each one ended a sign-in. */
  reused: string[] = []
  /** Refresh requests that reached the service and have not been answered yet. */
  pending = 0
  private held: Promise<void> | undefined

  signIn(sub: string) {
    const family = { sub, current: `${sub}.rt0`, n: 0, ended: false }
    this.families.set(sub, family)
    this.byToken.set(family.current!, sub)
    return { refresh_token: family.current!, id_token: idToken(sub) }
  }
  current(sub: string) {
    const family = this.families.get(sub)
    return family && !family.ended ? family.current : undefined
  }
  ended(sub: string) {
    return !!this.families.get(sub)?.ended
  }
  /** Holds every answer until the returned function is called; requests still arrive, and are decided, as they come. */
  hold(): () => void {
    let release = () => {}
    this.held = new Promise(resolve => (release = resolve))
    return () => {
      this.held = undefined
      release()
    }
  }

  async token(params: URLSearchParams): Promise<Response> {
    const presented = params.get('refresh_token') || ''
    const sub = this.byToken.get(presented)
    const family = sub ? this.families.get(sub) : undefined
    let answer: { status: number; body: object }
    if (!family || family.ended) answer = { status: 400, body: { error: 'invalid_grant', error_description: 'ended' } }
    else if (presented !== family.current) {
      this.reused.push(presented)
      family.ended = true
      answer = { status: 400, body: { error: 'invalid_grant', error_description: 'reuse detected' } }
    } else {
      family.n++
      family.current = `${family.sub}.rt${family.n}`
      this.byToken.set(family.current, family.sub)
      answer = {
        status: 200,
        body: {
          access_token: jwt({ sub: family.sub, exp: Math.floor(Date.now() / 1000) + 300 }),
          refresh_token: family.current,
          id_token: idToken(family.sub),
          token_type: 'Bearer',
        },
      }
    }
    this.pending++
    await this.held
    this.pending--
    return new Response(JSON.stringify(answer.body), { status: answer.status })
  }
}

/** Web Locks shared by every tab: one holder per name, waiters in turn. */
function installLocks() {
  const tails = new Map<string, Promise<void>>()
  const locks = {
    request: async (name: string, _options: unknown, run: () => Promise<unknown>) => {
      const before = tails.get(name) ?? Promise.resolve()
      let done = () => {}
      const mine = new Promise<void>(resolve => (done = resolve))
      tails.set(
        name,
        before.then(() => mine)
      )
      await before
      try {
        return await run()
      } finally {
        done()
      }
    },
  }
  Object.defineProperty(navigator, 'locks', { value: locks, configurable: true })
}
const removeLocks = () => Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true })

let service: SignInService

type Current = typeof import('./oidc')
type Before = typeof import('./oidcBefore.fixture')
/** A tab on this bundle. */
async function tab(): Promise<Current> {
  vi.resetModules()
  return import('./oidc')
}
/** A tab still running the bundle before this one. */
async function tabBefore(): Promise<Before> {
  vi.resetModules()
  return import('./oidcBefore.fixture')
}

/** Storage as the bundle before this one left it: `active`'s set in the token store, every set in the one blob. */
function signedInBefore(subs: string[], active: string) {
  const sets = Object.fromEntries(subs.map(sub => [sub, service.signIn(sub)]))
  localStorage.setItem('oidc.tokens', JSON.stringify(sets[active]))
  localStorage.setItem(
    'oidc.accounts',
    JSON.stringify(
      Object.fromEntries(subs.map(sub => [sub, { ...sets[sub], email: `${sub}@x.test`, declaration: 'd' }]))
    )
  )
  localStorage.setItem('oidc.issuer', OAUTH_ISSUER)
}

/** Every refresh token stored where a tab of either bundle would redeem it, by subject. */
function storedTokens(): { where: string; sub: string; token: string }[] {
  const found: { where: string; sub: string; token: string }[] = []
  const add = (where: string, sub: string | undefined, token: unknown) =>
    sub && typeof token === 'string' && found.push({ where, sub, token })
  const active = JSON.parse(localStorage.getItem('oidc.tokens') || 'null')
  if (active?.id_token) add('oidc.tokens', JSON.parse(atob(active.id_token.split('.')[1])).sub, active.refresh_token)
  for (const [sub, entry] of Object.entries<any>(JSON.parse(localStorage.getItem('oidc.accounts') || '{}')))
    add('oidc.accounts', sub, entry.refresh_token)
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!
    if (key.startsWith('oidc.account:'))
      add(key, key.slice('oidc.account:'.length), JSON.parse(localStorage.getItem(key)!).refresh_token)
  }
  return found
}

/** The rule every test ends on: nothing spent was redeemed, and nothing spent is stored. */
function noSpentToken() {
  expect(service.reused).toEqual([])
  for (const { where, sub, token } of storedTokens())
    expect({ where, token }).toEqual({ where, token: service.current(sub) })
}

const subOf = (token: string) => (token ? JSON.parse(atob(token.split('.')[1])).sub : '')

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  service = new SignInService()
  installLocks()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown, init?: RequestInit) => {
      const u = String(url)
      if (u.endsWith('/.well-known/openid-configuration'))
        return new Response(
          JSON.stringify({
            authorization_endpoint: `${OAUTH_ISSUER}/authorize`,
            token_endpoint: `${OAUTH_ISSUER}/token`,
          })
        )
      if (u === `${OAUTH_ISSUER}/token`) return service.token(new URLSearchParams(String(init?.body)))
      if (u === `${OAUTH_ISSUER}/revoke`) return new Response(null, { status: 200 })
      throw new Error('offline')
    })
  )
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the registry moves to one key per account', () => {
  it('reads the accounts the bundle before left, and a refresh files every account under its own key', async () => {
    signedInBefore(['x', 'y'], 'x')
    const a = await tab()
    expect(a.oidcAccounts().map(account => account.sub)).toEqual(['x', 'y'])
    expect(subOf(await a.oidcAccessToken())).toBe('x')
    expect(JSON.parse(localStorage.getItem('oidc.account:x')!).refresh_token).toBe(service.current('x'))
    expect(JSON.parse(localStorage.getItem('oidc.account:y')!).refresh_token).toBe(service.current('y'))
    expect(a.oidcIsSavedAccount('y')).toBe(true)
    noSpentToken()
  })

  it('leaves no token in the keys the bundle before used: each is in one place only', async () => {
    signedInBefore(['x', 'y'], 'x')
    const a = await tab()
    await a.oidcTakeLegacy()
    expect(localStorage.getItem('oidc.tokens')).toBeNull()
    expect(Object.values(JSON.parse(localStorage.getItem('oidc.accounts')!)).some((e: any) => e.refresh_token)).toBe(
      false
    )
    expect(JSON.parse(localStorage.getItem('oidc.default') ?? 'null')?.sub).toBe('x')
    noSpentToken()
  })
})

describe('tabs refreshing at once', () => {
  it('two tabs on the same account: the second redeems the successor the first saved', async () => {
    signedInBefore(['x'], 'x')
    const [a, b] = [await tab(), await tab()]
    const release = service.hold()
    const first = a.oidcAccessToken()
    const second = b.oidcAccessToken()
    await vi.waitFor(() => expect(service.pending).toBe(1))
    release()
    expect((await Promise.all([first, second])).map(subOf)).toEqual(['x', 'x'])
    noSpentToken()
  })

  it('two tabs on two accounts, with no Web Locks to order them: each account keeps its own successor', async () => {
    removeLocks()
    signedInBefore(['x', 'y'], 'x')
    const [a, b] = [await tab(), await tab()]
    const release = service.hold()
    const forX = a.oidcAccessToken()
    await vi.waitFor(() => expect(service.pending).toBe(1))
    expect(b.oidcActivateAccount('y')).toBe(true)
    const forY = b.oidcAccessToken()
    await vi.waitFor(() => expect(service.pending).toBe(2))
    release()
    await Promise.all([forX, forY])
    noSpentToken()
    // Both accounts go on working: each one's next refresh redeems what was saved for it.
    const c = await tab()
    expect(subOf(await c.oidcAccessToken())).toBe('y')
    expect(c.oidcActivateAccount('x')).toBe(true)
    expect(subOf(await c.oidcAccessToken())).toBe('x')
    noSpentToken()
  })

  it('a rotation that lands after another tab switched accounts is saved onto its own account', async () => {
    signedInBefore(['x', 'y'], 'x')
    const [a, b] = [await tab(), await tab()]
    const release = service.hold()
    const forX = a.oidcAccessToken()
    await vi.waitFor(() => expect(service.pending).toBe(1))
    expect(b.oidcActivateAccount('y')).toBe(true)
    release()
    // The account asked for is no longer the active one: nothing is handed out for it.
    expect(await forX).toBe('')
    noSpentToken()
    const c = await tab()
    expect(c.oidcActivateAccount('x')).toBe(true)
    expect(subOf(await c.oidcAccessToken())).toBe('x')
    noSpentToken()
  })

  it('a rotation that lands after its account was signed out does not bring the account back', async () => {
    signedInBefore(['x', 'y'], 'x')
    const [a, b] = [await tab(), await tab()]
    const release = service.hold()
    const forX = a.oidcAccessToken()
    await vi.waitFor(() => expect(service.pending).toBe(1))
    b.oidcClearLocal('x')
    release()
    expect(await forX).toBe('')
    expect(storedTokens().filter(t => t.sub === 'x')).toEqual([])
    expect((await tab()).oidcAccounts().map(account => account.sub)).toEqual(['y'])
    noSpentToken()
  })
})

describe('beside a tab still on the bundle before this one', () => {
  it('this tab redeems the successor the older tab saved before it was taken in', async () => {
    signedInBefore(['x'], 'x')
    const [now, before] = [await tab(), await tabBefore()]
    expect(subOf(await before.oidcAccessToken())).toBe('x')
    expect(subOf(await now.oidcAccessToken())).toBe('x')
    noSpentToken()
  })

  it('once this one has taken its tokens in, the older tab stops, signed out: it never redeems one', async () => {
    signedInBefore(['x'], 'x')
    const [now, before] = [await tab(), await tabBefore()]
    await now.oidcTakeLegacy()
    expect(await before.oidcAccessToken()).toBe('')
    expect(before.oidcSignedIn()).toBe(false)
    expect(subOf(await now.oidcAccessToken())).toBe('x')
    noSpentToken()
  })

  it('both at once, ordered by the one lock name they share', async () => {
    signedInBefore(['x'], 'x')
    const [now, before] = [await tab(), await tabBefore()]
    const release = service.hold()
    const fromBefore = before.oidcAccessToken()
    await vi.waitFor(() => expect(service.pending).toBe(1))
    const fromNow = now.oidcAccessToken()
    release()
    expect((await Promise.all([fromBefore, fromNow])).map(subOf)).toEqual(['x', 'x'])
    noSpentToken()
  })

  it('the older tab signing out after that leaves the blob not empty, so it keeps the browser’s DPoP key', async () => {
    signedInBefore(['x', 'y'], 'x')
    const [now, before] = [await tab(), await tabBefore()]
    await now.oidcTakeLegacy()
    before.oidcClearLocal()
    // The bundle before deletes the DPoP key — every account's sign-in with it — only when its blob is empty.
    expect(Object.keys(JSON.parse(localStorage.getItem('oidc.accounts')!)).length).toBeGreaterThan(0)
    expect((await tab()).oidcAccounts().map(account => account.sub)).toEqual(['x', 'y'])
  })

  it('an account the older tab signs in afresh is taken in, and becomes the default', async () => {
    signedInBefore(['x'], 'x')
    const now = await tab()
    await now.oidcTakeLegacy()
    // As the bundle before files a sign-in: the active set, and the blob beside the marker.
    const z = service.signIn('z')
    localStorage.setItem('oidc.tokens', JSON.stringify(z))
    const blob = JSON.parse(localStorage.getItem('oidc.accounts')!)
    localStorage.setItem('oidc.accounts', JSON.stringify({ ...blob, z: { ...z, email: 'z@x.test' } }))
    const later = await tab()
    await later.oidcTakeLegacy()
    expect(later.oidcAccounts().map(account => account.sub)).toEqual(['z', 'x']) // this tab's — a new tab takes the default — first
    expect(JSON.parse(localStorage.getItem('oidc.default') ?? 'null')?.sub).toBe('z')
    expect(subOf(await later.oidcAccessToken())).toBe('z')
    noSpentToken()
  })

  it('an account the older tab signed out before this one took it in stays signed out here', async () => {
    signedInBefore(['x', 'y'], 'x')
    const before = await tabBefore()
    before.oidcClearLocal()
    const later = await tab()
    expect(later.oidcAccounts().map(account => account.sub)).toEqual(['y'])
    expect(later.oidcIsSavedAccount('x')).toBe(false)
    noSpentToken()
  })
})

/* Each tab is bound to one account (services/oidc, "the account this tab is"): what another tab does to the browser's
   default never changes who this tab acts as. Each tab here has a sessionStorage of its own, as browser tabs do. */
describe('a tab keeps its own account', () => {
  const sessions = new Map<object, Record<string, string>>()
  /** Runs `act` as the tab whose sessionStorage is `session`. */
  const as = async <T>(session: Record<string, string>, act: () => T | Promise<T>): Promise<T> => {
    sessionStorage.clear()
    for (const [k, v] of Object.entries(session)) sessionStorage.setItem(k, v)
    try {
      return await act()
    } finally {
      for (const k of Object.keys(session)) delete session[k]
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i)!
        session[k] = sessionStorage.getItem(k)!
      }
    }
  }
  afterEach(() => sessions.clear())

  it('acts as its account after another tab switches the browser to someone else', async () => {
    signedInBefore(['x', 'y'], 'x')
    const [a, b] = [await tab(), await tab()]
    const [sa, sb] = [{}, {}]
    expect(subOf(await as(sa, () => a.oidcAccessToken()))).toBe('x')
    await as(sb, () => b.oidcActivateAccount('y'))
    a.invalidateOidcToken()
    expect(subOf(await as(sa, () => a.oidcAccessToken()))).toBe('x')
    expect(await as(sa, () => a.oidcClaims()?.sub)).toBe('x')
    expect(await as(sa, () => a.oidcAccounts().find(account => account.active)?.sub)).toBe('x')
    noSpentToken()
  })

  it('signs out its own account, not the one another tab switched to', async () => {
    signedInBefore(['x', 'y'], 'x')
    const [a, b] = [await tab(), await tab()]
    const [sa, sb] = [{}, {}]
    await as(sa, () => a.oidcAccessToken())
    await as(sb, () => b.oidcActivateAccount('y'))
    const ended: string[] = []
    vi.mocked(fetch).mockImplementation(async (url: unknown, init?: RequestInit) => {
      if (String(url) === `${OAUTH_ISSUER}/session/end`) ended.push(JSON.parse(String(init?.body)).id_token_hint)
      return new Response(null, { status: 204 })
    })
    await as(sa, async () => {
      const mine = a.oidcClaims()?.sub
      await a.oidcEndSession(mine)
      a.oidcClearLocal(mine)
    })
    expect(ended.map(subOf)).toEqual(['x'])
    expect(await as(sb, () => b.oidcClaims()?.sub)).toBe('y')
    expect((await tab()).oidcAccounts().map(account => account.sub)).toEqual(['y'])
  })

  it('says its account is gone when another tab signs it out, and sends nothing as anyone', async () => {
    signedInBefore(['x', 'y'], 'x')
    const [a, b] = [await tab(), await tab()]
    const [sa, sb] = [{}, {}]
    await as(sa, () => a.oidcAccessToken())
    await as(sb, () => b.oidcClearLocal('x'))
    await as(sa, () => window.dispatchEvent(new StorageEvent('storage', { key: 'oidc.account:x' })))
    expect(await as(sa, () => a.oidcTabAccountGone())).toBe('x@x.test')
    expect(await as(sa, () => a.oidcSignedIn())).toBe(false)
    expect(await as(sa, () => a.oidcAccessToken())).toBe('')
  })

  it('a new tab takes the browser’s default, and keeps it when the default moves', async () => {
    signedInBefore(['x', 'y'], 'y')
    const [a, b] = [await tab(), await tab()]
    const [sa, sb] = [{}, {}]
    expect(await as(sa, () => a.oidcClaims()?.sub)).toBe('y')
    await as(sb, () => b.oidcActivateAccount('x'))
    expect(await as(sa, () => a.oidcClaims()?.sub)).toBe('y')
    expect(await as({}, async () => (await tab()).oidcClaims()?.sub)).toBe('x')
  })
})

describe('what an account is called and looks like', () => {
  const tokenKeys = () =>
    Object.fromEntries(
      Object.keys(localStorage)
        .filter(k => k === 'oidc.tokens' || k === 'oidc.accounts' || k.startsWith('oidc.account:'))
        .map(k => [k, localStorage.getItem(k)])
    )

  it('a picture or the browser’s accounts written leave every token key as it was', async () => {
    signedInBefore(['x', 'y'], 'x')
    const a = await tab()
    await a.oidcAccessToken()
    const before = tokenKeys()
    a.oidcSetPicture('https://login.example/avatar/x?v=2')
    expect(tokenKeys()).toEqual(before)
    expect(a.oidcAccounts().find(account => account.sub === 'x')?.picture).toBe('https://login.example/avatar/x?v=2')
    noSpentToken()
  })

  it('its own sign-in ended here: whoever listens hears it once every copy is gone', async () => {
    signedInBefore(['x'], 'x')
    const a = await tab()
    await a.oidcAccessToken()
    const heard: (string | undefined)[] = []
    a.oidcSubscribe(() => heard.push(a.oidcTabAccountGone()))
    a.oidcClearLocal('x')
    expect(heard.at(-1)).toBe('x@x.test')
  })
})

describe('taking in what the bundle before left', () => {
  it('a set whose copy the storage refused stays where it was, read there, and is taken in later', async () => {
    signedInBefore(['x', 'y'], 'x')
    const a = await tab()
    const setItem = Storage.prototype.setItem
    const full = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(function (this: Storage, k: string, v: string) {
        if (k === 'oidc.account:y') throw new DOMException('full', 'QuotaExceededError')
        return setItem.call(this, k, v)
      })
    await a.oidcTakeLegacy()
    full.mockRestore()
    expect(JSON.parse(localStorage.getItem('oidc.accounts')!).y.refresh_token).toBe(service.current('y'))
    expect(a.oidcIsSavedAccount('y')).toBe(true)
    await a.oidcTakeLegacy()
    expect(JSON.parse(localStorage.getItem('oidc.account:y')!).refresh_token).toBe(service.current('y'))
    expect(JSON.parse(localStorage.getItem('oidc.accounts')!).y).toBeUndefined()
    noSpentToken()
  })

  it('a new tab takes an older tab’s newer sign-in as the default even before it is taken in', async () => {
    signedInBefore(['x'], 'x')
    await (await tab()).oidcTakeLegacy()
    // A tab of the bundle before signs z in afterwards: its active set.
    localStorage.setItem('oidc.tokens', JSON.stringify(service.signIn('z')))
    expect((await tab()).oidcTabSubject()).toBe('z')
  })
})

describe('a refresh whose tokens cannot be stored', () => {
  it('a token left in the old keys because its copy was refused is not redeemed from there', async () => {
    signedInBefore(['x', 'y'], 'y')
    const a = await tab()
    const setItem = Storage.prototype.setItem
    const full = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(function (this: Storage, k: string, v: string) {
        if (k === 'oidc.account:y') throw new DOMException('full', 'QuotaExceededError')
        return setItem.call(this, k, v)
      })
    try {
      expect(await a.oidcAccessToken()).toBe('')
    } finally {
      full.mockRestore()
    }
    expect(service.current('y')).toBe('y.rt0') // never sent
    noSpentToken()
  })

  it('a successor the storage refuses signs the account out here rather than leave the spent token stored', async () => {
    signedInBefore(['x'], 'x')
    const a = await tab()
    await a.oidcTakeLegacy()
    const setItem = Storage.prototype.setItem
    const full = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(function (this: Storage, k: string, v: string) {
        if (k === 'oidc.account:x') throw new DOMException('full', 'QuotaExceededError')
        return setItem.call(this, k, v)
      })
    try {
      expect(await a.oidcAccessToken()).toBe('')
    } finally {
      full.mockRestore()
    }
    expect(storedTokens().filter(t => t.sub === 'x')).toEqual([])
    expect(service.reused).toEqual([])
  })
})

describe('the default chosen while an older tab’s sign-in waits to be taken in', () => {
  it('stands when that sign-in is taken in', async () => {
    signedInBefore(['x', 'z'], 'x')
    const [a, b] = [await tab(), await tab()]
    b.oidcActivateAccount('z') // chosen here, with x's set from the older tab still in the old keys
    await a.oidcTakeLegacy()
    expect(JSON.parse(localStorage.getItem('oidc.default')!).sub).toBe('z')
  })
})

describe('a token is in one place only', () => {
  it('taken in, it leaves the old keys even when the default cannot be written', async () => {
    signedInBefore(['x'], 'x')
    const a = await tab()
    const setItem = Storage.prototype.setItem
    const full = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(function (this: Storage, k: string, v: string) {
        if (k === 'oidc.default') throw new DOMException('full', 'QuotaExceededError')
        return setItem.call(this, k, v)
      })
    try {
      await a.oidcTakeLegacy()
    } finally {
      full.mockRestore()
    }
    expect(localStorage.getItem('oidc.tokens')).toBeNull()
    expect(
      storedTokens()
        .filter(t => t.sub === 'x')
        .map(t => t.where)
    ).toEqual(['oidc.account:x'])
  })
})
