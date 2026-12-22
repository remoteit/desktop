import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { DEFAULT_CONNECTION } from '@common/constants'

const {
  setConnection,
  graphQLConnect,
  graphQLSetLink,
  byId,
  web,
  ready,
  target,
  selected,
  clean,
  fetchConnections,
  adaptor,
  anyone,
  now,
} = vi.hoisted(() => ({
  anyone: vi.fn((..._args: any[]): boolean | undefined => false),
  now: { state: { read: true } as any },
  byId: vi.fn((..._args: any[]): any[] => []),
  web: vi.fn(async (): Promise<boolean | undefined> => false),
  ready: vi.fn(async (_id: string): Promise<any> => true),
  target: vi.fn((..._args: any[]): any => undefined),
  selected: vi.fn(),
  setConnection: vi.fn(),
  graphQLConnect: vi.fn(),
  graphQLSetLink: vi.fn(),
  clean: vi.fn(),
  fetchConnections: vi.fn(),
  adaptor: vi.fn((..._args: any[]): any[] => []),
}))

vi.mock('../services/browser', () => ({ default: { hasBackend: false } }))
vi.mock('../store', () => ({ store: { getState: () => now.state } }))
vi.mock('../constants', () => ({ REGEX_HIDDEN_PASSWORD: /^\*+$/ }))
vi.mock('../helpers/connectionHelper', () => ({
  setConnection,
  cleanOrphanConnections: clean,
  getFetchConnectionIds: () => ['service-1'],
  opensToAnyone: (...args: any[]) => anyone(...args),
}))
vi.mock('../services/graphQLMutation', () => ({ graphQLConnect, graphQLDisconnect: vi.fn(), graphQLSetLink }))
vi.mock('../services/graphQLDevice', () => ({
  graphQLFetchConnections: fetchConnections,
  graphQLDeviceAdaptor: (...args: any[]) => adaptor(...args),
}))
vi.mock('../selectors/applications', () => ({}))
vi.mock('./accounts', () => ({}))
vi.mock('../selectors/connections', () => ({ selectConnection: selected }))
vi.mock('../selectors/devices', () => ({ selectById: byId }))
const policy = vi.hoisted(() => vi.fn(async (): Promise<boolean | undefined> => true))
vi.mock('../services/deviceSessionInfo', () => ({ readPublicProxy: policy }))
vi.mock('../services/webAddress', () => ({
  WEB_ADDRESS_WAIT_MS: 5_000,
  decideWebAddress: web,
  readyWebAddress: ready,
  webTarget: target,
}))
vi.mock('../services/graphQLDaemon', () => ({ UNSUPPORTED: 'UNSUPPORTED' }))
vi.mock('../services/Controller', () => ({}))
vi.mock('../services/Heartbeat', () => ({ default: {} }))
vi.mock('../i18n', () => ({ default: { t: (_key: string, options: any) => options.defaultValue } }))

import { sentInOrder } from './accountScope'
import connectionsModel from './connections'
import { forgetAccounts } from './accountScope'

const connection: IConnection = { ...DEFAULT_CONNECTION, id: 'service-1', public: true, autoLaunch: true }

