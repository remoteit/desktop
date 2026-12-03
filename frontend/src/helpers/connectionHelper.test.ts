import { describe, it, expect, vi, beforeEach } from 'vitest'
import { DEFAULT_SERVICE } from '@common/constants'

const { browser, state, forget } = vi.hoisted(() => ({
  forget: vi.fn(),
  browser: { hasBackend: true },
  state: {
    user: { attributes: {} as ILookup<any> },
    connections: { all: [] as IConnection[] },
    ui: {} as ILookup<any>,
    accounts: {} as ILookup<any>,
  } as any,
}))

vi.mock('../services/browser', () => ({ default: browser }))
vi.mock('../services/Controller', () => ({ emit: vi.fn() }))
vi.mock('../constants', () => ({}))
vi.mock('../store', () => ({ store: { getState: () => state, dispatch: { connections: { forget } } } }))
vi.mock('../selectors/connections', () => ({}))
vi.mock('../selectors/accounts', () => ({ selectActiveUser: () => ({ id: 'user-1', email: 'user@example.com' }) }))
vi.mock('../selectors/devices', () => ({ getAllDevices: vi.fn(), selectById: () => [] }))

import { newConnection, getRoute, findLocalConnection, cleanOrphanConnections } from './connectionHelper'
import { getAllDevices } from '../selectors/devices'

const service = (route?: IRouteType): IService => ({
  ...DEFAULT_SERVICE,
  id: 'service-1',
  deviceID: 'device-1',
  typeID: 28,
  attributes: route ? { route } : {},
})

describe('newConnection route defaults', () => {
  beforeEach(() => {
    browser.hasBackend = true
    state.user.attributes = {}
  })

  it('uses adaptive routing when nothing is set', () => {
    expect(getRoute(newConnection(service()))).toBe('failover')
  })

  it.each<IRouteType>(['p2p', 'proxy', 'public'])('applies the service default route %s', route => {
    expect(getRoute(newConnection(service(route)))).toBe(route)
  })

  it('applies the connection type default route', () => {
    state.user.attributes = { connectionDefaults: { 28: { route: 'proxy' } } }
    expect(getRoute(newConnection(service()))).toBe('proxy')
  })

  it('lets the service default route override the connection type default', () => {
    state.user.attributes = { connectionDefaults: { 28: { route: 'proxy' } } }
    expect(getRoute(newConnection(service('p2p')))).toBe('p2p')
  })

  it('always uses the public proxy without a backend', () => {
    browser.hasBackend = false
    expect(getRoute(newConnection(service()))).toBe('public')
    expect(getRoute(newConnection(service('p2p')))).toBe('public')
  })
})

describe('findLocalConnection', () => {
  const all = [
    { id: 'svc-a', sessionId: undefined },
    { id: 'svc-b', sessionId: 's-1' },
  ] as unknown as IConnection[]
  const at = { connections: { all } } as any

  it('finds the service, or the session the event names', () => {
    expect(findLocalConnection(at, 'svc-a', undefined)?.id).toBe('svc-a')
    expect(findLocalConnection(at, 'other', 's-1')?.id).toBe('svc-b')
  })

  it('never matches a connection with no session to an event that names none', () => {
    expect(findLocalConnection(at, 'svc-c', undefined)).toBeUndefined()
  })
})

describe('orphaned connections', () => {
  beforeEach(() => {
    forget.mockReset()
    vi.mocked(getAllDevices).mockReturnValue([{ id: 'd', services: [{ id: 'kept' }] }] as any)
  })

  it('a connection whose device no account lists is forgotten', () => {
    state.accounts = { locks: {} }
    state.connections.all = [{ id: 'kept' }, { id: 'gone' }] as IConnection[]
    cleanOrphanConnections(['kept', 'gone'])
    expect(forget).toHaveBeenCalledTimes(1)
    expect(forget).toHaveBeenCalledWith('gone')
  })

  it('none a read newer than the confirming one found, hidden or not, is pruned (r3)', () => {
    state.accounts = { locks: {} }
    state.connections.all = [{ id: 'kept' }, { id: 'gone' }, { id: 'found' }] as IConnection[]
    state.devices = { A: { items: { D: { at: 5, item: { id: 'D', hidden: true, services: [{ id: 'found' }] } } } } }
    cleanOrphanConnections(['kept', 'gone', 'found'], 4)
    expect(forget.mock.calls).toEqual([['gone']])
    state.devices = undefined
  })

  it('none is pruned while an account is locked: what only it reaches is left out of every answer', () => {
    state.accounts = { locks: { ORG: { code: 'SSO_REQUIRED', accountId: 'ORG' } } }
    cleanOrphanConnections(['kept', 'gone'])
    expect(forget).not.toHaveBeenCalled()
  })
})
