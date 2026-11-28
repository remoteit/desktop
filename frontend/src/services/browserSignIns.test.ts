import { beforeEach, describe, expect, it, vi } from 'vitest'

/* The portal's sign-ins on this browser's client (services/browserSignIns), with the client's channel played here as
   connectd web/client-worker.js answers it, and graphql's signInOnDevice as the request it is. */
const { client, used, graphql } = vi.hoisted(() => {
  const client = {
    uid: '90:00:00:00:00:02:EC:52',
    signIns: [] as { key: string; email: string; person: string; state: string }[],
    begun: 0,
    ended: [] as string[],
  }
  return { client, used: { value: true }, graphql: vi.fn() }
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
  return { clientChannel: async () => port, browserClientUsed: () => used.value }
})
vi.mock('./graphQL', () => ({ graphQLBasicRequest: graphql }))

import { browserSignIn, syncBrowserSignIns } from './browserSignIns'

const WORK = { sub: 'sub-work', id: 'aaaaaaaa-0000-4000-8000-0000000000a1' }
const LABS = { sub: 'sub-labs', id: 'aaaaaaaa-0000-4000-8000-0000000000b2' }
const ME = 'AAAAAAAA-0000-4000-8000-0000000000C3'
const confirm = (person: string, email: string) => {
  const pending = client.signIns.find(s => s.state === 'pending')!
  Object.assign(pending, { person: person.toUpperCase(), email, state: 'active' })
}

beforeEach(() => {
  client.signIns = []
  client.begun = 0
  client.ended = []
  used.value = true
  graphql.mockReset().mockResolvedValue({ data: { data: { signInOnDevice: true } } })
})

describe('syncBrowserSignIns', () => {
  it('signs each further account in with its own token, on the client’s device', async () => {
    await syncBrowserSignIns([WORK], ME)
    expect(graphql).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('signInOnDevice'),
      { deviceId: client.uid, key: 'key-1' },
      true,
      { sub: 'sub-work' }
    )
  })

  it('does not sign an account in again, pending or confirmed', async () => {
    await syncBrowserSignIns([WORK], ME)
    // Not confirmed yet by graphql's document: this page made it, so it is Work's.
    await syncBrowserSignIns([WORK], ME)
    expect(client.begun).toBe(1)
    confirm(WORK.id, 'work@x.test')
    await syncBrowserSignIns([WORK], ME)
    expect(client.begun).toBe(1)
  })

  it('signs out an account the portal signed out of, and leaves the page’s own person and the rest', async () => {
    await syncBrowserSignIns([WORK, LABS], ME)
    confirm(WORK.id, 'work@x.test')
    confirm(LABS.id, 'labs@x.test')
    client.signIns.push({ key: 'own', email: 'me@x.test', person: ME, state: 'active' })
    await syncBrowserSignIns([LABS], ME)
    expect(client.signIns.map(s => s.person)).toEqual([LABS.id.toUpperCase(), ME])
  })

  it('ends a pending sign-in of an account signed out before the client confirmed it', async () => {
    await syncBrowserSignIns([WORK, LABS], ME)
    Object.assign(client.signIns[1], { person: LABS.id.toUpperCase(), email: 'labs@x.test', state: 'active' })
    // Work's still pending: graphql has its key, and would confirm it after Work left.
    await syncBrowserSignIns([LABS], ME)
    expect(client.signIns.map(s => s.person)).toEqual([LABS.id.toUpperCase()])
    expect(client.ended).toEqual([await hex('key-1')])
  })

  it('ends a key graphql did not take, so none is left waiting', async () => {
    graphql.mockResolvedValue('ERROR')
    await syncBrowserSignIns([WORK], ME)
    expect(client.signIns).toEqual([])
    expect(client.ended).toEqual([await hex('key-1')])
  })

  it('does nothing where this browser has never run a client', async () => {
    used.value = false
    await syncBrowserSignIns([WORK], ME)
    expect(client.begun).toBe(0)
  })
})

describe('browserSignIn', () => {
  it('signs a terminal’s account in when it is not, and answers whether it is', async () => {
    expect(await browserSignIn(WORK.sub, WORK.id)).toBe(true)
    confirm(WORK.id, 'work@x.test')
    expect(await browserSignIn(WORK.sub, WORK.id)).toBe(true)
    expect(client.begun).toBe(1)
    graphql.mockResolvedValue('ERROR')
    expect(await browserSignIn(LABS.sub, LABS.id)).toBe(false)
  })
})
