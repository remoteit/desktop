import { describe, it, expect, vi } from 'vitest'

const { graphQLFetchSessions } = vi.hoisted(() => ({ graphQLFetchSessions: vi.fn() }))
vi.mock('../services/graphQLRequest', () => ({ graphQLFetchSessions }))
vi.mock('../services/graphQLMutation', () => ({ graphQLDisconnect: vi.fn() }))
vi.mock('../helpers/connectionHelper', () => ({
  setConnection: vi.fn(),
  getManufacturerType: vi.fn(() => 'desktop'),
  getManufacturerUser: vi.fn(() => undefined),
}))
vi.mock('./applicationTypes', () => ({ isReverseProxy: () => false }))
vi.mock('./accounts', () => ({ getAccountIds: (state: any) => state?.ids || [] }))

import sessionsModel from './sessions'
import { forgetAccounts } from './accountScope'
import { heldCalls } from '../test/heldCalls'

const session = (id: string, target: any) => ({
  id,
  timestamp: '2026-10-28T12:00:00.000Z',
  source: 0,
  user: { id: 'user-1', email: 'owner@presence.test' },
  endpoint: { id: 'endpoint-1', platform: 1, manufacturer: 0, proxy: false, geo: null },
  target,
})

describe('sessions — parseSessions', () => {
  const effects = (sessionsModel as any).effects({})

  it('skips a session whose target service was deleted (graphql returns no device)', async () => {
    const data = [
      session('live', {
        id: 'service-1',
        name: 'SSH',
        platform: 1,
        application: 28,
        device: { id: 'device-1', name: 'pi' },
      }),
      session('deleted', { id: 'service-2', name: null, platform: null, application: null, device: null }),
      session('no-target', null),
    ]

    const parsed = await effects.parseSessions({ data, accountId: 'account-1' }, {})

    expect(parsed.map(s => s.id)).toEqual(['live'])
    expect(parsed[0].target).toMatchObject({ id: 'service-1', accountId: 'account-1', deviceId: 'device-1' })
  })
})

describe('sessions — reducers', () => {
  const { setSession, removeSession } = (sessionsModel as any).reducers
  const held = (id: string, accountId: string) => ({ id, target: { id: 'svc', accountId } } as any)

  it('keeps a session for each account that holds it', () => {
    let state = { all: [held('s1', 'me')] }
    state = setSession(state, held('s1', 'org'))
    state = setSession(state, { ...held('s1', 'me'), isP2P: true })

    expect(state.all.map(s => s.target.accountId)).toEqual(['me', 'org'])
    expect(state.all[0].isP2P).toBe(true)
  })

  it('ends a session in every account, and leaves others alone when it is not held', () => {
    let state = { all: [held('s1', 'me'), held('s1', 'org'), held('s2', 'me')] }
    state = removeSession(state, 's1')
    expect(state.all.map(s => s.id)).toEqual(['s2'])

    state = removeSession(state, 'unknown')
    expect(state.all.map(s => s.id)).toEqual(['s2'])
  })
})

/* Two syncs overlap (a reconnect's beside one still out): each reads every account's sessions, and the older answer may
   come last. */
describe('sessions.fetch', () => {
  const effects = () => {
    const dispatch: any = { sessions: { setAll: vi.fn(), parse: vi.fn(async ({ result }: any) => result.sessions) } }
    return { dispatch, fx: (sessionsModel as any).effects(dispatch) }
  }
  const of = (name: string, ...accountIds: string[]) => ({
    data: { data: { login: {} } },
    sessions: accountIds.map(accountId => ({ id: `${name}-${accountId}`, target: { accountId } })),
  })
  const written = (dispatch: any) =>
    dispatch.sessions.setAll.mock.calls.map(([set]: any) => set.read.map((session: any) => session.id))

  it("each account's sessions are as its newest read said: an older read answering after writes only the others'", async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const answer = heldCalls(graphQLFetchSessions)
    const { dispatch, fx } = effects()
    const older = fx.fetch(undefined, { ids: ['me', 'org'] })
    const newer = fx.fetch(undefined, { ids: ['me'] })
    answer(1, of('newer', 'me'))
    await newer
    answer(0, of('older', 'me', 'org'))
    await older
    expect(written(dispatch)).toEqual([['newer-me'], ['older-org']])
    expect(dispatch.sessions.setAll.mock.calls[1][0].answered).toEqual(['org'])
  })

  it('an account forgotten while they are read gets none of its sessions', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const answer = heldCalls(graphQLFetchSessions)
    const { dispatch, fx } = effects()
    const read = fx.fetch(undefined, { ids: ['me', 'gone'] })
    forgetAccounts(['gone'])
    answer(0, of('read', 'me', 'gone'))
    await read
    expect(written(dispatch)).toEqual([['read-me']])
  })

  it("written, an answer replaces the sessions of the accounts it answered alone: another's stay as read", () => {
    const set = vi.fn()
    const fx = (sessionsModel as any).effects({ sessions: { set, updatePublicConnections: vi.fn() } })
    const held = (id: string, accountId: string) => ({ id, target: { accountId } })
    const state = {
      auth: { user: { id: 'me' } },
      accounts: { membership: [{ account: { id: 'org' } }, { account: { id: 'joined' } }] },
      sessions: { all: [held('old-org', 'org'), held('new-joined', 'joined')] },
    }
    fx.setAll({ read: [held('read-org', 'org')], answered: ['org'] }, state)
    expect(set.mock.calls[0][0].all.map((session: any) => session.id)).toEqual(['new-joined', 'read-org'])
  })
})
