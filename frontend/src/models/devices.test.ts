import { describe, it, expect, vi, beforeEach } from 'vitest'
import { devicesOf, heldRows } from '../test/cacheState'

const {
  graphQLFetchDeviceList,
  graphQLDeviceAdaptor,
  graphQLDisableDevices,
  graphQLRestoreDevices,
  graphQLDecommissionDevices,
  graphQLKeepDuplicate,
  graphQLKeepDuplicates,
  graphQLMakeOriginal,
  requestDuplicateCopies,
} = vi.hoisted(() => ({
  graphQLFetchDeviceList: vi.fn(),
  graphQLDeviceAdaptor: vi.fn(),
  graphQLDisableDevices: vi.fn(),
  graphQLRestoreDevices: vi.fn(),
  graphQLDecommissionDevices: vi.fn(),
  graphQLKeepDuplicate: vi.fn(),
  graphQLKeepDuplicates: vi.fn(),
  graphQLMakeOriginal: vi.fn(),
  requestDuplicateCopies: vi.fn(),
}))
vi.mock('../services/graphQLDevice', () => ({ graphQLFetchDeviceList, graphQLDeviceAdaptor }))
vi.mock('../services/deviceDisable', () => ({
  graphQLDisableDevices,
  graphQLRestoreDevices,
  graphQLDecommissionDevices,
}))
vi.mock('../services/deviceIdentity', () => ({
  graphQLKeepDuplicate,
  graphQLKeepDuplicates,
  graphQLMakeOriginal,
  requestDuplicateCopies,
}))
const { graphQLUnShareDevice } = vi.hoisted(() => ({ graphQLUnShareDevice: vi.fn() }))
vi.mock('../services/graphQLMutation', () => ({ graphQLUnShareDevice }))
vi.mock('../services/graphQLRequest', () => ({}))
vi.mock('../services/graphQLVirtualDevices', () => ({}))
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: () => 'acct' }))
vi.mock('../selectors/devices', () => ({
  selectDeviceModelAttributes: (state: any) => state.devices.acct,
  selectActiveColumns: () => [],
  selectDevice: (state: any, _: any, id: string) => devicesOf(state.devices.acct).find((d: any) => d.id === id),
}))
vi.mock('../selectors/ui', () => ({ selectTimeSeries: () => ({}) }))
vi.mock('../selectors/organizations', () => ({}))
vi.mock('../store', () => ({ store: {} }))

import devices, { defaultState } from './devices'

// `all`: the account's devices, listed — those hidden held beside the list, as a read of each on its own leaves them.
const stateWith = ({ all, ...over }: Partial<typeof defaultState> & { from?: number; all?: IDevice[] } = {}) => ({
  devices: {
    acct: {
      ...defaultState,
      from: 0,
      ...(all ? heldRows(all) : {}),
      ...over,
    },
  },
})

let dispatch: any
const effects = () => {
  const all = (devices as any).effects(dispatch)
  dispatch.devices.graphQLListProcessor = all.graphQLListProcessor
  return all
}

beforeEach(() => {
  vi.resetAllMocks()
  dispatch = {
    devices: {
      set: vi.fn(),
      fetchList: vi.fn(),
      keepMatching: vi.fn(),
      totalAsListed: vi.fn(async ({ accountId, total }: any) => dispatch.devices.set({ total, accountId })),
    },
    accounts: { truncateMergeDevices: vi.fn(), appendUniqueDevices: vi.fn() },
    search: { updateSearch: vi.fn() },
    lists: { started: vi.fn(), ended: vi.fn(), supersede: vi.fn(), replaced: vi.fn() },
  }
})

