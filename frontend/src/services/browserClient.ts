import { handoff } from './browserGateway'
import { graphQLDecommissionDevices, graphQLDisableDevices } from './deviceDisable'
import { oidcAccountKey, oidcSessionKey, oidcTabSubject } from './oidc'

/* The portal's channel to this browser's one remote.it client (presence-server docs/browser-client-plan.md §5a): the
   shared client at client.on.<stage>.remote.it, reached through a hidden frame of that origin. The portal is the
   person's own app, so its channel may reach any device they may — a terminal. A client not yet registered is given a
   one-time code the first time it says so. */

// The browser client's origin: the build's (VITE_BROWSER_CLIENT) where it names one — a portal served under a name that
// is not app[.<stage>].remote.it (a local stack exposed through remote.it Solo) cannot derive it —, else the client's
// name for the portal's stage.
export function clientOrigin(): string {
  const built = import.meta.env.VITE_BROWSER_CLIENT?.replace(/\/+$/, '')
  if (built) return built
  const stage = /^app(\.[a-z]+)?\.remote\.it$/.exec(location.hostname)
  return `https://client.on${stage ? stage[1] ?? '' : '.local'}.remote.it`
}

/* ONE CLIENT PER ACCOUNT. A tab acts as one account (services/oidc, "the account this tab is"), and another tab of
   this browser may be another account; a client signs in one person. So each account has a client of its own: the frame
   names it (?account=<the account's key>, connectd web/client.html), and it is a worker of its own there, with its own
   key, UID and device, signed in as that person only. The one client every page shared before ('' here, no account
   named) is used by no account: left as it is, to its own expiry. */
type Client = { channel?: Promise<MessagePort>; frame?: HTMLIFrameElement }
const clients = new Map<string, Client>()
const client = (name: string): Client => {
  let c = clients.get(name)
  if (!c) clients.set(name, (c = {}))
  return c
}
// That this browser has run an account's client for the portal, kept on the portal's own origin by the account's key:
// sign-out forgets one only where one may be (the client's storage is client.on's, which the portal cannot read).
const USED_KEY = 'remoteit-browser-client'
const usedKey = (name: string) => (name ? `${USED_KEY}@${name}` : USED_KEY)
const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const write = (key: string, value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {}
}
/* AN ACCOUNT'S CLIENT IS HANDED A CODE ONLY FOR A SIGN-IN THAT LIVES. An account's client is one worker, shared by every
   tab of the account; when it is forgotten it asks each of their frames for a code. At the account's sign-out, every
   tab of that sign-in — not only the one signing out, which is still signed in until its sign-out ends — must refuse, or
   a terminal open in another tab registers the client again for an account that is signing out.

   So the sign-out holds a Web Lock for its sign-in (ENDING, the account's client and a hash of oidcSessionKey: subject
   and AS session) from before the client forgets itself until the account's tokens are gone (models/auth signedOut,
   browserClientSignOutDone), and a tab hands its account's client a code only while it is signed in as a sign-in whose
   lock no tab holds. The browser holds the lock for exactly the sign-out's life: a tab that closes, crashes or is
   discarded mid-sign-out releases it at once (its account is still signed in then), a tab suspended keeps it, and no
   storage is written. Each sign-in has its own: two of one account (a person's, a support session's) ending at once each
   hold theirs, and a sign-in of the same AS session later — its end at the AS failed, and the person picked it again —
   is not refused once its sign-out is done. Where a browser has no Web Locks, the signing-out tab refuses by itself
   (endingHere), as it holds the stop too. */
const ENDING = 'remoteit-client-ending'
type Locks = {
  request: (name: string, options: { mode: 'shared' }, run: (lock: unknown) => Promise<void> | void) => Promise<void>
  query: () => Promise<{ held?: { name?: string }[] }>
}
const locks = (): Locks | undefined => (globalThis.navigator as { locks?: Locks } | undefined)?.locks
const endingLock = (name: string, mark: string) => `${ENDING}:${name}#${mark}`
const sessionMark = (): string | undefined => {
  const session = oidcSessionKey()
  return session && oidcAccountKey(session)
}
// The sign-outs this tab began, by account's client; each ends its lock when done.
const endingHere = new Map<string, () => void>()
const mayHandOff = async (name: string): Promise<boolean> => {
  if (endingHere.has(name)) return false
  const mark = sessionMark()
  if (!mark) return false
  const held =
    (
      await locks()
        ?.query()
        .catch(() => undefined)
    )?.held ?? []
  return !held.some(lock => lock.name === endingLock(name, mark))
}
// Holds the sign-in's ending lock until `done`; resolves once it is held. Shared: every tab signing that sign-in out
// holds its own, so each stops the handoffs until its own sign-out is done or its tab closes.
const holdEnding = (name: string, mark: string): Promise<() => void> =>
  new Promise(resolve => {
    let done = () => {}
    const ended = new Promise<void>(r => (done = r))
    const manager = locks()
    if (!manager) return resolve(done)
    manager
      .request(endingLock(name, mark), { mode: 'shared' }, () => {
        resolve(done)
        return ended
      })
      .catch(() => resolve(done))
  })

