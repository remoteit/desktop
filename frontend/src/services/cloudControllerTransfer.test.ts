import { describe, it, expect, vi } from 'vitest'
import { init } from '@rematch/core'
import immerPlugin from '@rematch/immer'
import { heldRows, devicesOf } from '../test/cacheState'

/* A device transferred to this person that is held here already — shared with them before, and in the list of the
   organization that owned it — is in the new owner's list once, counted once, and in no other list. On a real store. */

const holder = vi.hoisted(() => ({ store: undefined as any }))
const full = vi.hoisted(() => vi.fn())

vi.mock('../store', () => ({
  get store() {
    return holder.store
  },
}))
vi.mock('./graphQLDevice', () => ({
  graphQLFetchFullDevice: (...a: any[]) => full(...a),
  graphQLFetchDeviceList: vi.fn(),
  graphQLPreloadDevices: vi.fn(),
  graphQLFetchDeviceCount: vi.fn(),
  graphQLFetchConnections: vi.fn(),
  graphQLDeviceAdaptor: ({ gqlDevices, accountId }: any) =>
    (gqlDevices || []).map((d: any) => ({ id: d.id, name: d.id, accountId, services: [], tags: [], permissions: [] })),
}))
vi.mock('./graphQLVirtualDevices', () => ({}))
vi.mock('./graphQLRequest', () => ({}))
vi.mock('./graphQL', () => ({ graphQLBasicRequest: vi.fn(), graphQLGetErrors: vi.fn(), refusalOf: vi.fn() }))
vi.mock('./graphQLDeviceProducts', () => ({}))
vi.mock('./graphQLMutation', () => ({}))
vi.mock('./Controller', () => ({ emit: vi.fn() }))
vi.mock('./Network', () => ({ default: {} }))
vi.mock('./oidc', () => ({}))
vi.mock('./Notifications', () => ({}))
vi.mock('./browser', () => ({ default: {}, agent: {} }))
vi.mock('../i18n', () => ({ default: { t: (k: string) => k } }))

import accounts from '../models/accounts'
import devices from '../models/devices'
import lists from '../models/lists'
import cloudController from './cloudController'

const stub = (state: object = {}, effects: string[] = []) => ({
  state,
  reducers: { set: (s: any, p: any) => ({ ...s, ...p }) },
  effects: () => Object.fromEntries(effects.map(name => [name, async () => undefined])),
})

const member = (id: string) => ({ account: { id, email: `${id}@x` }, name: id, roleId: 'r', roleName: 'r' })

function makeStore() {
  holder.store = init({
    models: {
      accounts,
      devices,
      lists,
      auth: stub({ user: { id: 'ME', email: 'me@x' } }),
      user: stub({ id: 'ME' }),
      ui: stub({ columns: [], deviceTimeSeries: undefined, serviceTimeSeries: undefined, silent: undefined }),
      connections: stub({ all: [] }, ['updateConnectionState', 'updateFromServices']),
      organization: stub({ accounts: {} }),
      plans: stub({ tests: {}, plans: [] }),
    } as any,
    plugins: [immerPlugin()],
  })
  const dispatch = holder.store.dispatch as any
  dispatch.accounts.set({ membership: [member('ORG')] })
  const listed = (accountId: string, ids: string[]) =>
    dispatch.devices.set({
      ...heldRows(ids.map(id => ({ id, accountId, services: [] }))),
      total: ids.length,
      accountId,
    })
  return { dispatch, listed }
}

const settle = async () => {
  await vi.waitFor(() => expect(full).toHaveBeenCalled())
  for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0))
}