describe('a failed device list fetch keeps the held list', () => {
  const ended = () => dispatch.lists.ended.mock.calls.map(([{ ok, from, more }]: any) => ({ ok, from, more }))

  it.each([
    { response: 'ERROR', over: { query: 'new' } },
    { response: 'ERROR', over: { searched: true } },
    { response: undefined, over: {} },
  ])(
    'writes no devices, totals or appliedName, leaves the list unread (models/lists) and reports failure ($response, $over)',
    async ({ response, over }) => {
      graphQLFetchDeviceList.mockResolvedValue(response)
      expect(await effects().fetchList({ accountId: 'acct' }, stateWith(over))).toBe(false)
      expect(dispatch.devices.set).not.toHaveBeenCalled()
      expect(ended()).toEqual([{ ok: false, from: undefined, more: false }])
      expect(dispatch.accounts.truncateMergeDevices).not.toHaveBeenCalled()
      expect(dispatch.accounts.appendUniqueDevices).not.toHaveBeenCalled()
      expect(dispatch.search.updateSearch).not.toHaveBeenCalled()
    }
  )

  it('a successful fetch still replaces the list and marks it read, from its first page', async () => {
    const fetched = { id: 'd1' }
    graphQLFetchDeviceList.mockResolvedValue({ data: { data: { login: { account: { devices: { total: 1 } } } } } })
    graphQLDeviceAdaptor.mockReturnValue([fetched])
    expect(await effects().fetchList({ accountId: 'acct' }, stateWith({ query: 'new', from: 100 }))).toBe(true)
    expect(dispatch.accounts.truncateMergeDevices).toHaveBeenCalledWith(
      expect.objectContaining({ devices: [fetched], accountId: 'acct' })
    )
    expect(dispatch.devices.set.mock.calls).toEqual([
      [{ total: 1, accountId: 'acct' }],
      [{ appliedName: 'new', accountId: 'acct' }],
    ])
    expect(ended()).toEqual([{ ok: true, from: 0, more: false }])
  })

  it('a page whose read was superseded meanwhile is never adapted: the adaptor writes saved connections', async () => {
    graphQLFetchDeviceList.mockResolvedValue({ data: { data: { login: { account: { devices: { total: 1 } } } } } })
    expect(await effects().graphQLListProcessor({ accountId: 'acct', current: () => false })).toBeUndefined()
    expect(graphQLDeviceAdaptor).not.toHaveBeenCalled()
  })

  it('a list read again whole adapts nothing where a later page fails: the adaptor writes saved connections', async () => {
    const page = (n: number) => ({
      data: {
        data: {
          login: {
            account: { devices: { total: 20000, items: Array.from({ length: n }, (_, i) => ({ id: `d${i}` })) } },
          },
        },
      },
    })
    graphQLFetchDeviceList.mockResolvedValueOnce(page(10000)).mockResolvedValueOnce('ERROR')
    expect(await effects().fetchList({ accountId: 'acct', whole: true }, stateWith({ from: 10950 }))).toBe(false)
    expect(graphQLFetchDeviceList).toHaveBeenCalledTimes(2)
    expect(graphQLDeviceAdaptor).not.toHaveBeenCalled()
    expect(dispatch.accounts.truncateMergeDevices).not.toHaveBeenCalled()
  })

  it('the next page is asked for after the last that answered, and appended', async () => {
    graphQLFetchDeviceList.mockResolvedValue({ data: { data: { login: { account: { devices: { total: 200 } } } } } })
    graphQLDeviceAdaptor.mockReturnValue([{ id: 'd2' }])
    expect(await effects().fetchList({ accountId: 'acct', more: true }, stateWith({ from: 50 }))).toBe(true)
    expect(graphQLFetchDeviceList.mock.calls[0][0]).toMatchObject({ from: 100, size: 50 })
    expect(dispatch.accounts.appendUniqueDevices).toHaveBeenCalled()
    expect(ended()).toEqual([{ ok: true, from: 100, more: true }])
  })
})

