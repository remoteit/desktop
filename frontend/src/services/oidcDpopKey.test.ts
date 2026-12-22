import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('./browser', () => ({ default: {}, leaveTo: vi.fn() }))
vi.mock('./chatPopout', () => ({ isChatPopout: false }))
vi.mock('../i18n', () => ({ default: { language: 'en' } }))

/* The DPoP key's lifecycle (oidc.ts, "four rules"). The desktop/mobile client requires DPoP, and every
   saved refresh token is bound to the ONE stored key, so: creation is atomic insert-if-absent, only a
   sign-in creates a key, a failure is never kept, nobody waits on the store forever, and retirement
   never takes a newer key. A request that can't be proven is never sent. oidc.ts keeps the key in
   module state, so every test loads it afresh. */

const TOKEN = 'https://login.test/token'
type Sent = { url: string; init?: RequestInit }

let oidc: typeof import('./oidc')
let ISSUER: string
let sent: Sent[]
let answer: (init?: RequestInit) => Response
let idb: ReturnType<typeof fakeIndexedDB>

const proofHeader = (s: Sent) => (s.init?.headers as Record<string, string>)?.DPoP
const proofX = (s: Sent): string =>
  JSON.parse(atob(proofHeader(s).split('.')[0].replace(/-/g, '+').replace(/_/g, '/'))).jwk.x
const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status })
const jwtWith = (claims: object) => ['e30', btoa(JSON.stringify(claims)).replace(/=+$/, ''), 'sig'].join('.')
const flowNonce = () => JSON.parse(window.sessionStorage.getItem('oidc.flow') || '{}').nonce
const tokens = () =>
  json({ refresh_token: 'r2', access_token: 'at', id_token: jwtWith({ sub: 'a', iss: ISSUER, nonce: flowNonce() }) })
const newPair = () =>
  crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']) as Promise<CryptoKeyPair>
const xOf = async (pair: CryptoKeyPair) => ((await crypto.subtle.exportKey('jwk', pair.publicKey)) as { x: string }).x
const storedX = async () => {
  const record = idb.data.get('dpop') as CryptoKeyPair | undefined
  return record ? xOf(record) : undefined
}

/** IndexedDB as the key store needs it, with the semantics the design leans on: values are read when a
 *  transaction RUNS, read-write transactions run one at a time, and a transaction completes once its
 *  last request has. `state` 'down' fails every open; 'stalled' leaves opens unanswered. */
