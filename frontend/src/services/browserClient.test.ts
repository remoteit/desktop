import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'

const { handoff, disable, decommission } = vi.hoisted(() => ({
  handoff: vi.fn(),
  disable: vi.fn(),
  decommission: vi.fn(),
}))
vi.mock('./browserGateway', () => ({ handoff }))
vi.mock('./deviceDisable', () => ({ graphQLDisableDevices: disable, graphQLDecommissionDevices: decommission }))
// The account this tab is (services/oidc): none for the tests of the shared client, as a page with no account.
// `session` is which sign-in of it (services/oidc oidcSessionKey): every tab of one sign-in shares it. A page is signed
// in unless a test says otherwise: a client is handed a code only for a live sign-in.
const SIGNED_IN = 'p s1'
const { tab } = vi.hoisted(() => ({
  tab: { sub: undefined as string | undefined, session: 'p s1' as string | undefined },
}))
vi.mock('./oidc', () => ({
  oidcTabSubject: () => tab.sub,
  oidcSessionKey: () => tab.session,
  oidcAccountKey: (sub: string) => `key-${sub}`,
}))

import {
  browserClientSignOutDone,
  browserClientUsed,
  clientChannel,
  clientOrigin,
  forgetBrowserClient,
  resetBrowserClient,
} from './browserClient'

afterEach(() => {
  tab.session = SIGNED_IN
})

// The portal's frame of the shared client (connectd web/client.html), played here: what it says to the page.
const frameSays = (data: unknown) => {
  const frame = document.querySelector('iframe')!
  window.dispatchEvent(new MessageEvent('message', { origin: clientOrigin(), source: frame.contentWindow, data }))
}
const tick = () => new Promise(r => setTimeout(r, 0))

describe('clientChannel', () => {
  it('a frame loaded again — a newer client published — connects anew, its port the channel from then on', async () => {
    const first = new MessageChannel().port1
    const pending = clientChannel()
    frameSays({ type: 'port', port: first })
    expect(await pending).toBe(first)

    // The old client told its frame to reload: the frame says client-ready again, is connected, and hands a new port.
    const frame = document.querySelector('iframe')!
    const post = vi.spyOn(frame.contentWindow!, 'postMessage')
    frameSays({ type: 'client-ready' })
    expect(post).toHaveBeenCalledWith({ type: 'connect' }, clientOrigin())
    const second = new MessageChannel().port1
    frameSays({ type: 'port', port: second })
    expect(await clientChannel()).toBe(second)
  })

  it('a client asking for a handoff again — its device deleted, say — is given a new code each time', async () => {
    handoff.mockResolvedValueOnce({ code: 'CODE-1', presence: [], reflector: 'wss://r' })
    handoff.mockResolvedValueOnce({ code: 'CODE-2', presence: [], reflector: 'wss://r' })
    const post = vi.spyOn(document.querySelector('iframe')!.contentWindow!, 'postMessage')
    frameSays({ type: 'state', state: 'needs-handoff' })
    await tick()
    frameSays({ type: 'state', state: 'needs-handoff' })
    await tick()
    const codes = post.mock.calls.filter(([m]) => (m as any)?.type === 'handoff').map(([m]) => (m as any).handoff.code)
    expect(codes).toEqual(['CODE-1', 'CODE-2'])
  })

  it('what another origin or another frame says is not the client', async () => {
    const channel = await clientChannel()
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'https://evil.example',
        data: { type: 'port', port: new MessageChannel().port1 },
      })
    )
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: clientOrigin(),
        source: window,
        data: { type: 'port', port: new MessageChannel().port1 },
      })
    )
    expect(await clientChannel()).toBe(channel)
  })
})

// The client's end of the portal's channel, answering 'forget' as connectd web/client-worker.js does.
const UID = '90:00:00:00:00:02:EC:52'
const settle = () => new Promise(r => setTimeout(r, 20))
const connectClient = async (uid: string | null = UID) => {
  const ch = new MessageChannel()
  const asked: any[] = []
  ch.port2.onmessage = m => {
    asked.push(m.data)
    if (m.data?.type === 'forget') ch.port2.postMessage({ type: 'forgotten', id: m.data.id, uid })
  }
  frameSays({ type: 'port', port: ch.port1 })
  await clientChannel()
  return asked
}