describe('disable, restore, decommission (graphql-api docs/DEVICE-DISABLE.md)', () => {
  const device = (id: string, over: Partial<IDevice> = {}) =>
    ({ id, name: id, state: 'inactive', shared: false, permissions: ['MANAGE'], ...over } as IDevice)

  beforeEach(() => {
    dispatch.ui = { set: vi.fn() }
    dispatch.connections = { clearByDevice: vi.fn() }
    dispatch.networks = { clearById: vi.fn() }
    dispatch.accounts.setDevice = vi.fn()
    dispatch.devices.cleanup = vi.fn()
    dispatch.devices.fetchDevices = vi.fn()
  })

  it('an online device is disabled: kept in the store marked, out of the total only where it was listed', async () => {
    graphQLDisableDevices.mockResolvedValue({ data: {} })
    const online = device('d1', { state: 'active' })
    const hidden = device('d2', { hidden: true })
    const state = { ...stateWith({ all: [online, hidden], total: 5 }), auth: { user: { email: 'me@x' } } }
    expect(await effects().disable({ ids: ['d1', 'd2'] }, state)).toBe(true)
    expect(graphQLDisableDevices).toHaveBeenCalledWith(['d1', 'd2'], undefined)
    expect(dispatch.connections.clearByDevice.mock.calls).toEqual([['d1'], ['d2']])
    expect(
      dispatch.accounts.setDevice.mock.calls.map(([a]: any) => [
        a.id,
        a.device.disabled,
        a.device.disabledReason,
        a.device.disabledBy,
      ])
    ).toEqual([
      ['d1', true, 'person', 'me@x'],
      ['d2', true, 'person', 'me@x'],
    ])
    expect(dispatch.devices.set).toHaveBeenCalledWith({ total: 4, accountId: 'acct' })
    expect(dispatch.devices.cleanup).not.toHaveBeenCalled()
  })

  it('a gateway: its virtual devices disabled with it, or kept and read again', async () => {
    graphQLDisableDevices.mockResolvedValue({ data: {} })
    const gateway = device('g1', { hosts: 2, hostedDevices: [{ id: 'v1' } as IHostedDevice] })
    const v1 = device('v1', { virtual: true, hostedBy: { visible: true, id: 'g1', state: 'active' } })
    const v2 = device('v2', { virtual: true, hostedBy: { visible: true, id: 'g1', state: 'active' } })
    const other = device('o1')
    const all = [gateway, v1, v2, other]

    expect(await effects().disable({ ids: ['g1'], keepHosted: false }, stateWith({ all, total: 4 }))).toBe(true)
    expect(graphQLDisableDevices).toHaveBeenCalledWith(['g1'], false)
    expect(dispatch.accounts.setDevice.mock.calls.map(([a]: any) => a.id)).toEqual(['g1', 'v1', 'v2'])
    expect(dispatch.devices.set).toHaveBeenCalledWith({ total: 1, accountId: 'acct' })
    expect(dispatch.devices.fetchDevices).not.toHaveBeenCalled()

    dispatch.accounts.setDevice.mockReset()
    expect(await effects().disable({ ids: ['g1'], keepHosted: true }, stateWith({ all, total: 4 }))).toBe(true)
    expect(graphQLDisableDevices).toHaveBeenLastCalledWith(['g1'], true)
    expect(dispatch.accounts.setDevice.mock.calls.map(([a]: any) => a.id)).toEqual(['g1'])
    expect(dispatch.devices.fetchDevices).toHaveBeenCalledWith({ ids: ['v1', 'v2'], accountId: 'acct' })
  })

  it('one without MANAGE is refused before the API is asked', async () => {
    expect(
      await effects().disable({ ids: ['d1'] }, stateWith({ all: [device('d1', { permissions: [] as IPermission[] })] }))
    ).toBe(false)
    expect(graphQLDisableDevices).not.toHaveBeenCalled()
  })

  it('a shared device whose share grants MANAGE is disabled, as graphql allows', async () => {
    graphQLDisableDevices.mockResolvedValue({ data: {} })
    expect(
      await effects().disable({ ids: ['d1'] }, stateWith({ all: [device('d1', { shared: true })], total: 1 }))
    ).toBe(true)
    expect(graphQLDisableDevices).toHaveBeenCalled()
  })

  it('a refused disable changes nothing', async () => {
    graphQLDisableDevices.mockResolvedValue('ERROR')
    expect(await effects().disable({ ids: ['d1'] }, stateWith({ all: [device('d1')], total: 1 }))).toBe(false)
    expect(dispatch.accounts.setDevice).not.toHaveBeenCalled()
    expect(dispatch.devices.set).not.toHaveBeenCalled()
  })

  it('restore unmarks the device and reads the list again', async () => {
    graphQLRestoreDevices.mockResolvedValue({ data: {} })
    const disabled = device('d1', { disabled: true, disabledReason: 'person' })
    expect(await effects().restore({ ids: ['d1'], accountId: 'acct' }, stateWith({ all: [disabled] }))).toBe(true)
    expect(dispatch.accounts.setDevice.mock.calls[0][0].device).toMatchObject({
      disabled: false,
      disabledReason: undefined,
    })
    expect(dispatch.devices.fetchList).toHaveBeenCalledWith({ accountId: 'acct' })
  })

  it('decommission forgets the devices', async () => {
    graphQLDecommissionDevices.mockResolvedValue({ data: {} })
    expect(await effects().decommission(['d1', 'd2'])).toBe(true)
    expect(graphQLDecommissionDevices).toHaveBeenCalledWith(['d1', 'd2'])
    expect(dispatch.devices.cleanup).toHaveBeenCalledWith(['d1', 'd2'])
  })
})

