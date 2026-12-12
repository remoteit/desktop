import { describe, it, expect, vi, beforeEach } from 'vitest'
import { DEFAULT_CONNECTION } from '@common/constants'

const {
  setConnection,
  setSession,
  selectById,
  fetchSingleFull,
  fetchDevices,
  setDevice,
  patch,
  sortByState,
  cleanupFor,
  state,
} = vi.hoisted(() => ({
  cleanupFor: vi.fn(),
  setConnection: vi.fn(),
  setSession: vi.fn(),
  selectById: vi.fn(),
  fetchSingleFull: vi.fn(),
  fetchDevices: vi.fn(),
  setDevice: vi.fn(),
  patch: vi.fn(),
  sortByState: vi.fn(),
  state: { current: {} as any },
}))

vi.mock('./Network', () => ({ default: {} }))
vi.mock('../selectors/scripting', () => ({}))
vi.mock('../models/accounts', () => ({ getAccountIds: (s: any) => s.accountIds || [] }))
vi.mock('../helpers/apiHelper', () => ({}))
vi.mock('./oidc', () => ({}))
vi.mock('../constants', () => ({}))
vi.mock('../store', () => ({
  store: {
    getState: () => state.current,
    dispatch: {
      sessions: { setSession, removeSession: vi.fn() },
      devices: { fetchSingleFull, fetchDevices, sortByState, cleanupFor, patch },
      accounts: { setDevice },
    },
  },
}))
vi.mock('./Notifications', () => ({}))
vi.mock('../selectors/devices', () => ({ selectById }))
vi.mock('../helpers/connectionHelper', () => ({ setConnection }))
vi.mock('../selectors/accounts', () => ({}))
vi.mock('./graphQL', () => ({}))
vi.mock('./browser', () => ({}))
vi.mock('./Controller', () => ({ emit: vi.fn() }))

import cloudController from './cloudController'
import { heldRows, listOf } from '../test/cacheState'

const event = (type: string, state: string, connection: IConnection) =>
  ({
    type,
    state,
    timestamp: 1,
    sessionId: 'session-1',
    target: [{ id: connection.id, connection }],
  } as unknown as ICloudEvent)

describe('cloudController — local connection updates', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.current = {}
  })

  it('leaves an in-flight public connect to proxyConnect but still records the session', () => {
    cloudController.update(
      event('DEVICE_CONNECT', 'connected', { ...DEFAULT_CONNECTION, id: 'a', public: true, connecting: true })
    )

    expect(setConnection).not.toHaveBeenCalled()
    expect(setSession).toHaveBeenCalledWith(expect.objectContaining({ id: 'session-1' }))
  })

  it('marks a settled public connection connected', () => {
    cloudController.update(event('DEVICE_CONNECT', 'connected', { ...DEFAULT_CONNECTION, id: 'b', public: true }))

    expect(setConnection).toHaveBeenCalledWith(expect.objectContaining({ id: 'b', connected: true }))
  })

  it('still updates a connecting peer to peer connection', () => {
    cloudController.update(event('DEVICE_CONNECT', 'connected', { ...DEFAULT_CONNECTION, id: 'c', connecting: true }))

    expect(setConnection).toHaveBeenCalledWith(expect.objectContaining({ id: 'c', connected: true }))
  })

  it("clears ready when a public session ends so its host isn't offered", () => {
    cloudController.update(
      event('DEVICE_CONNECT', 'disconnected', { ...DEFAULT_CONNECTION, id: 'd', public: true, ready: true })
    )

    expect(setConnection).toHaveBeenCalledWith(expect.objectContaining({ id: 'd', enabled: false, ready: false }))
  })

  it('writes the connection only when its online state changes', () => {
    cloudController.update(event('DEVICE_STATE', 'active', { ...DEFAULT_CONNECTION, id: 'e', online: true }))
    expect(setConnection).not.toHaveBeenCalled()

    cloudController.update(event('DEVICE_STATE', 'inactive', { ...DEFAULT_CONNECTION, id: 'f', online: true }))
    expect(setConnection).toHaveBeenCalledWith(expect.objectContaining({ id: 'f', online: false }))
  })
})

describe('cloudController — a service state for a service not here yet', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.current = {}
  })

  const serviceEvent = (state: string) =>
    ({
      type: 'DEVICE_STATE',
      state,
      timestamp: 1,
      target: [{ id: 'VNC', deviceId: 'MAC', accountId: 'acct' }],
    } as unknown as ICloudEvent)

  it('reads its device again when the device is loaded', () => {
    selectById.mockReturnValue([undefined, { id: 'MAC', services: [] }])
    cloudController.update(serviceEvent('active'))

    expect(selectById).toHaveBeenCalledWith(expect.anything(), undefined, 'MAC')
    expect(fetchSingleFull).toHaveBeenCalledWith({ id: 'MAC', hidden: true, silent: true, accountId: 'acct' })
  })

  it('leaves a device that is not loaded alone', () => {
    selectById.mockReturnValue([undefined, undefined])
    cloudController.update(serviceEvent('active'))

    expect(fetchSingleFull).not.toHaveBeenCalled()
  })
})

