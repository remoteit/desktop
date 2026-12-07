import { describe, it, expect, vi } from 'vitest'

vi.mock('./accounts', () => ({ getAccountIds: () => [] }))
vi.mock('../services/graphQLRequest', () => ({ graphQLFetchSessions: vi.fn() }))
vi.mock('../services/graphQLMutation', () => ({ graphQLDisconnect: vi.fn() }))
vi.mock('./applicationTypes', () => ({ isReverseProxy: () => false }))
vi.mock('../helpers/connectionHelper', () => ({
  setConnection: vi.fn(),
  getManufacturerType: () => 0,
  getManufacturerUser: () => undefined,
}))

import sessionsModel from './sessions'

const session = (id: string, target: any) => ({
  id,
  timestamp: '2026-12-07T10:00:00Z',
  source: 'source',
  user: { id: 'user-1', email: 'u@example.com' },
  endpoint: { platform: 0, manufacturer: 0, proxy: false, geo: null },
  target,
})

const target = { id: 'svc-1', name: 'ssh', platform: 0, application: 28, owner: { id: 'acct-1' }, device: { id: 'dev-1', name: 'pi' } }

describe('sessions — parseSessions', () => {
  const effects = (sessionsModel as any).effects({})

  it('leaves out a session whose device was deleted while it was connected', async () => {
    const result = await effects.parseSessions(
      {
        accountId: 'acct-1',
        data: [session('live', target), session('stale', { ...target, id: 'svc-2', device: null }), session('gone', null)],
      },
      {}
    )

    expect(result.map((s: ISession) => s.id)).toEqual(['live'])
    expect(result[0].target).toMatchObject({ id: 'svc-1', deviceId: 'dev-1', accountId: 'acct-1' })
  })
})