describe('a device transferred to this person, held here already', () => {
  it('is out of every list it was in, and in the new owner’s once, counted once', async () => {
    full.mockReset()
    const { listed } = makeStore()
    await listed('ME', ['MINE', 'MOVED'])
    await listed('ORG', ['MOVED', 'ORGS'])
    full.mockResolvedValue({ data: { data: { login: { device: [{ id: 'MOVED' }] } } } })

    cloudController.update({
      type: 'DEVICE_TRANSFER',
      authUserId: 'ME',
      target: [{ deviceId: 'MOVED', name: 'moved', owner: { id: 'ME' }, device: { id: 'MOVED' } }],
    } as unknown as ICloudEvent)
    await settle()

    const state = holder.store.getState()
    expect(
      devicesOf(state.devices.ME)
        .map((d: any) => d.id)
        .sort()
    ).toEqual(['MINE', 'MOVED'])
    expect(state.devices.ME.total).toBe(2)
    expect(devicesOf(state.devices.ORG).map((d: any) => d.id)).toEqual(['ORGS'])
    expect(state.devices.ORG.total).toBe(1)
  })

  it('several in one event: each list and its count written once, and the copy kept for saved connections stays', async () => {
    full.mockReset()
    const { listed } = makeStore()
    await listed('ME', ['MINE', 'ONE', 'TWO'])
    await listed('connections', ['ONE'])
    full.mockImplementation(async (id: string) => ({ data: { data: { login: { device: [{ id }] } } } }))

    cloudController.update({
      type: 'DEVICE_TRANSFER',
      authUserId: 'ME',
      target: ['ONE', 'TWO'].map(id => ({ deviceId: id, name: id, owner: { id: 'ME' }, device: { id } })),
    } as unknown as ICloudEvent)
    await settle()

    const state = holder.store.getState()
    expect(
      devicesOf(state.devices.ME)
        .map((d: any) => d.id)
        .sort()
    ).toEqual(['MINE', 'ONE', 'TWO'])
    expect(state.devices.ME.total).toBe(3)
    expect(devicesOf(state.devices.connections).map((d: any) => d.id)).toEqual(['ONE'])
  })

  it('two events side by side: neither counts down from the other’s total, nor puts back what it took', async () => {
    full.mockReset()
    const { listed } = makeStore()
    await listed('ME', ['MINE'])
    await listed('ORG', ['ONE', 'TWO', 'ORGS'])
    full.mockImplementation(async (id: string) => ({ data: { data: { login: { device: [{ id }] } } } }))
    const transfer = (id: string) =>
      cloudController.update({
        type: 'DEVICE_TRANSFER',
        authUserId: 'ME',
        target: [{ deviceId: id, name: id, owner: { id: 'ME' }, device: { id } }],
      } as unknown as ICloudEvent)
    transfer('ONE')
    transfer('TWO')
    await settle()

    const state = holder.store.getState()
    expect(devicesOf(state.devices.ORG).map((d: any) => d.id)).toEqual(['ORGS'])
    expect(state.devices.ORG.total).toBe(1)
    expect(state.devices.ME.total).toBe(3)
  })

  it('one held hidden (read for a network, not in the list as filtered) was never in the count', async () => {
    full.mockReset()
    const { dispatch } = makeStore()
    await dispatch.devices.set({
      ...heldRows([
        { id: 'MINE', accountId: 'ME', services: [] },
        { id: 'SHARED', accountId: 'ME', services: [], hidden: true },
      ]),
      // Held hidden beside the list, as a read of it for a network leaves it.
      ids: ['MINE'],
      total: 1,
      initialized: true,
      accountId: 'ME',
    })
    full.mockResolvedValue({ data: { data: { login: { device: [{ id: 'SHARED' }] } } } })
    cloudController.update({
      type: 'DEVICE_TRANSFER',
      authUserId: 'ME',
      target: [{ deviceId: 'SHARED', name: 'shared', owner: { id: 'ME' }, device: { id: 'SHARED' } }],
    } as unknown as ICloudEvent)
    await settle()
    expect(holder.store.getState().devices.ME.total).toBe(2)
    expect(devicesOf(holder.store.getState().devices.ME).find((d: any) => d.id === 'SHARED').hidden).toBeFalsy()
  })

  it('one the new owner’s list shows already stays there, counted once, if reading it again fails', async () => {
    full.mockReset()
    const { listed } = makeStore()
    await listed('ME', ['MINE', 'MOVED'])
    await listed('ORG', ['MOVED'])
    full.mockResolvedValue('ERROR')
    cloudController.update({
      type: 'DEVICE_TRANSFER',
      authUserId: 'ME',
      target: [{ deviceId: 'MOVED', name: 'moved', owner: { id: 'ME' }, device: { id: 'MOVED' } }],
    } as unknown as ICloudEvent)
    await settle()
    const state = holder.store.getState()
    expect(
      devicesOf(state.devices.ME)
        .map((d: any) => d.id)
        .sort()
    ).toEqual(['MINE', 'MOVED'])
    expect(state.devices.ME.total).toBe(2)
    expect(devicesOf(state.devices.ORG)).toEqual([])
  })
})