describe('forgetting this browser’s client', () => {
  it('asks the client to forget itself and hears the UID it was', async () => {
    const asked = await connectClient()
    expect(await forgetBrowserClient()).toBe(UID)
    expect(asked.map(m => m.type)).toEqual(['forget'])
  })

  it('a client that does not answer is not waited on past the bound', async () => {
    const ch = new MessageChannel()
    frameSays({ type: 'port', port: ch.port1 })
    await clientChannel()
    expect(await forgetBrowserClient(30)).toBeNull()
  })

  it('a reset removes its device as the person — disabled, then decommissioned — and the frame stays for the new one', async () => {
    disable.mockResolvedValueOnce({ data: { data: { disableDevices: true } } })
    decommission.mockResolvedValueOnce({ data: { data: { decommissionDevices: true } } })
    await connectClient()
    await resetBrowserClient()
    expect(disable).toHaveBeenCalledWith([UID])
    expect(decommission).toHaveBeenCalledWith([UID])
    expect(document.querySelector('iframe')).not.toBeNull()
    expect(browserClientUsed()).toBe(true) // the new client is forgotten at sign-out too
  })

  it('a device graphql would not disable is left to its expiry, not decommissioned', async () => {
    disable.mockReset().mockResolvedValueOnce('ERROR')
    decommission.mockReset()
    await connectClient()
    await resetBrowserClient()
    expect(decommission).not.toHaveBeenCalled()
  })

  it('signing out: no code for a client that asks meanwhile, the frame gone, and the next client of this page handed off again', async () => {
    disable.mockResolvedValue({ data: { data: { disableDevices: true } } })
    decommission.mockResolvedValue({ data: { data: { decommissionDevices: true } } })
    handoff.mockReset().mockResolvedValue({ code: 'CODE', presence: [], reflector: 'wss://r' })
    await connectClient()
    const signingOut = resetBrowserClient({ signingOut: true })
    frameSays({ type: 'state', state: 'needs-handoff' }) // the forgotten client's next worker, asking
    await signingOut
    await settle()
    expect(handoff).not.toHaveBeenCalled()
    expect(document.querySelector('iframe')).toBeNull()
    expect(browserClientUsed()).toBe(false)

    // The sign-out done (models/auth signedOut), the next person signs in on this page and opens a terminal: a frame of
    // its own, handed a code when it asks.
    browserClientSignOutDone()
    tab.session = 'q s1'
    const opening = clientChannel()
    frameSays({ type: 'state', state: 'needs-handoff' })
    await settle()
    expect(handoff).toHaveBeenCalledTimes(1)
    frameSays({ type: 'port', port: new MessageChannel().port1 })
    await opening
    expect(browserClientUsed()).toBe(true)
  })

  it('a browser that never ran a client is not touched at sign-out', () => {
    localStorage.removeItem('remoteit-browser-client')
    expect(browserClientUsed()).toBe(false)
  })
})

