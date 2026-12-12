import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/* The portal's start-up as auth.signedIn runs it, on the real store, effects and services; only the requests and the
   services that reach outside the page are stood in for. Each list a row shows is read once. */

const { post, asked } = vi.hoisted(() => ({ post: vi.fn(), asked: [] as string[] }))

vi.mock('../services/browser', () => ({
  default: {},
  getLocalStorage: () => null,
  setLocalStorage: vi.fn(),
  getOs: () => 'mac',
}))
vi.mock('../services/post', () => ({
  post,
  postFile: async () => 'ERROR',
  apiError: vi.fn(),
  resetErrorCount: vi.fn(),
}))
vi.mock('../services/cloudController', () => ({ default: { init: vi.fn(), reset: vi.fn(), close: vi.fn() } }))
vi.mock('../services/pushNotifications', () => ({ default: { register: vi.fn() } }))
vi.mock('../services/zendesk', () => ({ default: { initChat: vi.fn(), endChat: vi.fn() } }))
vi.mock('../services/analytics', () => ({ default: { signedIn: vi.fn() } }))

import { store } from '../store'
import network from '../services/Network'
import cloudSync from '../services/CloudSync'

const { dispatch } = store

const READS: [name: string, pattern: RegExp][] = [
  ['networks', /\bnetworks\s*[({]/],
  ['products', /\bdeviceProducts\s*[({]/],
  ['jobs', /\bjobs\s*[({]/],
]

const answer = {
  data: {
    data: {
      applicationTypes: [],
      login: {
        id: 'personal',
        // An organization the person is a member of: an account that can be chosen, and stays chosen once they are read.
        membership: [
          {
            created: '2026-01-01T00:00:00Z',
            customRole: { id: 'admin', name: 'Admin' },
            license: 'LICENSED',
            organization: { name: 'Other', account: { id: 'other', email: 'other@x.test' } },
          },
        ],
        account: {
          networks: [],
          files: [],
          jobs: { total: 0, items: [] },
          tags: [],
          deviceProducts: { items: [] },
          devices: { total: 0, items: [] },
          applicationTypes: [],
        },
      },
    },
  },
}

// Start-up has ended once no request has been made for a while: its reads follow one another, and a saved-connections
// read with nothing saved still waits a round trip (graphQLVirtualDevices sampleResponse, 150 ms) before the next.
const settled = async () => {
  for (let quiet = 0, seen = -1; quiet < 15; quiet = seen === asked.length ? quiet + 1 : 0) {
    seen = asked.length
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}

const counted = () => {
  const counts: Record<string, number> = {}
  READS.forEach(([name, pattern]) => (counts[name] = asked.filter(query => pattern.test(query)).length))
  return counts
}

beforeEach(() => {
  asked.length = 0
  post.mockReset()
  post.mockImplementation(async (data: { query?: string }) => {
    asked.push(data.query || '')
    return answer
  })
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  window.matchMedia ??= (() => ({ addEventListener: vi.fn() })) as any
  vi.spyOn(console, 'log').mockImplementation(() => {})
  ;(['devices', 'networks', 'jobs', 'products', 'lists'] as const).forEach(model => dispatch[model].reset())
  dispatch.backend.set({ initialized: false })
  dispatch.accounts.set({ activeId: undefined })
  network.then = 0
  network.shouldSync = false
  dispatch.auth.set({ user: { id: 'personal', email: 'personal@x.test' } as IUser, authenticated: true })
})

afterEach(() => {
  cloudSync.reset()
  vi.restoreAllMocks()
})

describe('start-up in the portal', () => {
  it('a sign-in is one sync, and reads each list of the row once', async () => {
    const all = vi.spyOn(cloudSync, 'all')
    await dispatch.auth.signedIn()
    await settled()
    expect(all).toHaveBeenCalledTimes(1)
    expect(counted()).toEqual({ networks: 1, products: 1, jobs: 1 })
    expect(network.listenerCount('active')).toBe(1)
  })

  it('a sign-in after a sign-out in the same page is one sync', async () => {
    await dispatch.auth.signedIn()
    await settled()
    cloudSync.reset()
    network.tick()
    const all = vi.spyOn(cloudSync, 'all')
    asked.length = 0
    await dispatch.auth.signedIn()
    await settled()
    expect(all).toHaveBeenCalledTimes(1)
    expect(counted().jobs).toBe(1)
  })

  it('a page loaded with what was read stored is one sync', async () => {
    await dispatch.auth.signedIn()
    await settled()
    // The page again: what was read is kept (persisted), the network and the sync new.
    cloudSync.reset()
    network.then = 0
    dispatch.backend.set({ initialized: false })
    const all = vi.spyOn(cloudSync, 'all')
    asked.length = 0
    await dispatch.auth.signedIn()
    await settled()
    expect(all).toHaveBeenCalledTimes(1)
    expect(counted().jobs).toBe(1)
  })

  it('a sign-in with the window behind is one sync, once it is in front', async () => {
    const all = vi.spyOn(cloudSync, 'all')
    vi.mocked(document.hasFocus).mockReturnValue(false)
    await dispatch.auth.signedIn()
    await settled()
    expect(all).not.toHaveBeenCalled()
    vi.mocked(document.hasFocus).mockReturnValue(true)
    window.dispatchEvent(new Event('focus'))
    await settled()
    expect(all).toHaveBeenCalledTimes(1)
    expect(counted().jobs).toBe(1)
  })

  it('a reconnect is one sync, made once the window is in front', async () => {
    await dispatch.auth.signedIn()
    await settled()
    const all = vi.spyOn(cloudSync, 'all')
    vi.mocked(document.hasFocus).mockReturnValue(false)
    window.dispatchEvent(new Event('online'))
    await settled()
    expect(all).not.toHaveBeenCalled()
    vi.mocked(document.hasFocus).mockReturnValue(true)
    window.dispatchEvent(new Event('focus'))
    window.dispatchEvent(new Event('focus'))
    await settled()
    expect(all).toHaveBeenCalledTimes(1)
  })

  it('a sign-in with an organization left chosen that is no longer reached reads the account the memberships give', async () => {
    await dispatch.accounts.set({ activeId: 'gone' })
    // Two memberships reads out at once (appReady's, the sync's): the first answers once the second is made, and the
    // second a while after the first.
    let second = () => {}
    const made = new Promise<void>(resolve => (second = resolve))
    let reads = 0
    post.mockImplementation(async (data: { query?: string }) => {
      asked.push(data.query || '')
      if (!/query Accounts/.test(data.query || '')) return answer
      if (++reads === 1) await made
      else {
        second()
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      return answer
    })
    await dispatch.auth.signedIn()
    await settled()
    expect(reads).toBe(2)
    const jobs = vi.mocked(post).mock.calls.filter(([data]) => READS[2][1].test(data?.query || ''))
    expect(jobs.map(([data]) => JSON.stringify(data))).toEqual([expect.stringContaining('"personal"')])
  })

  it('reads again once the sync before has ended', async () => {
    await cloudSync.all()
    await cloudSync.all()
    expect(counted().jobs).toBe(2)
  })

  it('reads the account in use once the memberships are read', async () => {
    const first = cloudSync.all()
    await dispatch.accounts.set({ activeId: 'other' })
    await first
    const jobs = vi.mocked(post).mock.calls.filter(([data]) => READS[2][1].test(data?.query || ''))
    expect(jobs.map(([data]) => JSON.stringify(data))).toEqual([expect.stringContaining('"other"')])
  })
})
