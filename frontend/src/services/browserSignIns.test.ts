import { beforeEach, describe, expect, it, vi } from 'vitest'

/* The portal's sign-in on this browser's client (services/browserSignIns), with the client's channel played here as
   connectd web/client-worker.js answers it, and graphql's signInOnDevice as the request it is. */
const { client, used, graphql, tabClient } = vi.hoisted(() => {
  const client = {
    uid: '90:00:00:00:00:02:EC:52',
    signIns: [] as { key: string; email: string; person: string; state: string }[],
    begun: 0,
    ended: [] as string[],
  }
  return {
    client,
    used: { value: true },
    graphql: vi.fn(),
    tabClient: { unsettled: false, settled: vi.fn(), asked: [] as (string | undefined)[] },
  }
})

const hex = async (key: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))), b =>
    b.toString(16).padStart(2, '0')
  ).join('')

vi.mock('./browserClient', () => {
  const listeners = new Set<(m: MessageEvent) => void>()
  const port = {
    start() {},
    addEventListener: (_: string, f: any) => listeners.add(f),
    removeEventListener: (_: string, f: any) => listeners.delete(f),
    async postMessage({ id, op, key }: any) {
      let value: any = null
      if (op === 'list') value = client.signIns.map(s => ({ ...s }))
      if (op === 'begin') {
        const begun = `key-${++client.begun}`
        client.signIns.push({ key: await hex(begun), email: '', person: '', state: 'pending' })
        value = { key: begun, uid: client.uid }
      }
      if (op === 'end') {
        const hash = /^[0-9a-f]{64}$/.test(key) ? key : await hex(key)
        client.ended.push(hash)
        client.signIns = client.signIns.filter(s => s.key !== hash)
      }
      const data = { type: 'sign-ins', id, value }
      listeners.forEach(f => f({ data } as MessageEvent))
    },
  }
  return {
    clientChannel: async (name?: string) => {
      tabClient.asked.push(name)
      return port
    },
    browserClientUsed: () => used.value,
    tabClientUnsettled: () => tabClient.unsettled,
    settleTabClient: (shared: boolean) => {
      tabClient.unsettled = false
      tabClient.settled(shared)
    },
  }
})
vi.mock('./graphQL', () => ({ graphQLBasicRequest: graphql }))

import { browserSignIn, syncBrowserSignIn } from './browserSignIns'

const ME = 'aaaaaaaa-0000-4000-8000-0000000000c3'
const WORK = 'aaaaaaaa-0000-4000-8000-0000000000a1'
const confirm = (person: string, email: string) => {
  const pending = client.signIns.find(s => s.state === 'pending')!
  Object.assign(pending, { person: person.toUpperCase(), email, state: 'active' })
}

beforeEach(() => {
  client.signIns = []
  client.begun = 0
  client.ended = []
  used.value = true
  tabClient.unsettled = false
  tabClient.settled.mockReset()
  tabClient.asked = []
  // graphql's answer to a key the client has not said in a report yet: taken, and not active until it does.
  graphql.mockReset().mockResolvedValue({ data: { data: { signInOnDevice: false } } })
})

describe('syncBrowserSignIn', () => {
  it('signs the page’s own person in with the page’s own token, on the client’s device', async () => {
    await syncBrowserSignIn(ME)
    expect(graphql).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('signInOnDevice'),
      { deviceId: client.uid, key: 'key-1' },
      true
    )
  })

  it('does not sign them in again, pending or confirmed', async () => {
    await syncBrowserSignIn(ME)
    // Not confirmed yet by graphql's document: this page made it, so it is theirs.
    await syncBrowserSignIn(ME)
    expect(client.begun).toBe(1)
    confirm(ME, 'me@x.test')
    await syncBrowserSignIn(ME)
    expect(client.begun).toBe(1)
  })

  it('a switch of account ends the old one’s sign-in and signs the new one in', async () => {
    await syncBrowserSignIn(ME)
    confirm(ME, 'me@x.test')
    await syncBrowserSignIn(WORK)
    expect(client.ended).toEqual([await hex('key-1')])
    confirm(WORK, 'work@x.test')
    expect(client.signIns.map(s => s.person)).toEqual([WORK.toUpperCase()])
  })

  it('ends a pending sign-in of an account switched away from before the client confirmed it', async () => {
    await syncBrowserSignIn(ME)
    // Still pending: graphql has its key, and would confirm it after the switch.
    await syncBrowserSignIn(WORK)
    expect(client.ended).toEqual([await hex('key-1')])
    expect(client.signIns).toHaveLength(1)
    expect(client.begun).toBe(2)
  })

  it('ends anyone else’s sign-in it finds there: one person at a time', async () => {
    client.signIns.push({ key: 'f'.repeat(64), email: 'other@x.test', person: 'OTHER', state: 'active' })
    await syncBrowserSignIn(ME)
    expect(client.ended).toEqual(['f'.repeat(64)])
  })

  it('ends a key graphql did not take, so none is left waiting', async () => {
    graphql.mockResolvedValue('ERROR')
    await syncBrowserSignIn(ME)
    expect(client.signIns).toEqual([])
    expect(client.ended).toEqual([await hex('key-1')])
    // Refused with a GraphQL error: no answer, the same.
    graphql.mockResolvedValue({ data: { data: null, errors: [{ message: 'NO_ACCESS' }] } })
    await syncBrowserSignIn(ME)
    expect(client.ended).toEqual([await hex('key-1'), await hex('key-2')])
  })

  it('does nothing where this browser has never run a client', async () => {
    used.value = false
    await syncBrowserSignIn(ME)
    expect(client.begun).toBe(0)
  })
})

describe('browserSignIn', () => {
  it('signs a terminal’s person in when they are not, and answers whether they are', async () => {
    expect(await browserSignIn(ME)).toBe(true)
    confirm(ME, 'me@x.test')
    expect(await browserSignIn(ME)).toBe(true)
    expect(client.begun).toBe(1)
    graphql.mockResolvedValue('ERROR')
    expect(await browserSignIn(WORK)).toBe(false)
  })
})

// Clients became one per account (services/browserClient): the shared client run before stays with its person.
describe('which client an account uses, the first time', () => {
  it('the shared client its person is signed in on stays theirs', async () => {
    client.signIns = [{ key: 'k', email: 'me@x.test', person: ME.toUpperCase(), state: 'active' }]
    tabClient.unsettled = true
    await syncBrowserSignIn(ME)
    expect(tabClient.asked[0]).toBe('')
    expect(tabClient.settled).toHaveBeenCalledExactlyOnceWith(true)
  })

  it('a shared client someone else is signed in on: the account starts one of its own', async () => {
    client.signIns = [{ key: 'k', email: 'work@x.test', person: WORK.toUpperCase(), state: 'active' }]
    tabClient.unsettled = true
    await syncBrowserSignIn(ME)
    expect(tabClient.settled).toHaveBeenCalledExactlyOnceWith(false)
  })
})