/** This tab's account's client: named by its key; '' with no account. */
const tabClient = (): string => {
  const sub = oidcTabSubject()
  return sub ? oidcAccountKey(sub) : ''
}

// The frame lives as long as the page. It loads again by itself when a newer client is published (connectd
// web/client-worker.js newerPublished: the old client tells its frames to reload, and ends), and says client-ready
// again: connected anew, its new port is the channel from then on. A client that asks for a handoff — the first time,
// or again after its device was deleted — is given a new one-time code each time it asks, one at a time.
/** The channel to `name`'s client: this tab's account's by default; '' is the shared one. */
export function clientChannel(name: string = tabClient()): Promise<MessagePort> {
  const c = client(name)
  c.channel ??= new Promise<MessagePort>((resolve, reject) => {
    write(usedKey(name), '1')
    const origin = clientOrigin()
    const frame = (c.frame = document.createElement('iframe'))
    frame.src = name ? `${origin}/client.html?account=${encodeURIComponent(name)}` : `${origin}/client.html`
    frame.style.display = 'none'
    frame.setAttribute('aria-hidden', 'true')
    let resolved = false
    // That the frame's current load said it is this account's client (its port, below): what an earlier load said is
    // not this one's — a frame reloaded onto an older client (a rollback) is that client, which knows no accounts.
    let ownClient = !name
    let handingOff = false
    // A code is this tab's account's: given only to the client that is its account's now, and that the frame's current
    // load said is that account's — an older client would register the shared one with this account's code.
    const clientIsOurs = () => ownClient && name === tabClient()
    const timer = setTimeout(() => reject(new Error('the remote.it client did not answer')), 20_000)
    window.addEventListener('message', async e => {
      if (e.origin !== origin || e.source !== frame.contentWindow) return
      const d = e.data
      if (d?.type === 'client-ready') {
        ownClient = !name
        frame.contentWindow?.postMessage({ type: 'connect' }, origin)
      } else if (d?.type === 'port') {
        // An account's channel only from a frame that says it is that account's client (connectd web/client.html): a
        // client published before clients were per account runs the shared one under any name, and this account's
        // reset through it would forget the shared client's keys. No channel then — the call fails, and nothing is reset.
        if ((d.account ?? '') !== name) return
        ownClient = true
        clearTimeout(timer)
        if (resolved) c.channel = Promise.resolve(d.port)
        resolved = true
        resolve(d.port)
      } else if (d?.type === 'state' && d.state === 'failed' && !resolved) {
        // The client's worker did not start (connectd web/client.html): failed now, rather than at the timeout; the
        // next call makes the frame again.
        clearTimeout(timer)
        frame.remove()
        reject(new Error('the remote.it client did not start'))
      } else if (d?.type === 'state' && d.state === 'needs-handoff' && !handingOff && clientIsOurs()) {
        handingOff = true
        try {
          if (!(await mayHandOff(name))) return
          const h = await handoff()
          // Asked again once the code is in, and the frame's client last, right before the code goes: the frame may
          // have reloaded onto another client while it was minted or the locks were asked about, or a sign-out of this
          // sign-in begun.
          const may = h && (await mayHandOff(name))
          if (may && clientIsOurs()) frame.contentWindow?.postMessage({ type: 'handoff', handoff: h }, origin)
        } finally {
          handingOff = false
        }
      }
    })
    document.body.appendChild(frame)
  }).catch(err => {
    c.channel = undefined
    throw err
  })
  return c.channel
}

// Makes this tab's account's client forget itself (connectd web/client-worker.js forget): its key, its UID, the host
// keys it accepted. Resolves to the UID it was — null for none, or no answer in time.
export async function forgetBrowserClient(waitMs = 10_000, name: string = tabClient()): Promise<string | null> {
  const port = await clientChannel(name)
  const id = Math.random()
  return new Promise(resolve => {
    const timer = setTimeout(() => done(null), waitMs)
    const heard = (m: MessageEvent) => {
      if (m.data?.type === 'forgotten' && m.data.id === id) done(typeof m.data.uid === 'string' ? m.data.uid : null)
    }
    const done = (uid: string | null) => {
      clearTimeout(timer)
      port.removeEventListener('message', heard)
      resolve(uid)
    }
    port.addEventListener('message', heard)
    port.start()
    port.postMessage({ type: 'forget', id })
  })
}