describe('connections — public proxy lifecycle', () => {
  let dispatch: { ui: { set: any; clearAutoLaunch: any }; connections: { proxyConnect: any; proxyDisconnect: any } }
  let effects: any

  beforeEach(() => {
    vi.clearAllMocks()
    dispatch = {
      ui: { set: vi.fn(), clearAutoLaunch: vi.fn() },
      connections: { proxyConnect: vi.fn(), proxyDisconnect: vi.fn() },
    }
    effects = (connectionsModel as any).effects(dispatch)
  })

  it('sets the auto launch intent when the user connects', async () => {
    await effects.connect(connection, {})

    expect(dispatch.ui.set).toHaveBeenCalledWith({ autoLaunch: connection.id })
  })

  it('drops a leftover intent when a bulk enable connects without launching', async () => {
    await effects.connect({ ...connection, autoStart: true }, {})

    expect(dispatch.ui.clearAutoLaunch).toHaveBeenCalledWith(connection.id)
  })

  it('drops the intent when the proxy connect fails', async () => {
    graphQLConnect.mockResolvedValueOnce('ERROR')

    await effects.proxyConnect(connection, { auth: { user: { id: 'USER' } } })

    expect(dispatch.ui.clearAutoLaunch).toHaveBeenCalledWith(connection.id)
  })

  it('keeps the intent when the proxy connect succeeds, which delivers ready with the host', async () => {
    graphQLConnect.mockResolvedValueOnce({ data: { data: { connect: { id: 's', host: 'h', timeout: 60 } } } })

    await effects.proxyConnect(connection, { auth: { user: { id: 'USER' } } })

    expect(dispatch.ui.clearAutoLaunch).not.toHaveBeenCalled()
    expect(setConnection).toHaveBeenLastCalledWith(expect.objectContaining({ ready: true, connected: true, host: 'h' }))
  })

  it('drops the intent on disconnect', async () => {
    await effects.disconnect({ connection })

    expect(dispatch.ui.clearAutoLaunch).toHaveBeenCalledWith(connection.id)
  })

  it("clears ready on a user disconnect so the ended session's host isn't offered", async () => {
    await effects.proxyDisconnect({ ...connection, enabled: true, connected: true, ready: true, sessionId: 's' })

    expect(setConnection).toHaveBeenLastCalledWith(
      expect.objectContaining({ ready: false, connected: false, enabled: false })
    )
  })
})

/* The one place a connection whose address anyone who has it can open is asked about (helpers/connectionHelper
   opensToAnyone): whatever asked for it — a page, a row, a chip, a request on arrival — is held until the person says
   yes (components/PublicAddressConfirm). */
