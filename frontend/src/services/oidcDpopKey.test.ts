import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('./browser', () => ({ default: {}, leaveTo: vi.fn() }))
vi.mock('./chatPopout', () => ({ isChatPopout: false }))
vi.mock('../i18n', () => ({ default: { language: 'en' } }))

/* The DPoP key when IndexedDB misbehaves. The desktop/mobile client requires DPoP, so a /token call
   without a proof is refused: a run that can't get a key can't sign in at all. oidc.ts keeps the key
   in module state, so every test loads it afresh with its own key store. */

const TOKEN = 'https://login.test/token'
type Sent = { url: string; init?: RequestInit }

let oidc: typeof import('./oidc')
let ISSUER: string
let sent: Sent[]
let opens: number
let failOpens: number
let data: Map<string, unknown>

const proofHeader = (s: Sent) => (s.init?.headers as Record<string, string>)?.DPoP
const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status })
const jwtWith = (claims: object) => ['e30', btoa(JSON.stringify(claims)).replace(/=+$/, ''), 'sig'].join('.')

/** IndexedDB whose first `failOpens` opens fail, as a WebView's does after losing its IndexedDB server. */
const keyStore = () => {
  data = new Map()
  const request = (result?: unknown, fail = false) => {
    const r: { result?: unknown; error?: Error; onsuccess?: () => void; onerror?: () => void } = { result }
    if (fail) r.error = new Error('Connection to Indexed Database server lost')
    queueMicrotask(() => (fail ? r.onerror?.() : r.onsuccess?.()))
    return r
  }
  const store = {
    get: (key: string) => request(data.get(key)),
    put: (value: unknown, key: string) => (data.set(key, value), request(key)),
    delete: (key: string) => (data.delete(key), request()),
  }
  const db = { transaction: () => ({ objectStore: () => store }), createObjectStore: () => store }
  vi.stubGlobal('indexedDB', { open: () => request(db, ++opens <= failOpens) })
}

/** Start a sign-in and land on its callback, then complete it. */
const signIn = async (code: string) => {
  await oidc.oidcStart()
  const flow = JSON.parse(window.sessionStorage.getItem('oidc.flow') || 'null')
  window.history.replaceState({}, '', `/?code=${code}&state=${flow.state}`)
  return oidc.oidcCompleteFromUrl()
}

const load = async () => {
  vi.resetModules()
  oidc = await import('./oidc')
  const browser = (await import('./browser')).default as { hasBackend?: boolean }
  browser.hasBackend = true
  ISSUER = (await import('../constants')).OAUTH_ISSUER
}

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  window.sessionStorage.clear()
  window.localStorage.clear()
  window.history.replaceState({}, '', '/')
  sent = []
  opens = 0
  failOpens = 0
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubGlobal(
    'fetch',
    vi.fn((url: unknown, init?: RequestInit) => {
      const u = String(url)
      if (u.endsWith('/.well-known/openid-configuration'))
        return Promise.resolve(json({ authorization_endpoint: 'https://login.test/authorize', token_endpoint: TOKEN }))
      if (u.includes('/.well-known/') || u.startsWith('/serverTime')) return Promise.reject(new Error('offline'))
      sent.push({ url: u, init })
      const nonce = JSON.parse(window.sessionStorage.getItem('oidc.flow') || '{}').nonce
      return Promise.resolve(
        json({ refresh_token: 'r1', access_token: 'at', id_token: jwtWith({ sub: 'a', iss: ISSUER, nonce }) })
      )
    })
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('DPoP key when IndexedDB fails', () => {
  it('signs in with a proof when IndexedDB recovers on the second try, and stores the key', async () => {
    failOpens = 1
    keyStore()
    await load()

    expect(await signIn('c1')).toMatchObject({ sub: 'a' })
    expect(proofHeader(sent[0])).toBeTruthy()
    expect(data.get('dpop')).toBeTruthy()
  })

  it('signs in with an in-memory key when IndexedDB keeps failing', async () => {
    failOpens = Infinity
    keyStore()
    await load()

    expect(await signIn('c1')).toMatchObject({ sub: 'a' })
    expect(proofHeader(sent[0])).toBeTruthy()
    expect(data.has('dpop')).toBe(false)
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('in-memory key for this run'))
  })

  it('keeps one key for the run once it falls back, so its proofs stay consistent', async () => {
    failOpens = Infinity
    keyStore()
    await load()

    await signIn('c1')
    await signIn('c2')
    const header = (s: Sent) => proofHeader(s).split('.')[0]
    expect(header(sent[1])).toBe(header(sent[0]))
  })

  it('does not keep a WebCrypto failure: the boot attempt fails, the sign-in after it gets a key', async () => {
    keyStore()
    const generate = crypto.subtle.generateKey.bind(crypto.subtle)
    // The boot-time attempt: both stored-key tries and the in-memory fallback fail.
    vi.spyOn(crypto.subtle, 'generateKey')
      .mockRejectedValueOnce(new Error('busy'))
      .mockRejectedValueOnce(new Error('busy'))
      .mockRejectedValueOnce(new Error('busy'))
      .mockImplementation(generate as typeof crypto.subtle.generateKey)
    await load()
    await vi.waitFor(() =>
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('WebCrypto failed'), expect.anything())
    )

    expect(await signIn('c1')).toMatchObject({ sub: 'a' })
    expect(proofHeader(sent[0])).toBeTruthy()
    expect(data.get('dpop')).toBeTruthy()
  })
})
