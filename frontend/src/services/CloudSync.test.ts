import { describe, it, expect, vi, beforeEach } from 'vitest'

const { dispatch, state } = vi.hoisted(() => {
  const fetch = () => vi.fn(async () => {})
  return {
    state: { active: 'A' },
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
      devices: { set: vi.fn(), fetchList: fetch(), expire: vi.fn(async () => {}) },
      networks: { fetch: fetch() },
      connections: { fetch: fetch() },
      products: { fetch: fetch() },
      partnerStats: { fetch: fetch() },
    },
  }
})

vi.mock('./Network', () => ({ default: { on: vi.fn(), off: vi.fn() } }))
vi.mock('../store', () => ({ store: { getState: () => state }, dispatch }))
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

describe('the spinner', () => {
  const fetching = () =>
    dispatch.ui.set.mock.calls.filter(([set]: any) => 'fetching' in set).map(([set]: any) => set.fetching)
  // A method held until answered, once it has started.
  const held = () => {
    let answer: (() => void) | undefined
    const method = () => new Promise<void>(resolve => (answer = resolve))
    return {
      method,
      answer: async () => {
        await vi.waitFor(() => expect(answer).toBeDefined())
        answer!()
      },
    }
  }

  it('stays on while any sync it covers is out: the first to finish does not clear it', async () => {
    dispatch.ui.set.mockClear()
    const first = held()
    const second = held()
    const a = cloudSync.call([first.method])
    const b = cloudSync.call([second.method])
    await vi.waitFor(() => expect(fetching()).toEqual([true, true]))
    await first.answer()
    await a
    expect(fetching().at(-1)).toBe(true)
    await second.answer()
    await b
    expect(fetching().at(-1)).toBe(false)
  })

  it('stopped, it is off, and a sync that was out does not turn it back on as it ends', async () => {
    dispatch.ui.set.mockClear()
    const out = held()
    const sync = cloudSync.call([out.method])
    await vi.waitFor(() => expect(fetching()).toEqual([true]))
    await cloudSync.cancel()
    await out.answer()
    await sync
    expect(fetching().at(-1)).toBe(false)
    const after = held()
    const next = cloudSync.call([after.method])
    await vi.waitFor(() => expect(fetching().at(-1)).toBe(true))
    await after.answer()
    await next
    expect(fetching().at(-1)).toBe(false)
  })
})

describe('CloudSync.all', () => {
  it('reads every page loaded of the account it read again, in place, though another is chosen meanwhile', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    state.active = 'A'
    dispatch.jobs.fetch.mockImplementation(async () => {
      state.active = 'B'
    })

    await cloudSync.all()

    expect(dispatch.devices.fetchList).toHaveBeenCalledWith({ accountId: 'A', whole: true })
    expect(dispatch.devices.set).not.toHaveBeenCalled()
    expect(dispatch.connections.fetch).toHaveBeenCalledWith({ prune: true })
  })
})

describe('CloudSync.all, asked for more than once', () => {
  const fetches = (model: { fetch: ReturnType<typeof vi.fn> }) =>
    model.fetch.mock.calls.map((call: unknown[]) => call[0])
  // A fetch held until answered.
  const held = (fetch: ReturnType<typeof vi.fn>) => {
    let answer = () => {}
    fetch.mockImplementationOnce(() => new Promise<void>(resolve => (answer = resolve)))
    return () => answer()
  }

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    cloudSync.reset()
    Object.values(dispatch).forEach((model: any) => model.fetch?.mockReset().mockImplementation(async () => {}))
    dispatch.devices.fetchList.mockReset().mockImplementation(async () => {})
    state.active = 'A'
  })

  it('every ask is a sync of its own: the memberships and the account read by each', async () => {
    const listed = held(dispatch.files.fetch)
    const first = cloudSync.all()
    await vi.waitFor(() => expect(dispatch.files.fetch).toHaveBeenCalled())
    const second = cloudSync.all()
    listed()
    await Promise.all([first, second])
    expect(dispatch.accounts.fetch.mock.calls).toEqual([[{ syncing: true }], [{ syncing: true }]])
    expect(fetches(dispatch.files)).toEqual(['A', 'A'])
    expect(dispatch.jobs.fetch).toHaveBeenCalledTimes(2)
  })

  it('the account read is the one in use once the memberships are read', async () => {
    const reached = held(dispatch.accounts.fetch)
    const first = cloudSync.all()
    state.active = 'B'
    reached()
    await first
    expect(fetches(dispatch.files)).toEqual(['B'])
    expect(fetches(dispatch.tags)).toEqual(['B'])
  })

  it('a reconnect is one sync, the devices expired before it', async () => {
    await cloudSync.onNetworkActive()
    await vi.waitFor(() => expect(dispatch.partnerStats.fetch).toHaveBeenCalled())
    expect(dispatch.devices.expire).toHaveBeenCalled()
    expect(dispatch.accounts.fetch).toHaveBeenCalledTimes(1)
    expect(fetches(dispatch.files)).toEqual(['A'])
  })

  it('a sync whose account is forgotten while it is out starts no read more', async () => {
    const listed = held(dispatch.files.fetch)
    const first = cloudSync.all()
    await vi.waitFor(() => expect(dispatch.files.fetch).toHaveBeenCalled())
    forgetAccounts(['A'])
    listed()
    await first
    expect(dispatch.jobs.fetch).not.toHaveBeenCalled()
    expect(dispatch.devices.fetchList).not.toHaveBeenCalled()
  })

  it('signed out while the memberships are read: the sync reads nothing of the account', async () => {
    const reached = held(dispatch.accounts.fetch)
    const before = cloudSync.all()
    cloudSync.reset()
    reached()
    await before
    expect(dispatch.user.fetch).not.toHaveBeenCalled()
    expect(dispatch.files.fetch).not.toHaveBeenCalled()
  })

  it('signed out while the lists are read: none more is started, and a sync after the sign-in reads them all', async () => {
    const listed = held(dispatch.files.fetch)
    const before = cloudSync.all()
    await vi.waitFor(() => expect(dispatch.files.fetch).toHaveBeenCalled())
    cloudSync.reset()
    await cloudSync.all()
    listed()
    await before
    expect(fetches(dispatch.files)).toEqual(['A', 'A'])
    expect(dispatch.jobs.fetch).toHaveBeenCalledTimes(1)
  })

  it('a sync to read again what a lock left out reads the memberships and the account, and prunes nothing', async () => {
    await cloudSync.all({ prune: false })
    expect(dispatch.accounts.fetch).toHaveBeenCalledWith({ syncing: true })
    expect(fetches(dispatch.files)).toEqual(['A'])
    expect(dispatch.connections.fetch.mock.calls).toEqual([[{ prune: false }]])
  })
})
