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
import network from './Network'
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

  it('sign-in’s two asks are one sync: the memberships read once, the account read once', async () => {
    ;(network as any).shouldSync = true
    await Promise.all([cloudSync.all(), cloudSync.all()])
    expect(dispatch.accounts.fetch).toHaveBeenCalledTimes(1)
    expect(dispatch.accounts.fetch).toHaveBeenCalledWith({ syncing: true })
    expect(fetches(dispatch.files)).toEqual(['A'])
    expect((network as any).shouldSync).toBe(false)
    expect(cloudSync.syncing.size).toBe(0)
  })

  it('an ask while the account’s sync is out joins it, without reading the memberships again', async () => {
    const listed = held(dispatch.files.fetch)
    const first = cloudSync.all()
    await vi.waitFor(() => expect(dispatch.files.fetch).toHaveBeenCalled())
    // Reconnected since that sync began: joining it does not pay the sync the next focus is owed (services/Network).
    ;(network as any).shouldSync = true
    const second = cloudSync.all()
    listed()
    await Promise.all([first, second])
    expect(dispatch.accounts.fetch).toHaveBeenCalledTimes(1)
    expect(fetches(dispatch.files)).toEqual(['A'])
    expect((network as any).shouldSync).toBe(true)
  })

  it('a reconnect while the memberships are read still owes its sync; an ask that ends by joining pays none', async () => {
    ;(network as any).shouldSync = true
    const reached = held(dispatch.accounts.fetch)
    const first = cloudSync.all()
    expect((network as any).shouldSync).toBe(false)
    ;(network as any).shouldSync = true
    reached()
    await first
    expect((network as any).shouldSync).toBe(true)

    // B's sync is out; asked under A with a sync owed, the ask reads the memberships and ends at B: joined, still owed.
    state.active = 'B'
    ;(network as any).shouldSync = false
    const listed = held(dispatch.files.fetch)
    const out = cloudSync.all()
    await vi.waitFor(() => expect(dispatch.files.fetch).toHaveBeenCalledWith('B'))
    state.active = 'A'
    ;(network as any).shouldSync = true
    const again = held(dispatch.accounts.fetch)
    const joining = cloudSync.all()
    expect((network as any).shouldSync).toBe(false)
    state.active = 'B'
    again()
    listed()
    await Promise.all([out, joining])
    expect(fetches(dispatch.files).filter(id => id === 'B')).toHaveLength(1)
    expect((network as any).shouldSync).toBe(true)
  })

  // As it happens (services/Network connect): the tick clears what it owes, then says 'active', which asks.
  const reconnected = async () => {
    ;(network as any).shouldSync = false
    await cloudSync.onNetworkActive()
  }

  it('a reconnect while a sync is out is not paid by it: one sync more follows, every read begun after', async () => {
    const listed = held(dispatch.files.fetch)
    const first = cloudSync.all()
    await vi.waitFor(() => expect(dispatch.files.fetch).toHaveBeenCalled())
    await reconnected()
    // Nothing is read beside the sync out.
    expect(dispatch.accounts.fetch).toHaveBeenCalledTimes(1)
    listed()
    await first
    await vi.waitFor(() => expect(fetches(dispatch.files)).toEqual(['A', 'A']))
    expect(dispatch.accounts.fetch).toHaveBeenCalledTimes(2)
    expect(fetches(dispatch.tags)).toEqual(['A', 'A'])
  })

  it('nor by the memberships read out when it came: they are read again too', async () => {
    const reached = held(dispatch.accounts.fetch)
    const first = cloudSync.all()
    await reconnected()
    reached()
    await first
    await vi.waitFor(() => expect(fetches(dispatch.files)).toEqual(['A', 'A']))
    expect(dispatch.accounts.fetch).toHaveBeenCalledTimes(2)
  })

  it('reconnects while one waits to follow are that one sync, and one after it has begun is followed in turn', async () => {
    const listed = held(dispatch.files.fetch)
    const first = cloudSync.all()
    await vi.waitFor(() => expect(dispatch.files.fetch).toHaveBeenCalled())
    await reconnected()
    await reconnected()
    await reconnected()
    const again = held(dispatch.files.fetch)
    listed()
    await first
    await vi.waitFor(() => expect(dispatch.files.fetch).toHaveBeenCalledTimes(2))
    // The following sync is out now: a reconnect during it owes one more, and no more than one.
    await reconnected()
    await reconnected()
    again()
    await vi.waitFor(() => expect(fetches(dispatch.files)).toEqual(['A', 'A', 'A']))
    await vi.waitFor(() => expect(cloudSync.syncing.size).toBe(0))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(fetches(dispatch.files)).toEqual(['A', 'A', 'A'])
    expect(dispatch.accounts.fetch).toHaveBeenCalledTimes(3)
  })

  it('a reconnect with nothing out is one sync, and one signed out of while it waits follows nothing', async () => {
    await reconnected()
    await vi.waitFor(() => expect(fetches(dispatch.files)).toEqual(['A']))
    await vi.waitFor(() => expect(cloudSync.syncing.size).toBe(0))

    const listed = held(dispatch.files.fetch)
    const out = cloudSync.all()
    await vi.waitFor(() => expect(dispatch.files.fetch).toHaveBeenCalledTimes(2))
    await reconnected()
    const waiting = cloudSync.following
    cloudSync.reset()
    listed()
    await Promise.all([out, waiting])
    expect(dispatch.accounts.fetch).toHaveBeenCalledTimes(2)
  })

  it('a reconnect does not wait on another account’s sync: the account in use is read at once', async () => {
    const listed = held(dispatch.files.fetch)
    const first = cloudSync.all()
    await vi.waitFor(() => expect(dispatch.files.fetch).toHaveBeenCalledWith('A'))
    state.active = 'B'
    await reconnected()
    await vi.waitFor(() => expect(fetches(dispatch.files)).toEqual(['A', 'B']))
    listed()
    await first
  })

  it('another account chosen and the first chosen back mid-sync: each account is read by its own sync', async () => {
    const reached = held(dispatch.accounts.fetch)
    const listed = held(dispatch.files.fetch)
    const first = cloudSync.all()
    // Chosen while the memberships are read: the sync reads the account in use once they are.
    state.active = 'B'
    reached()
    await vi.waitFor(() => expect(dispatch.files.fetch).toHaveBeenCalledWith('B'))
    // Asked for B again: joined. Asked for A, chosen back: A is read — never joined to B's sync.
    const again = cloudSync.all()
    state.active = 'A'
    const back = cloudSync.all()
    listed()
    await Promise.all([first, again, back])
    expect(fetches(dispatch.files)).toEqual(['B', 'A'])
  })

  it('two asks made under different accounts that end at one account share its sync', async () => {
    const reached = held(dispatch.accounts.fetch)
    const first = cloudSync.all()
    state.active = 'B'
    const second = cloudSync.all()
    reached()
    await Promise.all([first, second])
    expect(dispatch.accounts.fetch).toHaveBeenCalledTimes(1)
    expect(fetches(dispatch.files)).toEqual(['B'])
  })

  it('a sync whose account was forgotten since it began is not joined: the account is read anew', async () => {
    const listed = held(dispatch.files.fetch)
    const first = cloudSync.all()
    await vi.waitFor(() => expect(dispatch.files.fetch).toHaveBeenCalled())
    forgetAccounts(['A'])
    const second = cloudSync.all()
    listed()
    await Promise.all([first, second])
    expect(fetches(dispatch.files)).toEqual(['A', 'A'])
    // The sync from before starts no read more: only the one that took its place reads the rest.
    expect(dispatch.jobs.fetch).toHaveBeenCalledTimes(1)
    expect(dispatch.devices.fetchList).toHaveBeenCalledTimes(1)
    expect(cloudSync.syncing.size).toBe(0)
  })

  it('signed out and in again mid-sync: nothing from before is joined, and an ask still waiting starts nothing', async () => {
    const reached = held(dispatch.accounts.fetch)
    const before = cloudSync.all()
    cloudSync.reset()
    const after = cloudSync.all()
    reached()
    await Promise.all([before, after])
    // The ask from before the sign-out read nothing of the account; the one after read its own memberships and lists.
    expect(dispatch.accounts.fetch).toHaveBeenCalledTimes(2)
    expect(fetches(dispatch.files)).toEqual(['A'])

    const listed = held(dispatch.files.fetch)
    const out = cloudSync.all()
    await vi.waitFor(() => expect(dispatch.files.fetch).toHaveBeenCalledTimes(2))
    cloudSync.reset()
    const next = cloudSync.all()
    await next
    expect(fetches(dispatch.files)).toEqual(['A', 'A', 'A'])
    listed()
    await out
    // The sync the sign-out found out read nothing more after it.
    expect(dispatch.jobs.fetch).toHaveBeenCalledTimes(2)
    expect(cloudSync.syncing.size).toBe(0)
  })

  it('a fetch that fails, or a sync that does, leaves nothing to join: the next ask reads again', async () => {
    dispatch.files.fetch.mockRejectedValueOnce(new Error('files'))
    await cloudSync.all()
    expect(cloudSync.syncing.size).toBe(0)

    const sync = vi.spyOn(cloudSync, 'sync').mockRejectedValueOnce(new Error('sync'))
    await expect(cloudSync.all()).rejects.toThrow('sync')
    expect(cloudSync.syncing.size).toBe(0)
    dispatch.accounts.fetch.mockRejectedValueOnce(new Error('memberships'))
    await cloudSync.all()
    expect(cloudSync.reaching).toBeUndefined()
    expect(sync).toHaveBeenCalledTimes(2)
    sync.mockRestore()
  })

  it('a sync to read again what a lock left out is always its own, memberships and all, and prunes nothing', async () => {
    const listed = held(dispatch.files.fetch)
    const first = cloudSync.all()
    await vi.waitFor(() => expect(dispatch.files.fetch).toHaveBeenCalled())
    await cloudSync.all({ prune: false })
    expect(dispatch.accounts.fetch).toHaveBeenCalledTimes(2)
    expect(fetches(dispatch.files)).toEqual(['A', 'A'])
    expect(dispatch.connections.fetch.mock.calls).toEqual([[{ prune: false }]])
    listed()
    await first
    expect(dispatch.connections.fetch.mock.calls).toEqual([[{ prune: false }], [{ prune: true }]])
  })
})
