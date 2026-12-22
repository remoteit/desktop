import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('./browser', () => ({ default: {}, leaveTo: vi.fn() }))
vi.mock('./chatPopout', () => ({ isChatPopout: false }))
vi.mock('../i18n', () => ({ default: { language: 'en' } }))

/* The DPoP key when IndexedDB misbehaves. The desktop/mobile client requires DPoP, so a /token call
   without a proof is refused. A failed key load must not be remembered (the next call tries the
   store again), and must never cost a saved session: every saved refresh token is bound to the
   stored key. oidc.ts keeps the key in module state, so every test loads it afresh. */

const TOKEN = 'https://login.test/token'
type Sent = { url: string; init?: RequestInit }

let oidc: typeof import('./oidc')
let ISSUER: string
let sent: Sent[]
let storeDown: boolean
let storeStalled: boolean
let data: Map<string, unknown>
let answer: (init?: RequestInit) => Response

const proofHeader = (s: Sent) => (s.init?.headers as Record<string, string>)?.DPoP
const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status })
const jwtWith = (claims: object) => ['e30', btoa(JSON.stringify(claims)).replace(/=+$/, ''), 'sig'].join('.')
const flowNonce = () => JSON.parse(window.sessionStorage.getItem('oidc.flow') || '{}').nonce
const tokens = () =>
  json({ refresh_token: 'r2', access_token: 'at', id_token: jwtWith({ sub: 'a', iss: ISSUER, nonce: flowNonce() }) })
// What Permitteer answers a desktop-client /token call that carries no proof.
const needsProof = () => json({ error: 'invalid_dpop_proof', error_description: 'client requires DPoP' }, 400)

/** IndexedDB whose opens fail while `storeDown`, as a WebView's does after losing its IndexedDB server. */
const keyStore = () => {
  data = new Map()
  const request = (result?: unknown, fail = false) => {
    const r: { result?: unknown; error?: Error; onsuccess?: () => void; onerror?: () => void } = { result }
    if (fail) r.error = new Error('Connection to Indexed Database server lost')
    queueMicrotask(() => (fail ? r.onerror?.() : r.onsuccess?.()))
    return r
  }
  const transaction = () => {
    const tx: { oncomplete?: () => void; onerror?: () => void; onabort?: () => void; objectStore: () => unknown } = {
      objectStore: () => store,
    }
    const done = <R>(r: R) => (queueMicrotask(() => queueMicrotask(() => tx.oncomplete?.())), r)
    const store = {
      get: (key: string) => done(request(data.get(key))),
      put: (value: unknown, key: string) => (data.set(key, value), done(request(key))),
      delete: (key: string) => (data.delete(key), done(request())),
    }
    return tx
  }
  const db = { transaction, createObjectStore: () => undefined, close: () => undefined }
  vi.stubGlobal('indexedDB', { open: () => (storeStalled ? {} : request(db, storeDown)) })
}

/** Start a sign-in and land on its callback, then complete it. */
const signIn = async (code: string) => {
  await oidc.oidcStart()
  const flow = JSON.parse(window.sessionStorage.getItem('oidc.flow') || 'null')
  window.history.replaceState({}, '', `/?code=${code}&state=${flow.state}`)
  return oidc.oidcCompleteFromUrl()
}

const signedIn = () => {
  const saved = { refresh_token: 'r1', id_token: jwtWith({ sub: 'a', iss: ISSUER, email: 'a@x.test' }) }
  window.localStorage.setItem('oidc.tokens', JSON.stringify(saved))
  window.localStorage.setItem('oidc.accounts', JSON.stringify({ a: saved }))
}

const load = async () => {
  vi.resetModules()
  ISSUER = (await import('../constants')).OAUTH_ISSUER
  oidc = await import('./oidc')
  const browser = (await import('./browser')).default as { hasBackend?: boolean }
  browser.hasBackend = true
}