// Whether this browser has run a client for this tab's account.
export function browserClientUsed(): boolean {
  return read(usedKey(tabClient())) === '1'
}

// The person's reset of this tab's account's client — one that does not work — or their sign-out: the client forgets
// itself, and its device is removed as the person (disabled, then decommissioned; a device not theirs any more is
// refused, and left to its own expiry). After a reset the client registers anew the next time it is used. Signing out,
// its sign-in's ending lock is held first, so no tab of it hands the client a code (mayHandOff), and the frame goes:
// nothing of the client stays in the browser for whoever signs in next.
// Every other account's client is left as it is.
export async function resetBrowserClient(options: { signingOut?: boolean } = {}): Promise<void> {
  const name = tabClient()
  const c = client(name)
  // Once per sign-out: signedOut tries the reset again where signOut's did not finish, and the lock it holds is kept.
  if (options.signingOut && !endingHere.has(name)) {
    let release = () => {}
    const stop = () => release()
    endingHere.set(name, stop)
    const mark = sessionMark()
    if (mark) release = await holdEnding(name, mark)
    // The sign-out done before its lock was held (browserClientSignOutDone ran meanwhile): let it go at once.
    if (endingHere.get(name) !== stop) release()
  }
  const uid = await forgetBrowserClient(undefined, name)
  if (uid && (await graphQLDisableDevices([uid])) !== 'ERROR') await graphQLDecommissionDevices([uid])
  if (!options.signingOut) return
  write(usedKey(name), null)
  // The frame gone, nothing of it can ask for a code: the next person to sign in here starts a client of their own.
  c.frame?.remove()
  clients.delete(name)
}

/** The sign-out is done: the account's tokens are gone (models/auth signedOut), so its ending lock goes. No tab is
 *  signed in as that sign-in to hand its client anything, and the same AS session signed in again is not refused. */
export function browserClientSignOutDone(): void {
  for (const done of endingHere.values()) done()
  endingHere.clear()
}

export type SSHEvents = {
  open: () => void
  data: (bytes: Uint8Array) => void
  end: () => void
  error: (message: string) => void
  ask: (instruction: string, questions: { prompt: string; echo: boolean }[]) => Promise<string[]>
  hostKey: (key: { host: string; type: string; fingerprint: string }) => Promise<boolean>
  // A certificate for the session's key (graphql sshCertificate), or null: the password is asked instead.
  certificate?: (publicKey: string) => Promise<string | null>
}

export type SSHSession = {
  input: (bytes: Uint8Array) => void
  resize: (cols: number, rows: number) => void
  close: () => void
}

// An SSH session through the client: the protocol in it, this page drawing the terminal.
export async function openSSH(
  target: { name: string; port: number; user: string; cols: number; rows: number },
  on: SSHEvents
): Promise<SSHSession> {
  const port = await clientChannel()
  const ch = new MessageChannel()
  ch.port1.onmessage = async m => {
    const d = m.data
    if (d?.type === 'open') on.open()
    else if (d?.type === 'data') on.data(new Uint8Array(d.bytes.buffer ?? d.bytes))
    else if (d?.type === 'end') on.end()
    else if (d?.type === 'error') on.error(d.message)
    else if (d?.type === 'ask') {
      const value = await on.ask(d.payload.instruction, d.payload.questions)
      ch.port1.postMessage({ type: 'answer', id: d.id, value })
    } else if (d?.type === 'hostKey') {
      const value = await on.hostKey(d.payload)
      ch.port1.postMessage({ type: 'answer', id: d.id, value })
    } else if (d?.type === 'certificate') {
      const value = on.certificate ? await on.certificate(d.payload.publicKey).catch(() => null) : null
      ch.port1.postMessage({ type: 'answer', id: d.id, value })
    }
  }
  port.postMessage({ type: 'ssh', ...target, session: ch.port2 }, [ch.port2])
  return {
    input: bytes => ch.port1.postMessage({ type: 'input', bytes }),
    resize: (cols, rows) => ch.port1.postMessage({ type: 'resize', cols, rows }),
    close: () => ch.port1.postMessage({ type: 'close' }),
  }
}
