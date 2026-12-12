import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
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

import { newConnection, getRoute, findLocalConnection, cleanOrphanConnections, opensToAnyone } from './connectionHelper'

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

describe('orphaned connections: pruned only where the cache says their target is gone', () => {
  const entry = (at: number, services?: string[]) =>
    services ? { at, item: { id: 'x', services: services.map(id => ({ id })) } } : { at }
  const saved = (id: string, deviceID?: string) => ({ id, deviceID } as IConnection)
  beforeEach(() => {
    forget.mockReset()
    state.accounts = { locks: {} }
    state.connections.all = [
      saved('kept', 'dk'),
      saved('tombstoned', 'dt'),
      saved('serviceGone', 'ds'),
      saved('leftOut', 'dl'),
      saved('unknown'),
    ]
    state.devices = {
      connections: {
        items: {
          '': { at: 3, ids: ['dk', 'ds'] },
          dk: entry(3, ['kept']),
          dt: entry(4),
          ds: entry(3, ['other']),
        },
      },
    }
  })
  afterEach(() => (state.devices = undefined))

  it('a target found gone, left out of a complete read, or read without the service goes; one held stays', () => {
    cleanOrphanConnections()
    // One with no device known (restored from the CLI) goes too, no device a complete read returned holding it.
    expect(forget.mock.calls.map(([id]) => id).sort()).toEqual(['leftOut', 'serviceGone', 'tombstoned', 'unknown'])
  })

  it('none a read newer than that found, in any cache, hidden or not, is pruned', () => {
    state.devices.A = { items: { d: { at: 5, item: { id: 'd', hidden: true, services: [{ id: 'tombstoned' }] } } } }
    cleanOrphanConnections(['tombstoned', 'leftOut'])
    expect(forget.mock.calls).toEqual([['leftOut']])
  })

  it('a service the same read found under another device is kept: it moved (r10)', () => {
    state.devices.connections.items.dv = { at: 4, item: { id: 'dv', services: [{ id: 'tombstoned' }] } }
    cleanOrphanConnections(['tombstoned'])
    expect(forget).not.toHaveBeenCalled()
  })

  it('none is pruned while an account is locked: what only it reaches is left out of every answer', () => {
    state.accounts = { locks: { ORG: { code: 'SSO_REQUIRED', accountId: 'ORG' } } }
    cleanOrphanConnections()
    expect(forget).not.toHaveBeenCalled()
  })
})

describe('a connection whose address anyone who has it can open', () => {
  const WEB = 8
  const types = {
    applicationTypes: {
      all: [
        { id: WEB, proxy: true },
        { id: 28, proxy: false },
      ],
    },
  } as any
  const web = { ...service(), typeID: WEB }
  const off = { id: 'service-1', enabled: false } as IConnection
  afterEach(() => {
    browser.hasBackend = true
  })

  it('is a web service’s through a public address: any in a browser, a public one in the app', () => {
    browser.hasBackend = false
    expect(opensToAnyone(types, web, off)).toBe(true)
    expect(opensToAnyone(types, web, undefined)).toBe(true)
    // Known by its connection alone, where its service is not loaded.
    expect(opensToAnyone(types, undefined, { ...off, typeID: WEB })).toBe(true)
    browser.hasBackend = true
    expect(opensToAnyone(types, web, { ...off, public: true })).toBe(true)
    expect(opensToAnyone(types, web, off)).toBe(false)
  })

  it('cannot be said until the cloud’s types are read, of a connection that would be public', () => {
    const unread = { applicationTypes: { all: [] } } as any
    browser.hasBackend = false
    expect(opensToAnyone(unread, web, off)).toBeUndefined()
    expect(opensToAnyone(unread, web, { ...off, enabled: true })).toBe(false)
    // A type the list read does not have is not proxied as web.
    expect(opensToAnyone(types, { ...web, typeID: 4 }, off)).toBe(false)
    browser.hasBackend = true
    expect(opensToAnyone(unread, web, off)).toBe(false)
  })

  it('is not one only the first device to connect can use, nor one on already', () => {
    browser.hasBackend = false
    expect(opensToAnyone(types, service(), off)).toBe(false)
    expect(opensToAnyone(types, web, { ...off, enabled: true })).toBe(false)
    expect(opensToAnyone(types, web, { ...off, connecting: true })).toBe(false)
    expect(opensToAnyone(types, web, { ...off, connectLink: true })).toBe(false)
  })
})