describe('a connection whose address anyone who has it can open', () => {
  const dispatch = {
    ui: { set: vi.fn(), clearAutoLaunch: vi.fn() },
    connections: { proxyConnect: vi.fn() },
    applicationTypes: { fetchAll: vi.fn() },
  }
  const connect = (set: object = {}, state: object = {}) =>
    (connectionsModel as any).effects(dispatch).connect({ ...connection, name: 'pi - web', ...set }, state)

  beforeEach(() => {
    vi.clearAllMocks()
    anyone.mockReturnValue(true)
    now.state = {}
    dispatch.applicationTypes.fetchAll.mockResolvedValue(undefined)
    byId.mockReturnValue([{ id: 'service-1', name: 'Web', state: 'active' }])
  })
  afterEach(() => {
    anyone.mockReturnValue(false)
    byId.mockReturnValue([])
  })

  it('does not confirm or create a legacy proxy when the policy disables it', async () => {
    target.mockReturnValueOnce({ id: 'service-1', deviceID: 'device-1', web: false })
    policy.mockResolvedValueOnce(false)
    expect(await connect()).toBe(false)
    expect(dispatch.connections.proxyConnect).not.toHaveBeenCalled()
    expect(dispatch.ui.set).toHaveBeenCalledWith({ errorMessage: expect.stringContaining('Public proxy is off') })
  })

  it.each([false, undefined])('checks a cold legacy auto-start before proxying (%s)', async allowed => {
    target.mockReturnValueOnce({ id: 'service-1', deviceID: 'device-1', web: true })
    policy.mockResolvedValueOnce(allowed)
    expect(await connect({ autoStart: true })).toBe(false)
    expect(policy).toHaveBeenCalledWith('device-1', 'service-1')
    expect(dispatch.connections.proxyConnect).not.toHaveBeenCalled()
    expect(setConnection).toHaveBeenCalledWith(expect.objectContaining({ enabled: false, error: expect.anything() }))
  })

  it('is asked about first: nothing is connected, and no launch is left waiting', async () => {
    expect(await connect({ connectOnReady: true })).toBe(false)
    expect(dispatch.connections.proxyConnect).not.toHaveBeenCalled()
    expect(dispatch.ui.set.mock.calls).toEqual([
      [{ publicAddressAsked: { connection: expect.objectContaining({ id: 'service-1' }), name: 'Web' } }],
    ])
    expect(anyone).toHaveBeenCalledWith({}, expect.objectContaining({ id: 'service-1' }), expect.anything())
  })

  it('is connected on the person’s yes, which is not kept on it', async () => {
    expect(await connect({ asked: true })).not.toBe(false)
    expect(dispatch.connections.proxyConnect).toHaveBeenCalledOnce()
    expect(dispatch.connections.proxyConnect.mock.calls[0][0]).not.toHaveProperty('asked')
    expect(dispatch.ui.set).not.toHaveBeenCalledWith(expect.objectContaining({ publicAddressAsked: expect.anything() }))
  })

  it('started meanwhile by something else, the yes starts no second one', async () => {
    // As it is when the yes is acted on, not as it was when the connection was asked for.
    const on = (set: object) => (now.state = { connections: { all: [{ id: 'service-1', ...set }] } })
    on({ enabled: true })
    expect(await connect({ asked: true })).toBe(false)
    on({ connecting: true })
    expect(await connect({ asked: true })).toBe(false)
    expect(dispatch.connections.proxyConnect).not.toHaveBeenCalled()
    on({ enabled: false })
    expect(await connect({ asked: true })).not.toBe(false)
    expect(dispatch.connections.proxyConnect).toHaveBeenCalledOnce()
  })

  it('one being asked about is not replaced by another asked for meanwhile', async () => {
    now.state = { ui: { publicAddressAsked: { connection: { id: 'other' }, name: 'Other' } } }
    expect(await connect()).toBe(false)
    expect(dispatch.ui.set).not.toHaveBeenCalled()
    expect(dispatch.connections.proxyConnect).not.toHaveBeenCalled()
  })

  it('where whether it is one is not known, that is read first, and it is asked about by what was read', async () => {
    anyone.mockReturnValueOnce(undefined).mockReturnValue(true)
    expect(await connect()).toBe(false)
    expect(dispatch.applicationTypes.fetchAll).toHaveBeenCalledOnce()
    expect(dispatch.ui.set).toHaveBeenCalledWith({ publicAddressAsked: expect.anything() })
    expect(dispatch.connections.proxyConnect).not.toHaveBeenCalled()

    anyone.mockReturnValueOnce(undefined).mockReturnValue(false)
    expect(await connect()).not.toBe(false)
    expect(dispatch.connections.proxyConnect).toHaveBeenCalledOnce()
  })

  it('a read that does not answer is not waited on for good: nothing is connected, and that is said', async () => {
    vi.useFakeTimers()
    anyone.mockReturnValue(undefined)
    dispatch.applicationTypes.fetchAll.mockReturnValue(new Promise(() => {}))
    const connecting = connect()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await connecting).toBe(false)
    vi.useRealTimers()
    expect(dispatch.connections.proxyConnect).not.toHaveBeenCalled()
    expect(dispatch.ui.set).toHaveBeenCalledWith({ errorMessage: expect.stringContaining('Could not check') })
  })

  it('where it could not be read nothing is connected, and that is said', async () => {
    anyone.mockReturnValue(undefined)
    expect(await connect()).toBe(false)
    expect(dispatch.connections.proxyConnect).not.toHaveBeenCalled()
    expect(dispatch.ui.set.mock.calls).toEqual([
      [{ errorMessage: 'Could not check how this service opens, so it was not connected. Try again.' }],
    ])
  })

  it('one of a network’s started together is not asked about', async () => {
    await connect({ autoStart: true })
    expect(dispatch.connections.proxyConnect).toHaveBeenCalledOnce()
  })

  it('any other is connected with nothing asked', async () => {
    anyone.mockReturnValue(false)
    await connect()
    expect(dispatch.connections.proxyConnect).toHaveBeenCalledOnce()
  })

  it('one opened at its web address is not asked about: it has no connection', async () => {
    target.mockReturnValue({ id: 'service-1', deviceID: 'device-1', web: true })
    web.mockResolvedValue(true)
    expect(await connect()).toBe(false)
    expect(dispatch.ui.set).not.toHaveBeenCalledWith(expect.objectContaining({ publicAddressAsked: expect.anything() }))
    target.mockReturnValue(undefined)
    web.mockResolvedValue(false)
  })
})

