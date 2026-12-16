import { browserClientUsed, clientChannel, settleTabClient, tabClientUnsettled } from './browserClient'
import { graphQLBasicRequest } from './graphQL'

/* The portal's sign-in on this browser's client (multi-account design, "Phones and the browser client"). Each account
   has a client of its own (services/browserClient): registered as that person, its maker, and that person — the account
   this tab is, and only that one — is signed in on it, so its requests carry a sign-in key and get joins, MFA and SSO as a machine's do. A
   switch of account signs the new one in and ends the old one's: what other accounts reach comes through joining them,
   never through several sign-ins at once. The client lists who is signed in on it (connectd web/client-worker.js
   signIns), and graphql's signInOnDevice takes a sign-in's key with the page's own token. */

export type ClientSignIn = { key: string; email: string; person: string; state: 'pending' | 'active' }
type Begun = { key: string; uid: string }

const ANSWER_MS = 20_000
let asked = 0

/** `client`: whose client is asked — this tab's account's by default; '' is the shared one (services/browserClient). */
async function ask<T>(op: 'begin' | 'end' | 'list', key?: string, client?: string): Promise<T> {
  const port = await clientChannel(client)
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

// The sign-in this page made, and for whom: the client says who a sign-in is only once graphql's document confirms it,
// so until then the one still pending there is that person's, and is not made again.
let made: { person: string; hash: string } | undefined

const signedIn = (on: ClientSignIn[], id: string) =>
  on.some(
    signIn =>
      (signIn.state === 'active' && same(signIn.person, id)) ||
      (signIn.state === 'pending' && same(made?.person, id) && made?.hash === signIn.key)
  )

// The sign-in on the client, made with the page's own token. graphql takes the key at once and answers whether the
// client has said it yet — false until its next report, a moment later, which is a sign-in made and pending, not
// refused. A key graphql did not take (an error) is ended, so none is left waiting.
async function signInOnClient(id: string): Promise<boolean> {
  const { key, uid } = await ask<Begun>('begin')
  const result = uid
    ? await graphQLBasicRequest(
        `mutation BrowserClientSignIn($deviceId: String!, $key: String!) { signInOnDevice(deviceId: $deviceId, key: $key) }`,
        { deviceId: uid, key },
        true
      )
    : 'ERROR'
  if (result !== 'ERROR' && typeof result?.data?.data?.signInOnDevice === 'boolean') {
    made = { person: id, hash: await hashOf(key) }
    return true
  }
  await ask('end', key).catch(() => {})
  return false
}

// One change at a time: two at once would both see the account missing and sign it in twice.
let queue: Promise<unknown> = Promise.resolve()
const inTurn = <T>(f: () => Promise<T>): Promise<T> => {
  const run = queue.then(f, f)
  queue = run.catch(() => {})
  return run
}

/* Which client this account uses, the first time it is asked after clients became per account (services/browserClient):
   the shared one when the page's own person is signed in on it — theirs, kept as it is — else one of its own. A shared
   client that does not answer is not theirs to wait on: the account starts its own. */
async function settle(person: string): Promise<void> {
  if (!tabClientUnsettled()) return
  const on = await ask<ClientSignIn[] | null>('list', undefined, '').catch(() => null)
  settleTabClient(!!on?.some(signIn => signIn.state === 'active' && same(signIn.person, person)))
}

// The page's own person signed in, and everyone else's sign-in ended — pending too: graphql has its key, and would
// confirm it. Whose a sign-in is: the person the client says, or — still pending — the one this page made it for.
async function bringInLine(person: string): Promise<boolean> {
  await settle(person)
  const on = (await ask<ClientSignIn[] | null>('list')) || []
  for (const signIn of on) {
    const whose = signIn.state === 'active' ? signIn.person : made?.hash === signIn.key ? made.person : undefined
    if (!whose || same(whose, person)) continue
    await ask('end', signIn.key)
    if (made?.hash === signIn.key) made = undefined
  }
  return signedIn(on, person) || signInOnClient(person)
}

/** The client's sign-in made to match the portal's: the page's own person (`person`, their account id) signed in on
 *  it, and anyone else's ended. Nothing where this browser has never run a client: the first terminal starts one, and
 *  signs the page's own person in (browserSignIn). */
export function syncBrowserSignIn(person: string): Promise<void> {
  if (!browserClientUsed() || !person) return Promise.resolve()
  return inTurn(() => bringInLine(person))
    .then(() => undefined)
    .catch(error => console.warn('[browser client] sign-in not brought in line', error?.message ?? error))
}

/** That the page's own person (`person`) is signed in on the client, and no one else: before a terminal opens. */
export function browserSignIn(person: string): Promise<boolean> {
  return inTurn(() => bringInLine(person))
}