/** Let the boot-time key load (and its retries) finish. */
const settle = () =>
  vi.waitFor(() =>
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('no DPoP key this time'), expect.anything())
  )

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  window.sessionStorage.clear()
  window.localStorage.clear()
  window.history.replaceState({}, '', '/')
  sent = []
  storeDown = false
  storeStalled = false
  answer = init => ((init?.headers as Record<string, string>)?.DPoP ? tokens() : needsProof())
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal(
    'fetch',
    vi.fn((url: unknown, init?: RequestInit) => {
      const u = String(url)
      if (u.endsWith('/.well-known/openid-configuration'))
        return Promise.resolve(json({ authorization_endpoint: 'https://login.test/authorize', token_endpoint: TOKEN }))
      if (u.includes('/.well-known/') || u.startsWith('/serverTime')) return Promise.reject(new Error('offline'))
      sent.push({ url: u, init })
      return Promise.resolve(answer(init))
    })
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('DPoP key when IndexedDB fails', () => {
  it('does not remember a failed load: once the store answers, the next sign-in has a proof', async () => {
    storeDown = true
    keyStore()
    await load()
    await settle()

    await signIn('c1').catch(() => undefined)
    expect(proofHeader(sent[0])).toBeUndefined()

    storeDown = false
    expect(await signIn('c2')).toMatchObject({ sub: 'a' })
    expect(proofHeader(sent[sent.length - 1])).toBeTruthy()
  })

  it('keeps a saved session while the store is down, and refreshes it with its ORIGINAL key once the store answers', async () => {
    keyStore()
    const original = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
      'sign',
    ])) as CryptoKeyPair
    data.set('dpop', original)
    const originalX = ((await crypto.subtle.exportKey('jwk', original.publicKey)) as { x: string }).x
    const proofX = (s: Sent) =>
      JSON.parse(atob(proofHeader(s).split('.')[0].replace(/-/g, '+').replace(/_/g, '/'))).jwk.x
    // As Permitteer: the saved refresh token is bound to the original key; any other key is invalid_grant.
    answer = init => {
      const sentProof = proofHeader({ url: TOKEN, init })
      if (!sentProof) return needsProof()
      return proofX({ url: TOKEN, init }) === originalX
        ? tokens()
        : json({ error: 'invalid_grant', error_description: 'this refresh token is bound to a different key' }, 400)
    }
    storeDown = true
    signedIn()
    const before = {
      tokens: window.localStorage.getItem('oidc.tokens'),
      accounts: window.localStorage.getItem('oidc.accounts'),
    }
    await load()
    await settle()

    await oidc.oidcResourceRequest('https://api.test', '/x').catch(() => undefined)
    expect(proofHeader(sent[0])).toBeUndefined()
    expect(window.localStorage.getItem('oidc.tokens')).toBe(before.tokens)
    expect(window.localStorage.getItem('oidc.accounts')).toBe(before.accounts)

    storeDown = false
    sent = []
    await oidc.oidcResourceRequest('https://api.test', '/x').catch(() => undefined)
    expect(sent[0].url).toBe(TOKEN)
    expect(proofX(sent[0])).toBe(originalX)
    expect(JSON.parse(window.localStorage.getItem('oidc.tokens') || '{}').refresh_token).toBe('r2')
  })

  it('does not wait forever on a key store that never answers: the request goes on, and a later one gets the key', async () => {
    keyStore()
    storeDown = true
    signedIn()
    await load()
    await settle()

    storeStalled = true
    const started = Date.now()
    await oidc.oidcResourceRequest('https://api.test', '/x').catch(() => undefined)
    expect(sent[0]?.url).toBe(TOKEN)
    expect(proofHeader(sent[0])).toBeUndefined()
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(JSON.parse(window.localStorage.getItem('oidc.accounts') || '{}')).toHaveProperty('a')

    storeStalled = false
    storeDown = false
    sent = []
    await oidc.oidcResourceRequest('https://api.test', '/x').catch(() => undefined)
    expect(proofHeader(sent[0])).toBeTruthy()
  })

  it('does not remember a WebCrypto failure: the boot load fails, the sign-in after it gets a key', async () => {
    keyStore()
    const generate = crypto.subtle.generateKey.bind(crypto.subtle)
    vi.spyOn(crypto.subtle, 'generateKey')
      .mockRejectedValueOnce(new Error('busy'))
      .mockImplementation(generate as typeof crypto.subtle.generateKey)
    await load()
    await settle()

    expect(await signIn('c1')).toMatchObject({ sub: 'a' })
    expect(proofHeader(sent[0])).toBeTruthy()
    expect(data.get('dpop')).toBeTruthy()
  })
})