describe('connections — persistent links', () => {
  let dispatch: any
  let effects: any

  beforeEach(() => {
    vi.clearAllMocks()
    dispatch = {
      connections: { updateConnection: vi.fn(), patchConnection: vi.fn() },
      devices: { fetchSingleFull: vi.fn() },
    }
    effects = (connectionsModel as any).effects(dispatch)
  })

  it("shows graphql's reason when it refuses the link", async () => {
    graphQLSetLink.mockResolvedValueOnce({
      reason:
        'A password protects web (HTTPS) links only — this service is not a web one, so its link cannot have a password',
    })

    await effects.setConnectLink(
      { ...connection, enabled: true, password: 'secret' },
      { auth: { user: { id: 'USER' } } }
    )

    expect(dispatch.connections.patchConnection).toHaveBeenCalledWith({
      id: connection.id,
      error: {
        message:
          'A password protects web (HTTPS) links only — this service is not a web one, so its link cannot have a password',
      },
      updating: false,
    })
  })

  it('falls back to the generic failure when there is no reason', async () => {
    graphQLSetLink.mockResolvedValueOnce('ERROR')

    await effects.setConnectLink({ ...connection, enabled: true }, { auth: { user: { id: 'USER' } } })

    expect(dispatch.connections.patchConnection).toHaveBeenCalledWith(
      expect.objectContaining({ error: { message: 'Persistent connection update failed. Please contact support.' } })
    )
  })
})

/* A web service opened at its web address has no connection: from wherever one is asked for with no click, its page is
   gone to; and one of a network's started together is made ready, with nothing opened. */
