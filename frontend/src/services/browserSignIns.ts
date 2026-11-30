import { browserClientUsed, clientChannel } from './browserClient'
import { graphQLBasicRequest } from './graphQL'

/* The portal's other sign-ins on this browser's client (graphql-api docs/ACCOUNT-LINKS.md, "Phones and the browser
   client"). The client is registered as the page's own person and reaches what they reach. Every further account the
   portal has signed in is signed in on the client as well, as the menu app signs its accounts in on its machine, so a
   terminal reaches a service whichever account reaches it; one the portal signs out of is signed out there. The client
   lists who is signed in on it (connectd web/client-worker.js signIns), and graphql's signInOnDevice takes a sign-in's
   key with that person's token. */

export type ClientSignIn = { key: string; email: string; person: string; state: 'pending' | 'active' }
type Begun = { key: string; uid: string }

const ANSWER_MS = 20_000
let asked = 0

async function ask<T>(op: 'begin' | 'end' | 'list', key?: string): Promise<T> {
  const port = await clientChannel()
  const id = ++asked
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => done(() => reject(new Error('the remote.it client did not answer'))), ANSWER_MS)
    const heard = (m: MessageEvent) => {
      const d = m.data
      if (d?.type !== 'sign-ins' || d.id !== id) return
      done(() => (d.error ? reject(new Error(d.error)) : resolve(d.value)))
    }
    const done = (settle: () => void) => {
      clearTimeout(timer)
      port.removeEventListener('message', heard)
      settle()
    }
    port.addEventListener('message', heard)
    port.start()
    port.postMessage({ type: 'sign-ins', id, op, key })
  })
}

const same = (a?: string, b?: string) => !!a && !!b && a.toUpperCase() === b.toUpperCase()

// The client's key hash (connectd usermode.go hashOf): hex SHA-256 of the key.
async function hashOf(key: string): Promise<string> {
  const sum = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  return Array.from(new Uint8Array(sum), b => b.toString(16).padStart(2, '0')).join('')
}

// Sign-ins this page made, by person: the client says who a sign-in is only once graphql's document confirms it, so
// until then one of these, still pending there, is that person's, and is not made again.
const made = new Map<string, string>()

const signedIn = (on: ClientSignIn[], id: string) =>
  on.some(
    signIn =>
      (signIn.state === 'active' && same(signIn.person, id)) ||
      (signIn.state === 'pending' && made.get(id.toUpperCase()) === signIn.key)
  )

// One sign-in on the client, made with `sub`'s token. A key graphql did not take is ended, so none is left waiting.
async function signInOnClient(sub: string, id: string): Promise<boolean> {
  const { key, uid } = await ask<Begun>('begin')
  const result = uid
    ? await graphQLBasicRequest(
        `mutation BrowserClientSignIn($deviceId: String!, $key: String!) { signInOnDevice(deviceId: $deviceId, key: $key) }`,
        { deviceId: uid, key },
        true,
        { sub }
      )
    : 'ERROR'
  if (result !== 'ERROR' && result?.data?.data?.signInOnDevice) {
    made.set(id.toUpperCase(), await hashOf(key))
    return true
  }
  await ask('end', key).catch(() => {})
  return false
}

// One change at a time: two at once would both see an account missing and sign it in twice.
let queue: Promise<unknown> = Promise.resolve()
const inTurn = <T>(f: () => Promise<T>): Promise<T> => {
  const run = queue.then(f, f)
  queue = run.catch(() => {})
  return run
}

/** The client's sign-ins made to match the portal's: each of `others` — the portal's sign-ins beside its own person,
 *  `primary` — signed in on it, and anyone signed in on it who is neither signed out. Nothing where this browser has
 *  never run a client: the first terminal starts one (TerminalPage signs its account in). */
export function syncBrowserSignIns(others: { sub: string; id: string }[], primary?: string): Promise<void> {
  if (!browserClientUsed()) return Promise.resolve()
  return inTurn(async () => {
    const on = (await ask<ClientSignIn[] | null>('list')) || []
    for (const other of others) if (!signedIn(on, other.id)) await signInOnClient(other.sub, other.id)
    const kept = (person?: string) => same(person, primary) || others.some(other => same(person, other.id))
    // Whose a sign-in is: the person the client says, or — still pending — the one this page made it for. One of an
    // account that left is ended, pending too: graphql has its key, and would confirm it.
    const madeFor = (key: string) => [...made].find(([, hash]) => hash === key)?.[0]
    for (const signIn of on) {
      const person = signIn.state === 'active' ? signIn.person : madeFor(signIn.key)
      if (!person || kept(person)) continue
      await ask('end', signIn.key)
      if (made.get(person.toUpperCase()) === signIn.key) made.delete(person.toUpperCase())
    }
  }).catch(error => console.warn('[browser client] sign-ins not brought in line', error?.message ?? error))
}

/** That `sub` (person `id`) is signed in on the client: a terminal opened for a service its account reaches. */
export function browserSignIn(sub: string, id: string): Promise<boolean> {
  return inTurn(async () => {
    if (signedIn((await ask<ClientSignIn[] | null>('list')) || [], id)) return true
    return signInOnClient(sub, id)
  })
}