describe('duplicates (graphql-api docs/PROXY-GROUPS.md §11, wave 3)', () => {
  beforeEach(() => {
    dispatch.ui = { set: vi.fn() }
    dispatch.devices.fetchSingleFull = vi.fn()
  })

  it('one copy is kept from its original’s setup or not; the device, the list and the copies read again', async () => {
    graphQLKeepDuplicate.mockResolvedValue(undefined)
    expect(await effects().keepDuplicates({ ids: ['Y1'], fromOriginal: false, accountId: 'org' })).toBeUndefined()
    expect(graphQLKeepDuplicate).toHaveBeenCalledWith('Y1', false)
    expect(dispatch.devices.fetchSingleFull).toHaveBeenCalledWith({ id: 'Y1', accountId: 'org', silent: true })
    expect(dispatch.devices.fetchList).toHaveBeenCalledWith({ accountId: 'org' })
    expect(requestDuplicateCopies).toHaveBeenCalledWith('org', true)

    await effects().keepDuplicates({ ids: ['Y1'], accountId: 'org' })
    expect(graphQLKeepDuplicate).toHaveBeenLastCalledWith('Y1', true)
  })

  it('several are kept together', async () => {
    graphQLKeepDuplicates.mockResolvedValue(undefined)
    expect(await effects().keepDuplicates({ ids: ['Y1', 'Y2'], accountId: 'acct' })).toBeUndefined()
    expect(graphQLKeepDuplicates).toHaveBeenCalledWith(['Y1', 'Y2'])
    expect(graphQLKeepDuplicate).not.toHaveBeenCalled()
    expect(requestDuplicateCopies).toHaveBeenCalledWith('acct', true)
  })

  it("a refusal is answered in graphql's words, and nothing is read again", async () => {
    graphQLKeepDuplicates.mockResolvedValue('Licence limit reached')
    expect(await effects().keepDuplicates({ ids: ['Y1', 'Y2'], accountId: 'acct' })).toBe('Licence limit reached')
    expect(dispatch.devices.fetchList).not.toHaveBeenCalled()
    expect(requestDuplicateCopies).not.toHaveBeenCalled()
  })

  it('making a copy the original reads both devices again', async () => {
    graphQLMakeOriginal.mockResolvedValue(undefined)
    expect(await effects().makeOriginal({ id: 'Y1', originalId: 'X1', accountId: 'org' })).toBeUndefined()
    expect(graphQLMakeOriginal).toHaveBeenCalledWith('Y1')
    expect(dispatch.devices.fetchSingleFull.mock.calls.map((c: any) => c[0].id)).toEqual(['Y1', 'X1'])
    expect(requestDuplicateCopies).toHaveBeenCalledWith('org', true)
  })
})

describe('leaving a device shared with me', () => {
  it('takes it out of my own account only: an organization it is also shared with keeps it', async () => {
    graphQLUnShareDevice.mockResolvedValue({ data: {} })
    const dispatch: any = { ui: { set: vi.fn() }, devices: { cleanupFor: vi.fn(), cleanup: vi.fn() } }
    await (devices as any)
      .effects(dispatch)
      .leave({ id: 'MAC', name: 'Mac' }, { auth: { user: { id: 'me', email: 'me@x.test' } } })
    expect(graphQLUnShareDevice).toHaveBeenCalledWith({ deviceId: 'MAC', email: ['me@x.test'] })
    expect(dispatch.devices.cleanupFor).toHaveBeenCalledWith({ ids: ['MAC'], accountIds: ['me'] })
    expect(dispatch.devices.cleanup).not.toHaveBeenCalled()
  })
})