describe('connecting to a service opened at its web address', () => {
  const dispatch = {
    ui: { set: vi.fn(), clearAutoLaunch: vi.fn() },
    connections: { proxyConnect: vi.fn(), connect: vi.fn(), set: vi.fn(), checkQueue: vi.fn() },
  }
  const effects = () => (connectionsModel as any).effects(dispatch)
  const connect = (set: Partial<IConnection> = {}) =>
    effects().connect({ ...connection, autoLaunch: undefined, error: undefined, ...set }, {})
  let open: any

  beforeEach(() => {
    vi.clearAllMocks()
    byId.mockReturnValue([{ id: 'service-1', deviceID: 'device-1', state: 'active' }])
    target.mockImplementation((_state, service) => ({ id: service.id, deviceID: service.deviceID, web: true }))
    web.mockResolvedValue(true)
    ready.mockResolvedValue(true)
    open = vi.spyOn(window, 'open').mockReturnValue(null)
    window.location.hash = '#/devices'
  })
  afterEach(() => {
    byId.mockReturnValue([])
    target.mockReturnValue(undefined)
    web.mockResolvedValue(false)
    window.location.hash = ''
    open.mockRestore()
  })

  it('goes to its page, opening and making nothing', async () => {
    expect(await connect({ autoLaunch: true })).toBe(false)
    expect(dispatch.connections.proxyConnect).not.toHaveBeenCalled()
    expect(dispatch.ui.clearAutoLaunch).toHaveBeenCalledWith('service-1')
    expect(dispatch.ui.set.mock.calls).toEqual([[{ redirect: '/devices/device-1/service-1/connect' }]])
    expect(ready).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
  })

  it('goes nowhere from its own page', async () => {
    window.location.hash = '#/connections/service-1'
    expect(await connect()).toBe(false)
    expect(dispatch.ui.set).not.toHaveBeenCalled()
    expect(dispatch.connections.proxyConnect).not.toHaveBeenCalled()
  })

  it('is made ready where it is started with others: nothing opened, gone to, connected or kept as a connection', async () => {
    expect(await connect({ autoStart: true, enabled: true, autoLaunch: true })).toBe(false)
    expect(ready).toHaveBeenCalledExactlyOnceWith('service-1')
    expect(open).not.toHaveBeenCalled()
    expect(dispatch.ui.set).not.toHaveBeenCalled()
    expect(dispatch.connections.proxyConnect).not.toHaveBeenCalled()
    expect(setConnection).not.toHaveBeenCalled()
  })

  it('a failure is shown on it, as no enabled connection, and is cleared by one that is made ready', async () => {
    ready.mockResolvedValue({ reason: 'No proxy is in service' })
    await connect({ autoStart: true, enabled: true })
    expect(setConnection).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: 'service-1', enabled: false, error: { message: 'No proxy is in service' } })
    )
    ready.mockResolvedValue({ reason: '' })
    await connect({ autoStart: true, enabled: true })
    expect(setConnection.mock.lastCall![0].error.message).toBe('Couldn’t open the web address. Try again.')
    ready.mockResolvedValue(true)
    await connect({ autoStart: true, enabled: true, error: { message: 'No proxy is in service' } })
    expect(setConnection.mock.lastCall![0]).toMatchObject({ enabled: false, error: undefined })
    expect(dispatch.connections.proxyConnect).not.toHaveBeenCalled()
  })

  it('one that could not be checked is not connected: that is said, once, and it is checked again when asked again', async () => {
    web.mockResolvedValue(undefined)
    expect(await connect({ autoLaunch: true })).toBe(false)
    expect(dispatch.ui.set.mock.calls).toEqual([
      [{ errorMessage: 'Could not check how this service opens, so it was not connected. Try again.' }],
    ])
    expect(dispatch.ui.clearAutoLaunch).toHaveBeenCalledWith('service-1')
    expect(dispatch.connections.proxyConnect).not.toHaveBeenCalled()
    expect(setConnection).not.toHaveBeenCalled()
    expect(ready).not.toHaveBeenCalled()
    expect(web).toHaveBeenCalledOnce()
    web.mockResolvedValue(false)
    expect(await connect()).not.toBe(false)
    expect(dispatch.connections.proxyConnect).toHaveBeenCalledOnce()
  })

  it('and where it is started with others, on it alone, as no enabled connection', async () => {
    web.mockResolvedValue(undefined)
    expect(await connect({ autoStart: true, enabled: true })).toBe(false)
    expect(setConnection).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        id: 'service-1',
        enabled: false,
        autoStart: undefined,
        error: { message: 'Could not check how this service opens, so it was not connected. Try again.' },
      })
    )
    expect(dispatch.ui.set).not.toHaveBeenCalled()
    expect(dispatch.connections.proxyConnect).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
  })

  it('any other is connected as ever', async () => {
    web.mockResolvedValue(false)
    expect(await connect({ autoStart: true })).not.toBe(false)
    expect(await connect()).not.toBe(false)
    expect(dispatch.connections.proxyConnect).toHaveBeenCalledTimes(2)
    expect(ready).not.toHaveBeenCalled()
    expect(dispatch.ui.set).not.toHaveBeenCalled()
  })

  it('one of a type not known yet is decided of too: its list may say it is web', async () => {
    target.mockReturnValue({ id: 'service-1', web: undefined, type: 48 })
    web.mockResolvedValue(undefined)
    expect(await connect()).toBe(false)
    expect(dispatch.connections.proxyConnect).not.toHaveBeenCalled()
    web.mockResolvedValue(false)
    await connect()
    expect(dispatch.connections.proxyConnect).toHaveBeenCalledOnce()
  })

  it('a service that is not web is connected with nothing asked', async () => {
    target.mockReturnValue({ id: 'service-1', web: false })
    await connect()
    expect(web).not.toHaveBeenCalled()
    expect(dispatch.connections.proxyConnect).toHaveBeenCalledOnce()
  })

  it('an API without it after all connects it as ever', async () => {
    ready.mockResolvedValue('UNSUPPORTED')
    await connect({ autoStart: true })
    expect(dispatch.connections.proxyConnect).toHaveBeenCalledOnce()
  })

  it('of a network’s started together, each web one is made ready once, a failed one alone failing, the others connected', async () => {
    byId.mockImplementation((_state: any, _account: any, id: string) => [{ id, deviceID: 'device-1', state: 'active' }])
    selected.mockImplementation((_state: any, service: any) => ({
      ...connection,
      id: service.id,
      enabled: false,
      error: undefined,
    }))
    target.mockImplementation((_state, service) => ({ id: service.id, web: service.id.startsWith('web') }))
    ready.mockImplementation(async (id: string) => (id === 'web-2' ? { reason: 'No access' } : true))
    const running: Promise<unknown>[] = []
    const state = { connections: { queue: [] as any[] } }
    dispatch.connections.set.mockImplementation(async (set: any) => Object.assign(state.connections, set))
    dispatch.connections.connect.mockImplementation((c: any) => running.push(effects().connect(c, state)))
    vi.useFakeTimers()
    dispatch.connections.checkQueue.mockImplementation(() => effects().checkQueue(undefined, state))
    await effects().queueEnable({ serviceIds: ['web-1', 'ssh', 'web-2', 'web-3'], enabled: true })
    await vi.advanceTimersByTimeAsync(2_000)
    vi.useRealTimers()
    await Promise.all(running)
    expect(ready.mock.calls).toEqual([['web-1'], ['web-2'], ['web-3']])
    expect(dispatch.connections.proxyConnect.mock.calls.map(([c]: any) => c.id)).toEqual(['ssh'])
    expect(setConnection.mock.calls.map(([c]: any) => [c.id, c.enabled, c.error.message])).toEqual([
      ['web-2', false, 'No access'],
    ])
    expect(open).not.toHaveBeenCalled()
    expect(dispatch.ui.set.mock.calls.filter(([set]: any) => set.redirect)).toEqual([])

    // Stopped together: nothing of it to stop.
    dispatch.connections.connect.mockClear()
    await effects().queueEnable({ serviceIds: ['web-1'], enabled: false })
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(dispatch.connections.connect).not.toHaveBeenCalled()
    selected.mockReset()
  })
})

