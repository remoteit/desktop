import { describe, it, expect, vi } from 'vitest'

const { dispatch, state, attributes } = vi.hoisted(() => {
  const fetch = () => vi.fn(async () => {})
  return {
    state: { active: 'A' },
    attributes: vi.fn(),
    dispatch: {
      ui: { set: vi.fn() },
      accounts: { fetch: fetch() },
      user: { fetch: fetch() },
      organization: { fetch: fetch() },
      sessions: { fetch: fetch() },
      tags: { fetch: fetch() },
      plans: { fetch: fetch() },
      announcements: { fetch: fetch() },
      applicationTypes: { fetch: fetch() },
      files: { fetch: fetch() },
      jobs: { fetch: fetch() },
      devices: { set: vi.fn(), fetchList: fetch() },
      networks: { fetch: fetch() },
      connections: { fetch: fetch() },
      products: { fetch: fetch() },
      partnerStats: { fetch: fetch() },
    },
  }
})

vi.mock('./Network', () => ({ default: { on: vi.fn(), off: vi.fn() } }))
vi.mock('../store', () => ({ store: { getState: () => state }, dispatch }))
vi.mock('../selectors/devices', () => ({ selectDeviceModelAttributes: attributes }))
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: (s: any) => s.active }))

import cloudSync from './CloudSync'
import { forgetAccounts } from '../models/accountScope'

describe('CloudSync.call', () => {
  it.each([true, false])('runs every fetch and clears the spinner when one throws (parallel: %s)', async parallel => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const after = vi.fn()

    await cloudSync.call([() => Promise.reject(new Error('sessions')), after], parallel)

    expect(after).toHaveBeenCalled()
    expect(dispatch.ui.set).toHaveBeenLastCalledWith({ fetching: false })
  })
})

describe('CloudSync.all', () => {
  it('pages the account it read, though another is chosen while its reads are out', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    state.active = 'A'
    attributes.mockReturnValue({ from: 100, size: 100 })
    dispatch.devices.fetchList.mockImplementation(async () => {
      state.active = 'B'
    })

    await cloudSync.all()

    expect(attributes).toHaveBeenCalledWith(expect.anything(), 'A')
    expect(dispatch.devices.set.mock.calls.map(([params]) => params)).toEqual([
      { from: 0, size: 200, accountId: 'A' },
      { from: 100, size: 100, accountId: 'A' },
    ])
  })

  it('keeps the paging a list was let go with (its account let in meanwhile), its page size restored', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    state.active = 'A'
    dispatch.devices.set.mockClear()
    attributes.mockReturnValue({ from: 100, size: 100 })
    dispatch.devices.fetchList.mockImplementation(async () => forgetAccounts(['A']))

    await cloudSync.all()

    expect(dispatch.devices.set.mock.calls.map(([params]) => params)).toEqual([
      { from: 0, size: 200, accountId: 'A' },
      { size: 100, accountId: 'A' },
    ])
  })
})