// One client per account (services/browserClient): each a frame naming its account, apart from every other.
describe('a client per account', () => {
  const frameFor = (account: string) =>
    [...document.querySelectorAll('iframe')].find(f => f.src.endsWith(`/client.html?account=${account}`))
  const frameOf = (account: string, data: unknown) =>
    window.dispatchEvent(
      new MessageEvent('message', { origin: clientOrigin(), source: frameFor(account)!.contentWindow, data })
    )
  // A page of its own for each test: the module's clients are the page's.
  let m: typeof import('./browserClient')
  beforeEach(async () => {
    document.querySelectorAll('iframe').forEach(f => f.remove())
    localStorage.clear()
    vi.resetModules()
    m = await import('./browserClient')
  })
  afterEach(() => {
    tab.sub = undefined
    tab.session = SIGNED_IN
  })

  it('a tab’s account has a client of its own, named on its frame, and another account another', async () => {
    tab.sub = 'x'
    const forX = m.clientChannel()
    tab.sub = 'y'
    const forY = m.clientChannel()
    expect(frameFor('key-x')).toBeTruthy()
    expect(frameFor('key-y')).toBeTruthy()
    const [px, py] = [new MessageChannel().port1, new MessageChannel().port1]
    frameOf('key-x', { type: 'port', port: px, account: 'key-x' })
    frameOf('key-y', { type: 'port', port: py, account: 'key-y' })
    expect(await forX).toBe(px)
    expect(await forY).toBe(py)
  })

  // Another tab of the account signing out shares its client (one worker per account): the forgotten client's next
  // worker asks every frame of it for a code. None may give one for the sign-in that is ending, though that tab is still
  // signed in until the sign-out ends; and once the account is gone from the tab, none at all.
  it('signing an account out: its other tabs hand its client no code, for that sign-in or after it', async () => {
    disable.mockResolvedValue({ data: { data: { disableDevices: true } } })
    decommission.mockResolvedValue({ data: { data: { decommissionDevices: true } } })
    handoff.mockReset().mockResolvedValue({ code: 'CODE', presence: [], reflector: 'wss://r' })
    tab.sub = 'x'
    tab.session = 'x s1'
    // The account's other tab (a terminal): this page's module, its frame of the account's client the first.
    const other = m.clientChannel()
    const frames = () => [...document.querySelectorAll('iframe')]
    const say = (frame: HTMLIFrameElement, data: unknown) =>
      window.dispatchEvent(new MessageEvent('message', { origin: clientOrigin(), source: frame.contentWindow, data }))
    say(frames()[0], { type: 'port', port: new MessageChannel().port1, account: 'key-x' })
    await other

    // The tab that signs out: a module of its own (another page), sharing this browser's storage.
    vi.resetModules()
    const signingOutTab = await import('./browserClient')
    const ch = new MessageChannel()
    let forget: ((uid: string) => void) | undefined
    ch.port2.onmessage = e => {
      if (e.data?.type === 'forget') forget = uid => ch.port2.postMessage({ type: 'forgotten', id: e.data.id, uid })
    }
    const signingOut = signingOutTab.resetBrowserClient({ signingOut: true })
    say(frames()[1], { type: 'port', port: ch.port1, account: 'key-x' })
    await vi.waitFor(() => expect(forget).toBeDefined())
    forget!(UID)
    await signingOut

    // The forgotten client's next worker asks the other tab's frame — still signed in as that sign-in.
    say(frames()[0], { type: 'state', state: 'needs-handoff' })
    await settle()
    expect(handoff, 'no code for the sign-in that is ending').not.toHaveBeenCalled()

    tab.session = undefined // the sign-out ended: the account is gone from this tab
    say(frames()[0], { type: 'state', state: 'needs-handoff' })
    await settle()
    expect(handoff, 'no code for an account this tab is not signed in as').not.toHaveBeenCalled()

    tab.session = 'x s2' // the account signed in again: its client is handed a code
    say(frames()[0], { type: 'state', state: 'needs-handoff' })
    await settle()
    expect(handoff).toHaveBeenCalledTimes(1)
  })

  // The mark lasts as long as the sign-out: once the account's tokens are gone (signedOut), no tab of that sign-in is
  // signed in to hand anything off, and a sign-in that comes back to the same AS session — its sign-out at the AS
  // failed, and the person picked it again — is handed codes as any other.
  it('the mark goes when the sign-out is done: the same AS session signed in again hands off', async () => {
    disable.mockResolvedValue({ data: { data: { disableDevices: true } } })
    decommission.mockResolvedValue({ data: { data: { decommissionDevices: true } } })
    handoff.mockReset().mockResolvedValue({ code: 'CODE', presence: [], reflector: 'wss://r' })
    tab.sub = 'x'
    tab.session = 'x s1'
    const ch = new MessageChannel()
    ch.port2.onmessage = e =>
      e.data?.type === 'forget' && ch.port2.postMessage({ type: 'forgotten', id: e.data.id, uid: UID })
    const opening = m.clientChannel()
    frameOf('key-x', { type: 'port', port: ch.port1, account: 'key-x' })
    await opening
    await m.resetBrowserClient({ signingOut: true })
    m.browserClientSignOutDone()

    const again = m.clientChannel() // the same sign-in, back: a terminal opened
    frameOf('key-x', { type: 'port', port: new MessageChannel().port1, account: 'key-x' })
    await again
    frameOf('key-x', { type: 'state', state: 'needs-handoff' })
    await settle()
    expect(handoff).toHaveBeenCalledTimes(1)
  })

  // The tab signing out may close before its sign-out is done: its mark is no one's to remove then, and the account is
  // still signed in. A mark lasts as long as a sign-out can (at most two minutes); past that, it stops nothing.
  it('a mark left by a tab that closed mid-sign-out stops nothing once a sign-out could not still be going', async () => {
    handoff.mockReset().mockResolvedValue({ code: 'CODE', presence: [], reflector: 'wss://r' })
    tab.sub = 'x'
    tab.session = 'x s1'
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    try {
      // The closed tab's mark, as its resetBrowserClient wrote it (another module: another page, now gone).
      vi.resetModules()
      const closedTab = await import('./browserClient')
      void closedTab.resetBrowserClient({ signingOut: true }).catch(() => {})
      document.querySelectorAll('iframe').forEach(f => f.remove())

      const opening = m.clientChannel()
      frameOf('key-x', { type: 'port', port: new MessageChannel().port1, account: 'key-x' })
      await opening
      frameOf('key-x', { type: 'state', state: 'needs-handoff' })
      await settle()
      expect(handoff, 'within a sign-out’s time: stopped').not.toHaveBeenCalled()

      now.mockReturnValue(1_000_000 + 2 * 60_000 + 1)
      frameOf('key-x', { type: 'state', state: 'needs-handoff' })
      await settle()
      expect(handoff, 'past it: the sign-in hands off again').toHaveBeenCalledTimes(1)
    } finally {
      now.mockRestore()
    }
  })

  // Two sign-ins of one account (a person's, and a support session's in its own tab) each mark their own end, and
  // removing one removes no other.
  it('each sign-in of an account has its own mark: one sign-out done leaves another’s stop in place', async () => {
    handoff.mockReset().mockResolvedValue({ code: 'CODE', presence: [], reflector: 'wss://r' })
    tab.sub = 'x'
    const opening = m.clientChannel() // a tab of the person's sign-in, its terminal open
    frameOf('key-x', { type: 'port', port: new MessageChannel().port1, account: 'key-x' })
    await opening

    const signOutAs = async (session: string) => {
      vi.resetModules()
      const t = await import('./browserClient')
      tab.session = session
      void t.resetBrowserClient({ signingOut: true }).catch(() => {})
      return t
    }
    await signOutAs('x s1') // the person's sign-out, under way
    const support = await signOutAs('x support') // a support session's, of the same account
    support.browserClientSignOutDone() // the support session's is done first

    tab.session = 'x s1'
    frameOf('key-x', { type: 'state', state: 'needs-handoff' })
    await settle()
    expect(handoff, 'the person’s sign-in is still ending').not.toHaveBeenCalled()
  })

  // The tab signing out refuses by itself too, whether or not the shared mark could be written (storage full).
  it('the signing-out tab hands no code during its sign-out though the mark could not be written', async () => {
    disable.mockResolvedValue({ data: { data: { disableDevices: true } } })
    decommission.mockResolvedValue({ data: { data: { decommissionDevices: true } } })
    handoff.mockReset().mockResolvedValue({ code: 'CODE', presence: [], reflector: 'wss://r' })
    tab.sub = 'x'
    tab.session = 'x s1'
    let forget: ((uid: string) => void) | undefined
    const ch = new MessageChannel()
    ch.port2.onmessage = e => {
      if (e.data?.type === 'forget') forget = uid => ch.port2.postMessage({ type: 'forgotten', id: e.data.id, uid })
    }
    const opening = m.clientChannel()
    frameOf('key-x', { type: 'port', port: ch.port1, account: 'key-x' })
    await opening
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    try {
      const signingOut = m.resetBrowserClient({ signingOut: true })
      await vi.waitFor(() => expect(forget).toBeDefined())
      frameOf('key-x', { type: 'state', state: 'needs-handoff' }) // the forgotten client's next worker
      await settle()
      expect(handoff).not.toHaveBeenCalled()
      forget!(UID)
      await signingOut
    } finally {
      setItem.mockRestore()
    }
  })

  it('signing one account out forgets its client only', async () => {
    disable.mockResolvedValue({ data: { data: { disableDevices: true } } })
    decommission.mockResolvedValue({ data: { data: { decommissionDevices: true } } })
    tab.sub = 'y'
    const forY = m.clientChannel()
    frameOf('key-y', { type: 'port', port: new MessageChannel().port1, account: 'key-y' })
    await forY
    tab.sub = 'x'
    const ch = new MessageChannel()
    ch.port2.onmessage = m =>
      m.data?.type === 'forget' && ch.port2.postMessage({ type: 'forgotten', id: m.data.id, uid: UID })
    const forX = m.clientChannel()
    frameOf('key-x', { type: 'port', port: ch.port1, account: 'key-x' })
    await forX
    await m.resetBrowserClient({ signingOut: true })
    expect(frameFor('key-x')).toBeUndefined()
    expect(frameFor('key-y')).toBeTruthy()
    tab.sub = 'y'
    expect(m.browserClientUsed()).toBe(true)
  })

  it('an account’s channel is not taken from a frame that does not say it is that account’s client', async () => {
    tab.sub = 'x'
    let got: MessagePort | undefined
    void m.clientChannel().then(port => (got = port))
    frameOf('key-x', { type: 'port', port: new MessageChannel().port1 }) // a client from before accounts
    frameOf('key-x', { type: 'port', port: new MessageChannel().port1, account: 'key-y' })
    await new Promise(r => setTimeout(r, 0))
    expect(got).toBeUndefined()
  })

  it('a frame reloaded onto an older client is that client: no code for it, whatever the load before said', async () => {
    tab.sub = 'x'
    handoff.mockReset().mockResolvedValue({ code: 'CODE', presence: [], reflector: 'wss://r' })
    void m.clientChannel()
    frameOf('key-x', { type: 'port', port: new MessageChannel().port1, account: 'key-x' })
    frameOf('key-x', { type: 'client-ready' }) // reloaded — a rollback to a client that knows no accounts
    frameOf('key-x', { type: 'state', state: 'needs-handoff' })
    await new Promise(r => setTimeout(r, 0))
    expect(handoff).not.toHaveBeenCalled()
  })

  it('a code minted while the frame reloaded onto another client is not handed to it', async () => {
    tab.sub = 'x'
    let mint: (h: unknown) => void = () => {}
    handoff.mockReset().mockReturnValue(new Promise(resolve => (mint = resolve)))
    void m.clientChannel()
    const frame = frameFor('key-x')!
    const post = vi.spyOn(frame.contentWindow!, 'postMessage')
    frameOf('key-x', { type: 'port', port: new MessageChannel().port1, account: 'key-x' })
    frameOf('key-x', { type: 'state', state: 'needs-handoff' })
    frameOf('key-x', { type: 'client-ready' })
    mint({ code: 'CODE', presence: [], reflector: 'wss://r' })
    await new Promise(r => setTimeout(r, 0))
    expect(post.mock.calls.some(([msg]) => (msg as any)?.type === 'handoff')).toBe(false)
  })

  it('a client whose worker did not start fails at once, and the next call makes the frame again', async () => {
    tab.sub = 'x'
    const first = m.clientChannel()
    frameOf('key-x', { type: 'state', state: 'failed' })
    await expect(first).rejects.toThrow('did not start')
    void m.clientChannel()
    expect([...document.querySelectorAll('iframe')].filter(f => f.src.endsWith('?account=key-x'))).toHaveLength(1)
  })

  it('an account’s client is handed no code before its frame says it is that account’s', async () => {
    tab.sub = 'x'
    handoff.mockReset().mockResolvedValue({ code: 'CODE', presence: [], reflector: 'wss://r' })
    void m.clientChannel()
    frameOf('key-x', { type: 'state', state: 'needs-handoff' })
    await new Promise(r => setTimeout(r, 0))
    expect(handoff).not.toHaveBeenCalled()
    frameOf('key-x', { type: 'port', port: new MessageChannel().port1, account: 'key-x' })
    frameOf('key-x', { type: 'state', state: 'needs-handoff' })
    await new Promise(r => setTimeout(r, 0))
    expect(handoff).toHaveBeenCalledTimes(1)
  })
})

describe('clientOrigin', () => {
  afterEach(() => vi.unstubAllEnvs())

  it("is the build's browser client where it names one, else the client for the portal's stage", () => {
    expect(clientOrigin()).toBe('https://client.on.local.remote.it')
    vi.stubEnv('VITE_BROWSER_CLIENT', 'https://accountsclient-evan.on.solo.remote.it/')
    expect(clientOrigin()).toBe('https://accountsclient-evan.on.solo.remote.it')
  })
})