describe('cloudController — frames that are not events', () => {
  it("takes the socket's OK acknowledgement without a parsing warning or an event", () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const handled = vi.spyOn(cloudController, 'handleParsed')
    cloudController.onMessage({ data: 'OK' })

    expect(warn).not.toHaveBeenCalled()
    expect(handled).not.toHaveBeenCalled()
    warn.mockRestore()
    handled.mockRestore()
  })

  it('still warns about a frame that is not JSON', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    cloudController.onMessage({ data: 'garbage' })

    expect(warn).toHaveBeenCalledWith('Event parsing error', expect.anything(), expect.anything())
    warn.mockRestore()
  })
})

// A device the user owns and shares with their organization is in both accounts' lists; an event about it comes once.
describe('cloudController — every account copy of a device', () => {
  const device = (accountId: string) => ({ id: 'MAC', accountId, state: 'inactive', services: [{ id: 'VNC' }] })
  beforeEach(() => {
    vi.clearAllMocks()
    state.current = {
      accountIds: ['me', 'org'],
      devices: {
        me: heldRows([device('me')]),
        org: heldRows([device('org')]),
        gone: heldRows([device('gone')]),
      },
    }
  })

  it('applies a device state event to the copy in each account that holds it', () => {
    cloudController.update({
      type: 'DEVICE_STATE',
      state: 'active',
      timestamp: 10,
      target: [{ id: 'MAC', deviceId: 'MAC', accountId: 'me', device: device('me') }],
    } as unknown as ICloudEvent)

    // Its presence alone, in each copy: a read of the whole device out now still lands (models/itemCache).
    expect(patch).toHaveBeenCalledTimes(2)
    for (const accountId of ['me', 'org'])
      expect(patch).toHaveBeenCalledWith(
        expect.objectContaining({ accountId, id: 'MAC', paths: { state: 'active', onlineSince: 10 } })
      )
    expect(sortByState).toHaveBeenCalledWith('org')
  })

  it('records a new session in each account that holds the device', () => {
    cloudController.update({
      type: 'DEVICE_CONNECT',
      state: 'connected',
      timestamp: 11,
      sessionId: 'session-9',
      target: [{ id: 'VNC', deviceId: 'MAC', accountId: 'me' }],
    } as unknown as ICloudEvent)

    expect(setSession.mock.calls.map(([s]) => s.target.accountId).sort()).toEqual(['me', 'org'])
  })

  it('reads a refreshed device again in each account, every one of several', () => {
    const target = (id: string) => ({ id, deviceId: id, typeID: 35, accountId: 'me', device: { id } })
    state.current.devices.org = heldRows([...listOf(state.current.devices.org), { id: 'PI', services: [] }])
    cloudController.update({
      type: 'DEVICE_REFRESH',
      timestamp: 12,
      target: [target('MAC'), target('PI')],
    } as unknown as ICloudEvent)

    expect(fetchDevices).toHaveBeenCalledWith({ ids: ['MAC'], accountId: 'me' })
    expect(fetchDevices).toHaveBeenCalledWith({ ids: ['MAC', 'PI'], accountId: 'org' })
  })
})

describe('cloudController — a share ended', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.current = { accountIds: ['me', 'org-a', 'org-b'] }
  })

  it('takes the device from the accounts the share was with, here, and no others', () => {
    cloudController.update({
      type: 'DEVICE_SHARE',
      action: 'remove',
      authUserId: 'me',
      actor: { id: 'owner' },
      timestamp: 13,
      users: [{ id: 'org-a' }, { id: 'someone-elsewhere' }],
      target: [{ id: 'MAC', deviceId: 'MAC', typeID: 35, accountId: 'owner' }],
    } as unknown as ICloudEvent)

    expect(cleanupFor).toHaveBeenCalledWith({ ids: ['MAC'], accountIds: ['org-a'] })
  })

  it('and a share made reads the device into each account it was made with, not the one being looked at', () => {
    cloudController.update({
      type: 'DEVICE_SHARE',
      action: 'add',
      authUserId: 'me',
      actor: { id: 'owner' },
      timestamp: 14,
      users: [{ id: 'org-a' }, { id: 'org-b' }],
      target: [{ id: 'MAC', deviceId: 'MAC', typeID: 35, accountId: 'owner' }],
    } as unknown as ICloudEvent)

    expect(fetchSingleFull.mock.calls.map(([call]) => call)).toEqual([
      { id: 'MAC', newDevice: true, accountId: 'org-a' },
      { id: 'MAC', newDevice: true, accountId: 'org-b' },
    ])
  })
})
