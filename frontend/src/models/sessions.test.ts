import { describe, it, expect, vi } from 'vitest'

vi.mock('./accounts', () => ({ getAccountIds: vi.fn() }))
vi.mock('../services/graphQLRequest', () => ({ graphQLFetchSessions: vi.fn() }))
vi.mock('../services/graphQLMutation', () => ({ graphQLDisconnect: vi.fn() }))
vi.mock('../helpers/connectionHelper', () => ({
  setConnection: vi.fn(),
  getManufacturerType: vi.fn(() => 'NONE'),
  getManufacturerUser: vi.fn(() => undefined),
}))
vi.mock('./applicationTypes', () => ({ isReverseProxy: vi.fn(() => false) }))
vi.mock('@common/nameHelper', () => ({ combinedName: (service: any, device: any) => `${device.name} - ${service.name}` }))

import sessionsModel from './sessions'

const session = (id: string, target: any) => ({
  id,
  timestamp: '2026-12-15T12:00:00Z',
  source: 'NORMAL',
  endpoint: { proxy: false, platform: 1, manufacturer: 0, geo: null },
  user: { id: 'user-1', email: 'person@example.com' },
  target,
})

const target = {
  id: 'service-1',
  name: 'ssh',
  platform: 1,
  application: 28,
  owner: { id: 'user-1' },
  device: { id: 'device-1', name: 'pi' },
}

describe('sessions — parseSessions', () => {
  const effects = (sessionsModel as any).effects({})

  it('skips a session whose target or target device is gone, and keeps the rest', async () => {
    const parsed = await effects.parseSessions(
      {
        accountId: 'user-1',
        data: [
          session('no-device', { ...target, owner: null, device: null }),
          session('no-target', null),
          session('ok', target),
        ],
      },
      {}
    )

    expect(parsed.map((s: ISession) => s.id)).toEqual(['ok'])
    expect(parsed[0].target).toMatchObject({ id: 'service-1', deviceId: 'device-1', accountId: 'user-1' })
  })
})

describe('sessions — removeSession', () => {
  const { removeSession } = (sessionsModel as any).reducers
  const all = () => [{ id: 'first' }, { id: 'last' }]

  it('removes the session that ended', () => {
    expect(removeSession({ all: all() }, 'first').all).toEqual([{ id: 'last' }])
  })

  it('changes nothing for a session it does not hold', () => {
    expect(removeSession({ all: all() }, 'not-held').all).toEqual(all())
  })
})