describe('the devices of saved connections read again', () => {
  const state = { auth: { user: { id: 'U' } }, user: { id: 'U' }, connections: { all: [{ id: 'service-1' }] } }
  const answered = { data: { data: { login: { device: [] } } } }

  it('drops a connection no device answered for, unless asked not to', async () => {
    const dispatch = {
      accounts: { truncateMergeDevices: vi.fn(), fetchAccess: vi.fn(async () => true) },
      connections: { set: vi.fn(), gone: vi.fn(async (ids: string[]) => ids), sameTargets: vi.fn(async () => true) },
    }
    const effects = (connectionsModel as any).effects(dispatch)
    clean.mockReset()
    fetchConnections.mockResolvedValue(answered)
    await effects.fetch(undefined, state)
    expect(clean).toHaveBeenCalledWith(['service-1'])
    clean.mockReset()
    await effects.fetch({ prune: false }, state)
    expect(clean).not.toHaveBeenCalled()
  })

  it('prunes nothing where an account was forgotten or let in while its devices were written', async () => {
    const dispatch = {
      accounts: { truncateMergeDevices: vi.fn(async () => forgetAccounts(['ORG'])) },
      connections: { set: vi.fn(), gone: vi.fn(async (ids: string[]) => ids), sameTargets: vi.fn(async () => true) },
    }
    const effects = (connectionsModel as any).effects(dispatch)
    clean.mockReset()
    fetchConnections.mockResolvedValue(answered)
    await effects.fetch(undefined, state)
    expect(clean).not.toHaveBeenCalled()
  })

  it('a read an earlier refresh made, answering after a newer one, writes with its own older stamp', async () => {
    const dispatch = {
      accounts: { truncateMergeDevices: vi.fn(), fetchAccess: vi.fn(async () => true) },
      connections: { set: vi.fn(), gone: vi.fn(async () => []), sameTargets: vi.fn(async () => true) },
    }
    const effects = (connectionsModel as any).effects(dispatch)
    let older: (value: unknown) => void = () => {}
    fetchConnections
      .mockReturnValueOnce(sentInOrder(() => new Promise(resolve => (older = resolve))))
      .mockImplementationOnce(() => sentInOrder(async () => answered))
    const first = effects.fetch(undefined, state)
    await effects.fetch(undefined, state)
    older({ data: { data: { login: { device: [] } } } })
    await first
    // Through the cache (models/itemCache): the older answer, stamped as sent, changes nothing the newer wrote.
    const [[newer], [earlier]] = dispatch.accounts.truncateMergeDevices.mock.calls
    expect(earlier.at).toBeLessThan(newer.at)
  })

  it('prunes only once access is read again: an organization newly locked leaves its devices out first', async () => {
    const order: string[] = []
    const dispatch = {
      accounts: {
        truncateMergeDevices: vi.fn(),
        fetchAccess: vi.fn(async () => (order.push('access'), true)),
      },
      connections: { set: vi.fn(), gone: vi.fn(async (ids: string[]) => ids), sameTargets: vi.fn(async () => true) },
    }
    const effects = (connectionsModel as any).effects(dispatch)
    clean.mockReset()
    clean.mockImplementation(() => order.push('prune'))
    fetchConnections.mockResolvedValue(answered)
    await effects.fetch(undefined, state)
    expect(order).toEqual(['access', 'prune'])
  })

  it('prunes nothing where access could not be read again', async () => {
    const dispatch = {
      accounts: { truncateMergeDevices: vi.fn(), fetchAccess: vi.fn(async () => false) },
      connections: { set: vi.fn(), gone: vi.fn(async (ids: string[]) => ids), sameTargets: vi.fn(async () => true) },
    }
    const effects = (connectionsModel as any).effects(dispatch)
    clean.mockReset()
    fetchConnections.mockResolvedValue(answered)
    await effects.fetch(undefined, state)
    expect(clean).not.toHaveBeenCalled()
  })

  it('prunes by an answer given after access was read: the first, under a lock since lifted, is read again', async () => {
    const dispatch = {
      accounts: { truncateMergeDevices: vi.fn(), fetchAccess: vi.fn(async () => true) },
      connections: { set: vi.fn(), gone: vi.fn(async (ids: string[]) => ids), sameTargets: vi.fn(async () => true) },
    }
    const effects = (connectionsModel as any).effects(dispatch)
    clean.mockReset()
    fetchConnections.mockReset()
    fetchConnections.mockResolvedValue(answered)
    await effects.fetch(undefined, state)
    expect(fetchConnections).toHaveBeenCalledTimes(2)
    expect(clean).toHaveBeenCalledTimes(1)
  })

  it('reads access and the devices again only where the first answer leaves a connection unanswered', async () => {
    const dispatch = {
      accounts: { truncateMergeDevices: vi.fn(), fetchAccess: vi.fn(async () => true) },
      connections: { set: vi.fn(), gone: vi.fn(async (ids: string[]) => ids), sameTargets: vi.fn(async () => true) },
    }
    const effects = (connectionsModel as any).effects(dispatch)
    fetchConnections.mockReset()
    fetchConnections.mockResolvedValue({ data: { data: { login: { device: [{ id: 'd' }] } } } })
    adaptor.mockReturnValueOnce([{ id: 'd', services: [{ id: 'service-1' }] }])
    // Its device held now: no connection unanswered.
    dispatch.connections.gone = vi.fn(async () => [])
    await effects.fetch(undefined, state)
    expect(dispatch.accounts.fetchAccess).not.toHaveBeenCalled()
    expect(fetchConnections).toHaveBeenCalledTimes(1)
  })
})
