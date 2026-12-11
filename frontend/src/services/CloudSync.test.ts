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

  it('joins a sync of the account already out — but never one to read again what a lock left out, which is its own', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    state.active = 'A'
    dispatch.jobs.fetch.mockReset()
    let answer = () => {}
    dispatch.accounts.fetch.mockImplementationOnce(() => new Promise<void>(resolve => (answer = resolve)))
    dispatch.connections.fetch.mockClear()

    const first = cloudSync.all()
    expect(cloudSync.all()).toBe(first)
    // Begun while the account was locked, the sync out leaves out what the lock hid: this one reads for itself.
    const reopened = cloudSync.all({ prune: false })
    expect(reopened).not.toBe(first)
    await reopened
    expect(dispatch.connections.fetch.mock.calls).toEqual([[{ prune: false }]])

    answer()
    await first
    expect(dispatch.connections.fetch.mock.calls).toEqual([[{ prune: false }], [{ prune: true }]])
    // Ended: the next asked for is a sync of its own.
    expect(cloudSync.all()).not.toBe(first)
  })

  it('is kept under the account it reads: another chosen while memberships are read, the one asked for gets its own', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await Promise.all(cloudSync.syncing.values())
    dispatch.jobs.fetch.mockReset()
    state.active = 'A'
    let answer = () => {}
    dispatch.accounts.fetch.mockImplementationOnce(() => new Promise<void>(resolve => (answer = resolve)))
    dispatch.files.fetch.mockClear()
    let listed = () => {}
    dispatch.files.fetch.mockImplementationOnce(() => new Promise<void>(resolve => (listed = resolve)))

    const first = cloudSync.all()
    state.active = 'B'
    answer()
    await vi.waitFor(() => expect(dispatch.files.fetch).toHaveBeenCalledWith('B'))
    // It reads B, the account in use by then: asked for B, it is joined; asked for A again, A is read.
    expect(cloudSync.all()).toBe(first)
    state.active = 'A'
    const second = cloudSync.all()
    expect(second).not.toBe(first)
    listed()
    await Promise.all([first, second])
    expect(dispatch.files.fetch.mock.calls.map((call: unknown[]) => call[0]).sort()).toEqual(['A', 'B'])
    expect(cloudSync.syncing.size).toBe(0)
  })
})