function fakeIndexedDB() {
  const data = new Map<string, unknown>()
  let state: 'up' | 'down' | 'stalled' = 'up'
  let writes = Promise.resolve()
  const transaction = (_name: string, mode: IDBTransactionMode) => {
    const ops: (() => void)[] = []
    const tx: { oncomplete?: () => void; onerror?: () => void; onabort?: () => void; objectStore: () => unknown } = {
      objectStore: () => store,
    }
    const request = (run: () => unknown) => {
      const r: { result?: unknown; onsuccess?: () => void } = {}
      ops.push(() => {
        r.result = run()
        r.onsuccess?.()
      })
      return r
    }
    const store = {
      get: (key: string) => request(() => data.get(key)),
      put: (value: unknown, key: string) => request(() => (data.set(key, value), key)),
      delete: (key: string) => request(() => void data.delete(key)),
    }
    const run = async () => {
      await Promise.resolve()
      while (ops.length) {
        ops.shift()!()
        await Promise.resolve()
      }
      tx.oncomplete?.()
    }
    if (mode === 'readwrite') writes = writes.then(run)
    else void run()
    return tx
  }
  const db = { transaction, createObjectStore: () => undefined, close: () => undefined }
  const open = () => {
    const r: { result?: unknown; error?: Error; onsuccess?: () => void; onerror?: () => void } = {}
    const now = state
    if (now !== 'stalled')
      queueMicrotask(() => {
        if (now === 'down') {
          r.error = new Error('Connection to Indexed Database server lost')
          r.onerror?.()
        } else {
          r.result = db
          r.onsuccess?.()
        }
      })
    return r
  }
  return {
    data,
    set: (s: typeof state) => (state = s),
    install: () => vi.stubGlobal('indexedDB', { open }),
  }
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
const savedState = () => ({
  tokens: window.localStorage.getItem('oidc.tokens'),
  accounts: window.localStorage.getItem('oidc.accounts'),
})

const load = async () => {
  vi.resetModules()
  ISSUER = (await import('../constants')).OAUTH_ISSUER
  oidc = await import('./oidc')
  const browser = (await import('./browser')).default as { hasBackend?: boolean }
  browser.hasBackend = true
}

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  window.sessionStorage.clear()
  window.localStorage.clear()
  window.history.replaceState({}, '', '/')
  sent = []
  idb = fakeIndexedDB()
  idb.install()
  answer = init =>
    (init?.headers as Record<string, string>)?.DPoP ? tokens() : json({ error: 'invalid_dpop_proof' }, 400)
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

describe('DPoP key: a failure is never kept', () => {
  it('a sign-in while the store is down fails locally, spends nothing, and the next one works', async () => {
    idb.set('down')
    await load()

    await expect(signIn('c1')).rejects.toMatchObject({ code: 'keyStore' })
    expect(sent).toEqual([]) // the code was never sent, so never spent

    idb.set('up')
    expect(await signIn('c2')).toMatchObject({ sub: 'a' })
    expect(proofHeader(sent[0])).toBeTruthy()
    expect(proofX(sent[0])).toBe(await storedX())
  })

  it('does not keep a WebCrypto failure while creating the key', async () => {
    await load()
    const generate = crypto.subtle.generateKey.bind(crypto.subtle)
    vi.spyOn(crypto.subtle, 'generateKey')
      .mockRejectedValueOnce(new Error('busy'))
      .mockImplementation(generate as typeof crypto.subtle.generateKey)

    await expect(signIn('c1')).rejects.toMatchObject({ code: 'keyStore' })
    expect(sent).toEqual([])
    expect(await signIn('c2')).toMatchObject({ sub: 'a' })
    expect(proofX(sent[0])).toBe(await storedX())
  })
})

describe('DPoP key: saved sessions', () => {
  it('keeps a saved session while the store is down, and refreshes it with its ORIGINAL key once it answers', async () => {
    const original = await newPair()
    idb.data.set('dpop', original)
    const originalX = await xOf(original)
    // As Permitteer: the saved refresh token is bound to the original key; any other key is invalid_grant.
    answer = init => {
      if (!proofHeader({ url: TOKEN, init })) return json({ error: 'invalid_dpop_proof' }, 400)
      return proofX({ url: TOKEN, init }) === originalX
        ? tokens()
        : json({ error: 'invalid_grant', error_description: 'this refresh token is bound to a different key' }, 400)
    }
    signedIn()
    const before = savedState()
    idb.set('down')
    await load()

    await oidc.oidcResourceRequest('https://api.test', '/x').catch(() => undefined)
    expect(sent).toEqual([]) // nothing sent, proofless or otherwise
    expect(savedState()).toEqual(before)
    expect(oidc.oidcKeyStoreUnavailable()).toBe(true)

    idb.set('up')
    await oidc.oidcResourceRequest('https://api.test', '/x').catch(() => undefined)
    expect(sent[0].url).toBe(TOKEN)
    expect(proofX(sent[0])).toBe(originalX)
    expect(JSON.parse(window.localStorage.getItem('oidc.tokens') || '{}').refresh_token).toBe('r2')
    expect(oidc.oidcKeyStoreUnavailable()).toBe(false)
  })

  it('never mints a key to refresh with: a saved session whose key is gone ends without a request', async () => {
    signedIn()
    await load()

    await oidc.oidcResourceRequest('https://api.test', '/x').catch(() => undefined)
    expect(sent).toEqual([])
    expect(idb.data.has('dpop')).toBe(false) // no key made on the refresh path
    expect(window.localStorage.getItem('oidc.tokens')).toBeNull() // the dead session ended locally
  })
})

describe('DPoP key: a stalled store', () => {
  it('fails the request within the wait, keeps the session, and tries a fresh open once the stuck one is stale', async () => {
    const original = await newPair()
    idb.data.set('dpop', original)
    signedIn()
    const before = savedState()
    idb.set('stalled')
    await load()

    const started = Date.now()
    await oidc.oidcResourceRequest('https://api.test', '/x').catch(() => undefined)
    expect(Date.now() - started).toBeLessThan(9_000) // well inside the refresh lock's 10 s wait
    expect(sent).toEqual([])
    expect(savedState()).toEqual(before)

    idb.set('up')
    vi.advanceTimersByTime(31_000)
    await oidc.oidcResourceRequest('https://api.test', '/x').catch(() => undefined)
    expect(sent[0]?.url).toBe(TOKEN)
    expect(proofX(sent[0])).toBe(await xOf(original))
  }, 20_000)
})

describe('DPoP key: one key per store', () => {
  it('a sign-in that finds a key created meanwhile (another tab) uses it, and never overwrites it', async () => {
    await load()
    const foreign = await newPair()
    const generate = crypto.subtle.generateKey.bind(crypto.subtle)
    vi.spyOn(crypto.subtle, 'generateKey').mockImplementation((async (...args: unknown[]) => {
      const mine = await (generate as (...a: unknown[]) => Promise<CryptoKeyPair>)(...args)
      if (!idb.data.has('dpop')) idb.data.set('dpop', foreign) // the other tab commits first
      return mine
    }) as typeof crypto.subtle.generateKey)

    expect(await signIn('c1')).toMatchObject({ sub: 'a' })
    expect(idb.data.get('dpop')).toBe(foreign)
    expect(proofX(sent[0])).toBe(await xOf(foreign))
  })

  it('retiring the key on the last sign-out never takes a newer key another tab stored', async () => {
    await load()
    await signIn('c1')
    const pair = await newPair()
    const replaced = { privateKey: pair.privateKey, publicKey: pair.publicKey, x: await xOf(pair) }
    idb.data.set('dpop', replaced) // another tab's newer sign-in, stored as this code stores keys

    oidc.oidcClearLocal()
    await vi.waitFor(async () => expect(await storedX()).toBe(replaced.x))
    await new Promise(r => setTimeout(r, 20))
    expect(idb.data.get('dpop')).toBe(replaced)
  })

  it('retiring the key on the last sign-out deletes the key this renderer used', async () => {
    await load()
    await signIn('c1')
    expect(idb.data.has('dpop')).toBe(true)

    oidc.oidcClearLocal()
    await vi.waitFor(() => expect(idb.data.has('dpop')).toBe(false))
  })
})
