import { describe, it, expect, vi } from 'vitest'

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
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: (s: any) => s.active }))

import cloudSync from './CloudSync'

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

  it('core goes no further for a sync no longer wanted', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    dispatch.user.fetch.mockClear()
    await cloudSync.core(false, false, () => false)
    expect(dispatch.accounts.fetch).toHaveBeenCalled()
    expect(dispatch.user.fetch).not.toHaveBeenCalled()
  })

  it('a refresh begun replaces every one begun before, whichever button began it', () => {
    const first = cloudSync.begin()
    const second = cloudSync.begin()
    expect(first()).toBe(false)
    expect(second()).toBe(true)
  })

  it('says a refresh is running until the latest begun ends', () => {
    const first = cloudSync.begin()
    const second = cloudSync.begin()
    cloudSync.end(first)
    expect(cloudSync.refreshing()).toBe(true)
    cloudSync.end(second)
    expect(cloudSync.refreshing()).toBe(false)
  })

  it('a refresh stopped runs no more, and none is running', () => {
    const own = cloudSync.begin()
    cloudSync.stop()
    expect(own()).toBe(false)
    expect(cloudSync.refreshing()).toBe(false)
  })

  it('signing out (reset) stops a refresh still out', () => {
    const own = cloudSync.begin()
    cloudSync.reset()
    expect(own()).toBe(false)
    expect(cloudSync.refreshing()).toBe(false)
  })
})
