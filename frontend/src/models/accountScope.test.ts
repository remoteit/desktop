import { describe, it, expect, vi, beforeEach } from 'vitest'
import { init } from '@rematch/core'
import immerPlugin from '@rematch/immer'
import { heldRows, devicesOf, listedOf, rowsOf, listOf } from '../test/cacheState'
import { cached, newestStamp } from './itemCache'

/* Every effect that reads an account's data names the account at its start, and its answer lands only in that
   account's slice — while the account is still reached (accountScope). One table across the effects, on a real store:
   a request starts for A; the person switches to B, or A is forgotten (left, unjoined); then the answer comes. */

const pending: { key: string; resolve: (value: unknown) => void }[] = []
// A request sent now (stamped as post and get stamp theirs: models/accountScope), answered when the test says.
const later = (key: string) => vi.fn(() => sentInOrder(() => new Promise(resolve => pending.push({ key, resolve }))))

const api = vi.hoisted(() => ({} as Record<string, any>))
vi.mock('../services/graphQLDevice', () => ({
  graphQLFetchDeviceList: (...a: any[]) => api.list(...a),
  graphQLFetchFullDevice: (...a: any[]) => api.full(...a),
  graphQLPreloadDevices: (...a: any[]) => api.preload(...a),
  graphQLFetchDeviceCount: vi.fn(),
  graphQLFetchConnections: vi.fn(),
  graphQLDeviceAdaptor: ({ gqlDevices, accountId, hidden }: any) =>
    (gqlDevices || []).map((d: any) => ({
      id: d.id,
      name: d.id,
      answer: d.answer,
      hidden,
      accountId,
      services: [],
      tags: [],
      permissions: [],
    })),
}))
vi.mock('../services/graphQLVirtualDevices', () => ({
  addVirtualDevice: (...a: any[]) => api.addVirtual(...a),
  convertJumpService: vi.fn(),
  deleteSampleDevice: vi.fn(),
  moveVirtualDevice: vi.fn(),
  updateVirtualDevice: vi.fn(),
}))
vi.mock('../services/graphQLRequest', () => ({
  graphQLPreloadNetworks: (...a: any[]) => api.networks(...a),
  graphQLFetchNetworkSingle: (...a: any[]) => api.single(...a),
  graphQLFiles: (...a: any[]) => api.files(...a),
  graphQLJobs: (...a: any[]) => api.jobs(...a),
  graphQLPartnerEntities: (...a: any[]) => api.partners(...a),
  graphQLFetchOrganizations: (...a: any[]) => api.organizations(...a),
  graphQLFetchGuests: vi.fn(),
  graphQLGetResellerReportUrl: vi.fn(),
  graphQLRegistration: vi.fn(),
  graphQLRestoreDevice: vi.fn(),
  graphQLFetchSessions: (...a: any[]) => api.sessions(...a),
}))
vi.mock('../services/graphQL', () => ({
  graphQLBasicRequest: (...a: any[]) => api.basic(...a),
  refusalOf: vi.fn(),
}))
vi.mock('../services/graphQLDeviceProducts', () => ({
  graphQLDeviceProducts: (...a: any[]) => api.products(...a),
  graphQLDeviceProduct: (...a: any[]) => api.product(...a),
}))
vi.mock('../services/fileStorage', () => ({ fetchFileSizes: async () => undefined }))
vi.mock('../services/jobDevices', () => ({ fetchJobTargets: vi.fn(), parseJobDevice: (d: any) => d }))
vi.mock('../services/graphQLMutation', () => ({}))
vi.mock('../services/Controller', () => ({ emit: vi.fn() }))
vi.mock('../i18n', () => ({ default: { t: (k: string) => k } }))
// The store as models read it live: the test's own, once made.
const live = vi.hoisted(() => ({ store: undefined as any }))
vi.mock('../store', () => ({ store: { getState: () => live.store?.getState() ?? { auth: {} } } }))
vi.mock('../services/oidc', () => ({ oidcUpgradeURL: (url?: string) => url }))
vi.mock('../services/CloudSync', () => ({ default: { all: async () => undefined } }))

import accounts from './accounts'
import devices from './devices'
import networks from './networks'
import tags from './tags'
import files from './files'
import jobs from './jobs'
import products from './products'
import partnerStats from './partnerStats'
import applicationTypes from './applicationTypes'
import organization from './organization'
import search from './search'
import sessions from './sessions'
import {
  ACCOUNT_STATE,
  accountCache,
  readFor,
  requestStarted,
  requestsAfter,
  sentInOrder,
  startedAt,
} from './accountScope'
import lists, { listGeneration, listState, listsReadFrom, needsRead } from './lists'
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import { accountStore } from '../hooks/useAccountStore'
import { selectDeviceModelAttributes } from '../selectors/devices'

const stub = (state: object = {}, effects: string[] = []) => ({
  state,
  reducers: { set: (s: any, p: any) => ({ ...s, ...p }) },
  effects: () => Object.fromEntries(effects.map(name => [name, async () => undefined])),
})

const member = (id: string) => ({ account: { id, email: `${id}@x` }, name: id, roleId: 'r', roleName: 'r' })

function makeStore() {
  const store = init({
    models: {
      accounts,
      devices,
      networks,
      tags,
      files,
      jobs,
      products,
      partnerStats,
      applicationTypes,
      organization,
      search,
      sessions,
      lists,
      auth: stub({ user: { id: 'ME', email: 'me@x' } }),
      user: stub({ id: 'ME' }),
      ui: stub({ columns: [], deviceTimeSeries: undefined, serviceTimeSeries: undefined, silent: undefined }),
      connections: stub({ all: [] }, [
        'updateConnectionState',
        'updateFromServices',
        'forget',
        'clearByDevice',
        'fetch',
      ]),
      logs: stub({}, ['reset']),
    } as any,
    plugins: [immerPlugin()],
  })
  const dispatch = store.dispatch as any
  dispatch.accounts.set({ membership: [member('A'), member('B')], activeId: 'A' })
  // Each account holds something already: what an answer must not reach.
  for (const id of ['A', 'B']) {
    dispatch.devices.set({
      ...heldRows([{ id: `${id}-held`, accountId: id, services: [] }]),
      initialized: true,
      accountId: id,
    })
    dispatch.networks.cache({ accountId: id, networks: [], at: 0, list: 'replace' })
    dispatch.tags.putAccount({ accountId: id, tags: [] })
    dispatch.files.cache({ accountId: id, files: [], at: 0, list: 'replace', drop: [] })
    dispatch.jobs.cache({ accountId: id, jobs: [], at: 0, list: 'replace' })
    dispatch.products.set({ ...heldRows([]), accountId: id })
    dispatch.partnerStats.set({ all: [], accountId: id })
    dispatch.applicationTypes.putAccount({ accountId: id, applicationTypes: [] })
    dispatch.organization.putAccount({ id, organization: { id, name: `${id} held` } })
  }
  live.store = store
  listsReadFrom(() => store.getState())
  return store
}

const login = (account: object) => ({ data: { data: { login: { account } } } })
const session = (id: string) => ({
  id,
  timestamp: 0,
  endpoint: { platform: 1 },
  target: { id: `${id}-service`, name: 's', device: { id: `${id}-device`, name: 'd' } },
})

// Each effect: how it is started for A, what graphql answers, and what of A's slice the answer is.
type Row = {
  name: string
  start: (dispatch: any) => Promise<unknown>
  answers: Record<string, unknown | unknown[]> // an array: one answer a request, in turn
  slice: (state: any, id: string) => unknown
  answered: unknown
  // B's slice after: as it was, unless the effect reads B too.
  bAfter?: unknown
  // A's slice once A is forgotten: none, or an empty part of a list every account shares.
  forgottenAs?: unknown
  // A's slice once A is forgotten and reached again, where a read the effect starts after that lands.
  rejoinedAs?: unknown
}

const rows: Row[] = [
  {
    name: 'devices.fetchList',
    start: d => d.devices.fetchList({ accountId: 'A' }),
    answers: { list: login({ devices: { items: [{ id: 'new' }], total: 1 } }) },
    // The list: what it read. A-held, unlisted now, stays in the cache beside it (models/itemCache).
    slice: (s, id) => listedOf(s.devices[id])?.map((d: any) => d.id),
    answered: ['new'],
  },
  {
    name: 'devices.fetchSingleFull',
    start: d => d.devices.fetchSingleFull({ id: 'new', accountId: 'A' }),
    answers: { full: { data: { data: { login: { device: [{ id: 'new' }] } } } } },
    slice: (s, id) => devicesOf(s.devices[id])?.map((d: any) => d.id),
    answered: ['A-held', 'new'],
  },
  {
    name: 'devices.fetchDevices',
    start: d => d.devices.fetchDevices({ ids: ['new'], accountId: 'A' }),
    answers: { preload: login({ device: [{ id: 'new' }] }) },
    slice: (s, id) => devicesOf(s.devices[id])?.map((d: any) => d.id),
    answered: ['A-held', 'new'],
  },
  {
    name: 'devices.addVirtualDevice (in the gateway’s account)',
    start: d =>
      d.devices.addVirtualDevice({ gateway: { id: 'A-held', accountId: 'A', services: [] }, name: 'v', host: 'h' }),
    answers: {
      addVirtual: { id: 'virtual' },
      full: [
        { data: { data: { login: { device: [{ id: 'virtual' }] } } } },
        { data: { data: { login: { device: [{ id: 'A-held' }] } } } },
      ],
    },
    slice: (s, id) => devicesOf(s.devices[id])?.map((d: any) => d.id),
    answered: ['virtual', 'A-held'],
    // Its device reads start once the device is added, after A is reached again: they land.
    rejoinedAs: ['virtual', 'A-held'],
  },
  {
    name: 'networks.fetch',
    start: d => d.networks.fetch({ accountId: 'A' }),
    answers: {
      networks: login({
        networks: [
          {
            id: 'n1',
            name: 'n1',
            owner: { id: 'A' },
            permissions: [],
            created: 0,
            connections: [],
            access: [],
            tags: [],
          },
        ],
      }),
    },
    slice: (s, id) => rowsOf(s.networks, id)?.map((n: any) => n.id),
    answered: ['n1'],
  },
  {
    name: 'tags.fetch',
    start: d => d.tags.fetch('A'),
    answers: { basic: login({ tags: [{ name: 't1', color: 1, created: 0 }] }) },
    slice: (s, id) => s.tags.all[id]?.map((t: any) => t.name),
    answered: ['t1'],
  },
  {
    name: 'files.fetch',
    start: d => d.files.fetch('A'),
    answers: { files: login({ files: [{ id: 'f1', versions: { items: [] } }] }) },
    slice: (s, id) => rowsOf(s.files, id)?.map((f: any) => f.id),
    answered: ['f1'],
  },
  {
    name: 'jobs.fetch',
    start: d => d.jobs.fetch({ accountId: 'A' }),
    answers: { jobs: login({ jobs: { items: [{ id: 'j1' }], total: 1 } }) },
    slice: (s, id) => rowsOf(s.jobs, id)?.map((j: any) => j.id),
    answered: ['j1'],
  },
  {
    name: 'products.fetch',
    start: d => d.products.fetch('A'),
    answers: { products: login({ deviceProducts: { items: [{ id: 'p1' }] } }) },
    slice: (s, id) => listOf(s.products[id])?.map((p: any) => p.id),
    answered: ['p1'],
  },
  {
    name: 'partnerStats.fetch',
    start: d => d.partnerStats.fetch('A'),
    answers: { partners: login({ partnerEntities: [{ id: 'e1' }] }) },
    slice: (s, id) => s.partnerStats[id]?.all.map((e: any) => e.id),
    answered: ['e1'],
  },
  {
    name: 'applicationTypes.fetch',
    start: d => d.applicationTypes.fetch('A'),
    answers: { basic: login({ applicationTypes: [{ id: 1, name: 'one' }] }) },
    slice: (s, id) => s.applicationTypes.account[id]?.map((t: any) => t.id),
    answered: [1],
  },
  {
    name: 'organization.fetch',
    start: d => d.organization.fetch(),
    answers: {
      organizations: {
        data: {
          data: {
            login: {
              _1: { organization: { id: 'A', name: 'A read', created: 0, members: [], roles: [] } },
              _2: { organization: { id: 'B', name: 'B read', created: 0, members: [], roles: [] } },
            },
          },
        },
      },
    },
    slice: (s, id) => s.organization.accounts[id]?.name,
    answered: 'A read',
    bAfter: 'B read',
  },
  {
    name: 'search.fetch (the account looked at)',
    start: d => d.search.fetch('x'),
    answers: {
      basic: login({
        id: 'A',
        devices: {
          items: [{ id: 'd1', name: 'd1', platform: 1, owner: { email: 'e' }, services: [{ name: 's', id: 's1' }] }],
        },
        networks: [],
      }),
    },
    slice: (s, id) => s.search.results[id]?.map((r: any) => r.serviceId),
    answered: ['s1'],
  },
  {
    name: 'sessions.fetch (every account at once)',
    start: d => d.sessions.fetch(),
    answers: {
      sessions: {
        data: {
          data: {
            login: {
              _1: { sessions: [session('sA')] },
              _2: { sessions: [session('sB')] },
            },
          },
        },
      },
    },
    slice: (s, id) => s.sessions.all.filter((x: any) => x.target.accountId === id).map((x: any) => x.id),
    answered: ['sA'],
    bAfter: ['sB'],
    forgottenAs: [],
  },
]

const scenarios = {
  // Another account chosen while the request is out: A's slice takes the answer, B's is as it was.
  switched: (dispatch: any) => dispatch.accounts.set({ activeId: 'B' }),
  // A no longer reached (left, a join ended): forgotten, and the answer makes nothing of it again.
  forgotten: async (dispatch: any, state: any) => {
    dispatch.accounts.set({ membership: state.accounts.membership.filter((m: any) => m.account.id !== 'A') })
    await dispatch.accounts.forget(['A'])
  },
  // A forgotten and reached again (unjoined and joined again) while the request is out: what it read is of the reach
  // that ended, and lands nowhere.
  'forgotten and reached again': async (dispatch: any, state: any) => {
    dispatch.accounts.set({ membership: state.accounts.membership.filter((m: any) => m.account.id !== 'A') })
    await dispatch.accounts.forget(['A'])
    dispatch.accounts.set({ membership: state.accounts.membership })
  },
}

beforeEach(() => {
  pending.length = 0
  for (const key of [
    'list',
    'full',
    'preload',
    'addVirtual',
    'networks',
    'files',
    'jobs',
    'partners',
    'organizations',
    'basic',
    'products',
    'sessions',
  ])
    api[key] = later(key)
})

describe.each(Object.entries(scenarios))('an answer for A, after A is %s', (scenario, act) => {
  it.each(rows)('$name', async row => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    const bBefore = row.slice(store.getState(), 'B')

    const running = row.start(dispatch)
    await act(dispatch, store.getState())
    // Answer every request as it is asked (a read can follow another's answer).
    const answers = Object.fromEntries(
      Object.entries(row.answers).map(([k, v]) => [k, Array.isArray(v) ? [...v] : [v]])
    )
    for (let i = 0; i < 10; i++) {
      await new Promise(resolve => setTimeout(resolve, 0))
      const request = pending.shift()
      if (!request) break
      const queue = answers[request.key]
      request.resolve(queue.length > 1 ? queue.shift() : queue[0])
    }
    await running

    const state = store.getState()
    expect(row.slice(state, 'B')).toEqual('bAfter' in row ? row.bAfter : bBefore)
    if (scenario === 'switched') expect(row.slice(state, 'A')).toEqual(row.answered)
    else if (scenario === 'forgotten' || !('rejoinedAs' in row)) expect(row.slice(state, 'A')).toEqual(row.forgottenAs)
    else expect(row.slice(state, 'A')).toEqual(row.rejoinedAs)
  })
})

/* Loading is each account's own: a read of A still out after a switch to B never shows B as loading, nor does its end
   show B as done. */
const loads = [
  { name: 'files', key: 'files', start: (d: any, id: string) => d.files.fetch(id), list: 'files' },
  {
    name: 'networks',
    key: 'networks',
    start: (d: any, id: string) => d.networks.fetch({ accountId: id }),
    list: 'networks',
  },
  {
    name: 'jobs',
    key: 'jobs',
    start: (d: any, id: string) => d.jobs.fetch({ accountId: id }),
    list: 'jobs',
  },
  {
    name: 'search',
    key: 'basic',
    start: (d: any, id: string) => {
      d.accounts.set({ activeId: id })
      return d.search.fetch('x')
    },
    list: 'search',
  },
]

describe.each(loads)('$name loading, by account', ({ key, start, list }) => {
  const reads = (state: any) => state
  const isReading = (state: any, id: string) => listState(state, list as any, id).loading
  it('says each account’s reads alone', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    const a = start(dispatch, 'A')
    const b = start(dispatch, 'B')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(isReading(reads(store.getState()), 'A')).toBe(true)
    expect(isReading(reads(store.getState()), 'B')).toBe(true)
    const [forA, forB] = pending.filter(request => request.key === key)
    forA.resolve('ERROR')
    await a
    expect(isReading(reads(store.getState()), 'A')).toBe(false)
    expect(isReading(reads(store.getState()), 'B')).toBe(true)
    forB.resolve('ERROR')
    await b
    expect(isReading(reads(store.getState()), 'B')).toBe(false)
  })
})

describe('accounts.forget', () => {
  it('drops the account’s sessions and search results with the rest', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    const held = (id: string, accountId: string) => ({ id, target: { id: 's', accountId, deviceId: 'd' } })
    dispatch.sessions.set({ all: [held('sA', 'A'), held('sB', 'B')] })
    dispatch.search.set({ results: { A: [{ serviceId: 'a' }], B: [{ serviceId: 'b' }] } })
    await dispatch.accounts.forget(['A'])
    const state = store.getState() as any
    expect(state.sessions.all.map((s: any) => s.id)).toEqual(['sB'])
    expect(Object.keys(state.search.results)).toEqual(['B'])
  })

  it('takes the account from every slice kept by account, and every cache beside the store, at once', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    const held = (id: string, accountId: string) => ({ id, target: { id: 's', accountId, deviceId: 'd' } })
    dispatch.sessions.set({ all: [held('sA', 'A'), held('sB', 'B')] })
    dispatch.search.set({ results: { A: [], B: [] } })
    dispatch.accounts.set({
      locks: { A: { code: 'SSO_REQUIRED', accountId: 'A' }, B: { code: 'SSO_REQUIRED', accountId: 'B' } },
    })
    const told: unknown[] = []
    const off = accountCache(forgotten => told.push(forgotten))
    await dispatch.accounts.forget(['A'])
    off()

    const state = store.getState() as any
    for (const [name, keyed] of Object.entries(ACCOUNT_STATE))
      for (const path of keyed.lookups) {
        const lookup = path ? state[name][path] : state[name]
        expect({ name, path, A: 'A' in lookup }).toEqual({ name, path, A: false })
        expect({ name, path, B: 'B' in lookup }).toEqual({ name, path, B: true })
      }
    expect(state.sessions.all.map((s: any) => s.id)).toEqual(['sB'])
    expect(told).toEqual([['A']])
  })

  it('a read of every account’s sessions made before one since writes nothing over it', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    // getAccountIds: the person's own first, then A and B.
    const asked = (sessions: object) => ({ data: { data: { login: sessions } } })
    const older = dispatch.sessions.fetch()
    await new Promise(resolve => setTimeout(resolve, 0))
    const member = (store.getState() as any).accounts.membership
    dispatch.accounts.set({ membership: member.filter((m: any) => m.account.id !== 'A') })
    await dispatch.accounts.forget(['A'])
    dispatch.accounts.set({ membership: member })
    const newer = dispatch.sessions.fetch()
    await new Promise(resolve => setTimeout(resolve, 0))
    const [first, second] = pending.filter(request => request.key === 'sessions')
    second.resolve(asked({ _1: { sessions: [session('sA-new')] }, _2: { sessions: [session('sB-new')] } }))
    await newer
    first.resolve(asked({ _1: { sessions: [session('sA-old')] }, _2: { sessions: [session('sB-old')] } }))
    await older
    // Only the latest read writes: the earlier one, answering after, says what is no longer so.
    const ids = (store.getState() as any).sessions.all.map((x: any) => x.id).sort()
    expect(ids).toEqual(['sA-new', 'sB-new'])
  })
})

/* An account let in — its lock cleared, here by an access read — is a reset of it, through the same forgetting: what was
   read of it while it was locked goes from every cache, a read of it still out lands nowhere, and what is shown of it
   is read again. */
describe('an account let in', () => {
  const NEED = { code: 'SSO_REQUIRED', accountId: 'A', url: 'https://login.test/upgrade' }
  const access = (...locked: string[]) => ({
    data: {
      data: {
        login: { access: locked.map(id => ({ organizationId: id, status: 'sso_required', url: NEED.url })) },
      },
    },
  })

  it('is forgotten in every cache, a read of it started while it was locked is void, and the store kept', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    dispatch.accounts.set({ locks: { A: NEED, B: { ...NEED, accountId: 'B' } } })
    api.basic = vi.fn(async () => access('B'))
    api.sessions = vi.fn(async () => 'ERROR')
    const told: unknown[] = []
    const off = accountCache(forgotten => told.push(forgotten))
    const whileLocked = readFor('A')
    await dispatch.accounts.fetchAccess()
    off()
    const state = store.getState() as any
    expect(Object.keys(state.accounts.locks)).toEqual(['B'])
    expect(told).toEqual([['A']])
    // Its slices stay, settings and all: read again in place (reopen).
    expect(devicesOf(state.devices.A).map((d: any) => d.id)).toEqual(['A-held'])
    expect(whileLocked()).toBe(false)
    expect(state.accounts.letIn).toBe(1)
  })

  // A list as one loaded read leaves it: read, at this offset.
  const loaded = (dispatch: any, list: string, key: string, from = 0) => {
    const gen = listGeneration({ list: list as any, key })
    dispatch.lists.started({ list, key, gen, more: false })
    dispatch.lists.ended({ list, key, gen, more: false, ok: true, from })
  }
  const letInB = async (dispatch: any) => {
    dispatch.accounts.set({ locks: { B: { ...NEED, accountId: 'B' } } })
    api.basic = vi.fn(async () => access())
    api.sessions = vi.fn(async () => 'ERROR')
    await dispatch.accounts.fetchAccess()
  }
  const items = (...ids: string[]) => login({ devices: { items: ids.map(id => ({ id })), total: 1000 } })

  it('its lists need reading again, none left loading — devices, networks, products, partner stats, files, jobs', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    const kinds = ['devices', 'networks', 'products', 'partnerStats', 'files', 'jobs']
    for (const list of kinds) {
      loaded(dispatch, list, 'B', list === 'devices' ? 100 : 0)
      loaded(dispatch, list, 'A')
      dispatch.lists.started({ list, key: 'B', gen: listGeneration({ list: list as any, key: 'B' }), more: true })
    }
    await letInB(dispatch)
    const state = store.getState() as any
    for (const list of kinds) {
      expect({ list, ...listState(state, list as any, 'B') }).toEqual({
        list,
        loaded: true,
        stale: true,
        from: list === 'devices' ? 100 : 0,
        loading: false,
        loadingMore: false,
        reads: expect.any(Number),
        voids: expect.any(Number),
      })
      expect(listState(state, list as any, 'B').voids).toBeGreaterThan(0)
      expect({ list, A: needsRead(state, list as any, 'A') }).toEqual({ list, A: false })
    }
    // What they hold is kept meanwhile.
    expect(devicesOf(state.devices.B).map((d: any) => d.id)).toEqual(['B-held'])
  })

  it('an inactive account’s networks are read again on its next look, shown meanwhile', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    loaded(dispatch, 'networks', 'B')
    await dispatch.networks.fetchIfEmpty('B')
    expect(pending.filter(request => request.key === 'networks')).toHaveLength(0)
    await letInB(dispatch)
    void dispatch.networks.fetchIfEmpty('B')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(pending.filter(request => request.key === 'networks')).toHaveLength(1)
  })

  it('a device list let go of is read again whole on its next look: in one query to graphql’s cap, by pages beyond', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    loaded(dispatch, 'devices', 'B', 19950)
    await letInB(dispatch)
    const asked: any[] = []
    api.list = vi.fn(async (options: any) => {
      asked.push([options.from, options.size])
      return items(...Array.from({ length: options.size }, (_, i) => `d${options.from + i}`))
    })
    await dispatch.devices.fetchIfEmpty('B')
    // Every row it had (to 19950 + 50), at most 10,000 a request.
    expect(asked).toEqual([
      [0, 10000],
      [10000, 10000],
    ])
    const state = store.getState() as any
    expect(listedOf(state.devices.B)).toHaveLength(20000)
    expect(listState(state, 'devices', 'B')).toMatchObject({ loaded: true, stale: false, from: 19950, loading: false })

    // One loaded within the cap: one query, one consistent answer.
    loaded(dispatch, 'devices', 'B', 2950)
    dispatch.lists.expire({ list: 'devices', keys: ['B'] })
    asked.length = 0
    await dispatch.devices.fetchIfEmpty('B')
    expect(asked).toEqual([[0, 3000]])
  })

  it('a device list read again whole is written only once every page answered: one failing leaves it as it was', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    loaded(dispatch, 'devices', 'B', 10950)
    await letInB(dispatch)
    api.list = vi.fn(async (options: any) =>
      options.from === 0 ? items(...Array.from({ length: 10000 }, (_, i) => `d${i}`)) : 'ERROR'
    )
    await dispatch.devices.fetchIfEmpty('B')
    const state = store.getState() as any
    expect(devicesOf(state.devices.B).map((d: any) => d.id)).toEqual(['B-held'])
    expect(listState(state, 'devices', 'B')).toMatchObject({ from: 10950, stale: true, loading: false })
  })

  it('a file’s runs start afresh once the account’s rows are read again, and are read again where shown', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    loaded(dispatch, 'jobs', 'A/file', 50)
    api.jobs = vi.fn(async () => login({ jobs: { items: [], total: 0 } }))
    await dispatch.jobs.fetch({ accountId: 'A' })
    const state = store.getState() as any
    expect(listState(state, 'jobs', 'A/file')).toMatchObject({ loaded: false, from: 0 })
    expect(needsRead(state, 'jobs', 'A/file')).toBe(true)
    expect(needsRead(state, 'jobs', 'A')).toBe(false)
  })

  it('a file’s runs read meanwhile start afresh too: the account’s rows are replaced as they are when it answers', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.jobs = later('jobs')
    const account = dispatch.jobs.fetch({ accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    const file = dispatch.jobs.fetch({ accountId: 'A', fileID: 'file' })
    await new Promise(resolve => setTimeout(resolve, 0))
    const [forAccount, forFile] = pending.filter(request => request.key === 'jobs')
    forFile.resolve(login({ jobs: { items: [], total: 0 } }))
    await file
    expect(needsRead(store.getState() as any, 'jobs', 'A/file')).toBe(false)
    forAccount.resolve(login({ jobs: { items: [], total: 0 } }))
    await account
    expect(needsRead(store.getState() as any, 'jobs', 'A/file')).toBe(true)
  })

  it('a filter changed while a next page is out: that page never lands on the new list, nor moves its offset', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    loaded(dispatch, 'devices', 'B', 0)
    api.list = later('list')
    const more = dispatch.devices.fetchList({ accountId: 'B', more: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    const filtered = dispatch.devices.fetchList({ accountId: 'B' })
    await new Promise(resolve => setTimeout(resolve, 0))
    const [forMore, forFilter] = pending.filter(request => request.key === 'list')
    forFilter.resolve(items('new'))
    await filtered
    forMore.resolve(items('old-page'))
    await more
    const state = store.getState() as any
    expect(listedOf(state.devices.B).map((d: any) => d.id)).toEqual(['new'])
    expect(listState(state, 'devices', 'B')).toMatchObject({ from: 0, loading: false, loadingMore: false })
  })

  it('a saved service not found while an account is locked is kept: not finding it is no sign it is gone', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    dispatch.accounts.set({ locks: { B: { ...NEED, accountId: 'B' } } })
    // Access, read again before anything is forgotten, says B is locked.
    api.basic = vi.fn(async () => access('B'))
    const forget = vi.fn()
    dispatch.connections.forget = forget
    api.full = vi.fn(async () => ({ data: { data: { login: { device: [] } } } }))
    await dispatch.devices.fetchSingleFull({ id: 'S', accountId: 'A', isService: true })
    expect(forget).not.toHaveBeenCalled()
  })

  it('a device list an older build stored paged is taken into the lists’ state once', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    dispatch.devices.rootSet({ B: { ...(store.getState() as any).devices.B, initialized: true, from: 150 } })
    await dispatch.lists.migrate()
    expect(listState(store.getState() as any, 'devices', 'B')).toMatchObject({ loaded: true, from: 150 })
    // One expired by an older build (rows kept, initialized cleared): its paging kept, to be read again first.
    dispatch.devices.rootSet({
      C: { ...(store.getState() as any).devices.B, initialized: false, from: 100, all: [{ id: 'c' }] },
    })
    await dispatch.lists.migrate()
    expect(listState(store.getState() as any, 'devices', 'C')).toMatchObject({ loaded: true, stale: true, from: 100 })
    // Once: what the lists' state says since is kept.
    dispatch.devices.rootSet({ B: { ...(store.getState() as any).devices.B, from: 300 } })
    await dispatch.lists.migrate()
    expect(listState(store.getState() as any, 'devices', 'B').from).toBe(150)
  })

  it('a first page of runs read again: a next page still out never lands on it, nor moves its offset', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    loaded(dispatch, 'jobs', 'A', 150)
    api.jobs = later('jobs')
    const page = dispatch.jobs.fetch({ accountId: 'A', more: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    const first = dispatch.jobs.fetch({ accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    const [forPage, forFirst] = pending.filter(request => request.key === 'jobs')
    forFirst.resolve(login({ jobs: { items: [], total: 400 } }))
    await first
    forPage.resolve(login({ jobs: { items: [{ id: 'late', jobDevices: [] }], total: 400 } }))
    await page
    const state = store.getState() as any
    expect(listState(state, 'jobs', 'A')).toMatchObject({ from: 0, loading: false, loadingMore: false })
    expect((rowsOf(state.jobs, 'A') || []).map((j: any) => j.id)).toEqual([])
  })

  it('a list let go of with a read out is counted, so a view showing it reads again; one superseded is not', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    for (const list of ['jobs', 'search', 'devices'])
      dispatch.lists.started({ list, key: 'B', gen: listGeneration({ list: list as any, key: 'B' }), more: false })
    await letInB(dispatch)
    for (const list of ['jobs', 'search', 'devices'])
      expect({ list, ...listState(store.getState() as any, list as any, 'B') }).toMatchObject({
        list,
        voids: expect.any(Number),
        loading: false,
      })
    // A refresh clicked again while one is out lets it go: not loading, so another can start — and, replaced by the
    // read that follows, it is no list let go of: nothing reads it again for it (a read never supersedes itself on).
    dispatch.lists.started({
      list: 'devices',
      key: 'A',
      gen: listGeneration({ list: 'devices', key: 'A' }),
      more: false,
    })
    dispatch.lists.supersede({ list: 'devices', key: 'A' })
    expect(listState(store.getState() as any, 'devices', 'A')).toMatchObject({ loading: false, voids: 0 })
  })

  it('a detail read again that fails stays to be read again: nothing of it was read fresh', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    loaded(dispatch, 'detail', 'A/D')
    await letInB(dispatch)
    api.full = vi.fn(async () => 'ERROR')
    await dispatch.devices.fetchSingleFull({ id: 'D', accountId: 'A' })
    expect(listState(store.getState() as any, 'detail', 'A/D')).toMatchObject({ stale: true, loading: false })
  })

  it('a run read on its own is no part of the list: a first page replacing the list leaves it to land', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.jobs = later('jobs')
    const single = dispatch.jobs.fetchSingle({ accountId: 'A', jobId: 'old' })
    await new Promise(resolve => setTimeout(resolve, 0))
    const first = dispatch.jobs.fetch({ accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    const [forSingle, forFirst] = pending.filter(request => request.key === 'jobs')
    // A first page, not every run there is (a complete one would say the run is gone: models/itemCache).
    forFirst.resolve(login({ jobs: { items: [], total: 5 } }))
    await first
    forSingle.resolve(login({ jobs: { items: [{ id: 'old', jobDevices: [] }], total: 1 } }))
    await single
    expect((rowsOf((store.getState() as any).jobs, 'A') || []).map((j: any) => j.id)).toEqual(['old'])
  })

  it('a network read on its own marks the network loaded as it is now: what the list wrote meanwhile stays', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    const before = { id: 'N', accountId: 'A', cloud: true, name: 'old', serviceIds: [] }
    dispatch.networks.cache({ accountId: 'A', networks: [before], at: 0, list: 'replace' })
    api.single = later('single')
    const read = dispatch.networks.fetchSingle({ network: before })
    await new Promise(resolve => setTimeout(resolve, 0))
    dispatch.networks.cache({ accountId: 'A', networks: [{ ...before, name: 'new' }], at: 0, list: 'replace' })
    pending
      .find(request => request.key === 'single')!
      .resolve({ data: { data: { login: { network: { id: 'N', connections: [] } } } } })
    await read
    const now = rowsOf((store.getState() as any).networks, 'A')[0]
    expect({ name: now.name, loaded: now.loaded }).toEqual({ name: 'new', loaded: true })
  })

  it.each([
    [
      'products',
      (d: any) => d.products.fetch('A'),
      'products',
      (s: any) => listOf(s.products.A)?.map((p: any) => p.id),
    ],
    ['files', (d: any) => d.files.fetch('A'), 'files', (s: any) => rowsOf(s.files, 'A')?.map((f: any) => f.id)],
  ])('%s read again over a read still out: the older answering last never lands', async (_, start, key, rows) => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api[key] = later(key)
    const older = start(dispatch)
    await new Promise(resolve => setTimeout(resolve, 0))
    const newer = start(dispatch)
    await new Promise(resolve => setTimeout(resolve, 0))
    const [first, second] = pending.filter(request => request.key === key)
    const answer = (id: string) =>
      key === 'products'
        ? login({ deviceProducts: { items: [{ id }] } })
        : login({ files: [{ id, versions: { items: [] } }] })
    second.resolve(answer('new'))
    await newer
    first.resolve(answer('old'))
    await older
    expect(rows(store.getState() as any)).toEqual(['new'])
  })

  it('a job asked for again after its read was voided starts its own read at once, and waits for it', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.jobs = later('jobs')
    void dispatch.jobs.fetchSingle({ accountId: 'B', jobId: 'K' })
    await new Promise(resolve => setTimeout(resolve, 0))
    await letInB(dispatch)
    const again = dispatch.jobs.fetchSingle({ accountId: 'B', jobId: 'K' })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(pending.filter(request => request.key === 'jobs')).toHaveLength(2)
    let done = false
    again.then(() => (done = true))
    pending.filter(request => request.key === 'jobs')[1].resolve(login({ jobs: { items: [], total: 0 } }))
    await again
    expect(done).toBe(true)
  })

  it('a network’s devices read for a read since voided are never written', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.preload = later('preload')
    const read = dispatch.devices.fetchDevices({ ids: ['late'], accountId: 'A', current: () => false })
    await new Promise(resolve => setTimeout(resolve, 0))
    pending.find(request => request.key === 'preload')!.resolve(login({ device: [{ id: 'late' }] }))
    await read
    expect(devicesOf((store.getState() as any).devices.A).map((d: any) => d.id)).toEqual(['A-held'])
  })

  it('a saved service not found is kept where an account was locked while it was read', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    // Access, read again before anything is forgotten, says B is locked.
    api.basic = vi.fn(async () => access('B'))
    const forget = vi.fn()
    dispatch.connections.forget = forget
    api.full = later('full')
    const read = dispatch.devices.fetchSingleFull({ id: 'S', accountId: 'A', isService: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    dispatch.accounts.set({ locks: { B: { ...NEED, accountId: 'B' } } })
    pending.find(request => request.key === 'full')!.resolve({ data: { data: { login: { device: [] } } } })
    await read
    expect(forget).not.toHaveBeenCalled()
  })

  it('a product read on its own is no part of the list: reading the list again leaves it to land', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.product = later('product')
    api.products = vi.fn(async () => 'ERROR')
    const single = dispatch.products.fetchSingle({ id: 'P', accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    await dispatch.products.fetch('A')
    pending.find(request => request.key === 'product')!.resolve(login({ deviceProducts: { items: [{ id: 'P' }] } }))
    expect(await single).toMatchObject({ id: 'P' })
  })

  it('runs whose first page failed are never paged further: their first page is read', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    loaded(dispatch, 'jobs', 'A', 100)
    api.jobs = vi.fn(async () => 'ERROR')
    await dispatch.jobs.fetch({ accountId: 'A' })
    const asked: number[] = []
    api.jobs = vi.fn(async (args: any) => (asked.push(args.from), login({ jobs: { items: [], total: 0 } })))
    await dispatch.jobs.loadMore({ accountId: 'A' })
    expect(asked).toEqual([0])
  })

  it('a list read for an account no longer reached as it answers is not said to be read', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    const members = (store.getState() as any).accounts.membership
    dispatch.accounts.set({ membership: members.filter((m: any) => m.account.id !== 'B') })
    api.networks = vi.fn(async () => login({ networks: [] }))
    await dispatch.networks.fetch({ accountId: 'B' })
    expect(listState(store.getState() as any, 'networks', 'B').loaded).toBe(false)
  })

  it('a device read again replaces the read of it still out: the older never lands over the newer', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.full = later('full')
    const older = dispatch.devices.fetchSingleFull({ id: 'A-held', accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    const newer = dispatch.devices.fetchSingleFull({ id: 'A-held', accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    const [first, second] = pending.filter(request => request.key === 'full')
    second.resolve({ data: { data: { login: { device: [{ id: 'A-held', answer: 'newer' }] } } } })
    await newer
    first.resolve({ data: { data: { login: { device: [{ id: 'A-held', answer: 'older' }] } } } })
    await older
    expect(listState(store.getState() as any, 'detail', 'A/A-held')).toMatchObject({ loaded: true, loading: false })
    // The device as the newer read says: the older, answering after, wrote nothing over it (models/itemCache).
    expect(devicesOf((store.getState() as any).devices.A).find((d: any) => d.id === 'A-held')?.answer).toBe('newer')
  })

  it('a detail read of an account forgotten while out is counted: the view showing it reads again', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.product = later('product')
    void dispatch.products.fetchSingle({ id: 'P', accountId: 'B' })
    await new Promise(resolve => setTimeout(resolve, 0))
    await dispatch.accounts.forget(['B'])
    expect(listState(store.getState() as any, 'detail', 'B/product:P').voids).toBeGreaterThan(0)
  })

  it('a job read queued behind one voided is not read again for it: the generation since reads its own', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.jobs = later('jobs')
    void dispatch.jobs.fetchSingle({ accountId: 'B', jobId: 'Q' })
    await new Promise(resolve => setTimeout(resolve, 0))
    const queued = dispatch.jobs.fetchSingle({ accountId: 'B', jobId: 'Q' })
    await letInB(dispatch)
    pending
      .filter(request => request.key === 'jobs')
      .forEach(request => request.resolve(login({ jobs: { items: [], total: 0 } })))
    await queued
    expect(pending.filter(request => request.key === 'jobs')).toHaveLength(1)
  })

  it('a detail read already refused when its account is let in is read again by the view showing it', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.product = vi.fn(async () => 'ERROR')
    await dispatch.products.fetchSingle({ id: 'P', accountId: 'B' })
    const before = listState(store.getState() as any, 'detail', 'B/product:P').voids
    await letInB(dispatch)
    expect(listState(store.getState() as any, 'detail', 'B/product:P').voids).toBeGreaterThan(before)
  })

  it('runs are paged further only from a first page that answered', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    const asked: number[] = []
    api.jobs = vi.fn(async (args: any) => (asked.push(args.from), 'ERROR'))
    await dispatch.jobs.loadMore({ accountId: 'A' })
    expect(asked).toEqual([0])
  })

  it('a file read on its own is of its account: another let in leaves it to land', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.files = later('files')
    const read = dispatch.files.fetchSingle({ accountId: 'A', fileId: 'F' })
    await new Promise(resolve => setTimeout(resolve, 0))
    await letInB(dispatch)
    pending.find(request => request.key === 'files')!.resolve(login({ files: [{ id: 'F', versions: { items: [] } }] }))
    await read
    expect((rowsOf((store.getState() as any).files, 'A') || []).map((f: any) => f.id)).toContain('F')
  })

  it('the device list as views see it stays the same object while another list is read', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    const before = selectDeviceModelAttributes(store.getState() as any)
    dispatch.lists.started({ list: 'jobs', key: 'A', gen: listGeneration({ list: 'jobs', key: 'A' }), more: false })
    expect(selectDeviceModelAttributes(store.getState() as any)).toBe(before)
  })

  it('a jobs list’s total goes with its account', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    dispatch.jobs.set({ totals: { A: 3, 'A/file': 2, B: 5 } })
    await dispatch.accounts.forget(['A'])
    expect((store.getState() as any).jobs.totals).toEqual({ B: 5 })
  })

  it('a job read on its own is of its account: another let in leaves it to land, and its file lists’ drop too', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.jobs = later('jobs')
    const single = dispatch.jobs.fetchSingle({ accountId: 'A', jobId: 'J2' })
    await new Promise(resolve => setTimeout(resolve, 0))
    await letInB(dispatch)
    const first = dispatch.jobs.fetch({ accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    const [forSingle, forFirst] = pending.filter(request => request.key === 'jobs')
    // A first page, not every run there is (a complete one would say the run is gone: models/itemCache).
    forFirst.resolve(login({ jobs: { items: [], total: 5 } }))
    await first
    forSingle.resolve(login({ jobs: { items: [{ id: 'J2', jobDevices: [] }], total: 1 } }))
    await single
    expect((rowsOf((store.getState() as any).jobs, 'A') || []).map((j: any) => j.id)).toEqual(['J2'])
  })

  it('runs read for a list superseded while they were parsed write nothing', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.jobs = vi.fn(async () => login({ jobs: { items: [{ id: 'old', jobDevices: [] }], total: 1 } }))
    const parse = dispatch.jobs.parse
    dispatch.jobs.parse = async (result: any) => {
      dispatch.lists.supersede({ list: 'jobs', key: 'A' })
      return parse(result)
    }
    await dispatch.jobs.fetch({ accountId: 'A' })
    dispatch.jobs.parse = parse
    expect(rowsOf((store.getState() as any).jobs, 'A') || []).toEqual([])
  })

  it('job events during an outright read wait behind it: no read beside it', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.jobs = later('jobs')
    void dispatch.jobs.fetchSingle({ accountId: 'A', jobId: 'E', replace: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    void dispatch.jobs.fetchSingle({ accountId: 'A', jobId: 'E' })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(pending.filter(request => request.key === 'jobs')).toHaveLength(1)
  })

  it('a device being registered is counted and shown though a read of it since answered first', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.full = later('full')
    const total = (store.getState() as any).devices.A.total
    void dispatch.devices.fetchSingleFull({ id: 'new-device', accountId: 'A', newDevice: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    const refresh = dispatch.devices.fetchSingleFull({ id: 'new-device', accountId: 'A', hidden: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    const [registering, refreshed] = pending.filter(request => request.key === 'full')
    refreshed.resolve({ data: { data: { login: { device: [{ id: 'new-device' }] } } } })
    await refresh
    // The registering read, answering after: its device listed and counted — the newer read's copy kept as it is.
    registering.resolve({ data: { data: { login: { device: [{ id: 'new-device' }] } } } })
    await new Promise(resolve => setTimeout(resolve, 0))
    const state = store.getState() as any
    const added = devicesOf(state.devices.A).find((d: any) => d.id === 'new-device')
    expect(added && !added.hidden).toBe(true)
    expect(state.devices.A.total).toBe(total + 1)
  })

  it('a device registered by two overlapping reads is counted once', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.full = later('full')
    const total = (store.getState() as any).devices.A.total
    const silent = dispatch.devices.fetchSingleFull({ id: 'twice', accountId: 'A', newDevice: true, silent: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    const opened = dispatch.devices.fetchSingleFull({ id: 'twice', accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    for (const request of pending.filter(request => request.key === 'full'))
      request.resolve({ data: { data: { login: { device: [{ id: 'twice' }] } } } })
    await Promise.all([silent, opened])
    expect((store.getState() as any).devices.A.total).toBe(total + 1)
  })

  it('a run read on its own after a first page was asked for is kept over that page’s older answer', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    // Each answer stamped with when its request was sent, as post stamps it.
    const sent = later('jobs')
    api.jobs = (...args: any[]) => {
      const at = requestStarted()
      return (sent as any)(...args).then((answer: any) => startedAt(answer, at))
    }
    const page = dispatch.jobs.fetch({ accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    const single = dispatch.jobs.fetchSingle({ accountId: 'A', jobId: 'run', replace: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    const [forPage, forSingle] = pending.filter(request => request.key === 'jobs')
    forSingle.resolve(login({ jobs: { items: [{ id: 'run', status: 'FINISHED', jobDevices: [] }], total: 1 } }))
    await single
    forPage.resolve(login({ jobs: { items: [{ id: 'other', jobDevices: [] }], total: 1 } }))
    await page
    // Listed still — written since the page was sent — and as its own read found it (models/itemCache).
    const jobs = rowsOf((store.getState() as any).jobs, 'A')
    expect(jobs.map((j: any) => [j.id, j.status])).toEqual([
      ['run', 'FINISHED'],
      ['other', undefined],
    ])
  })

  it('a network read whole on its own after its list was asked for stays loaded as that list lands', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    const net = { id: 'N2', accountId: 'A', cloud: true, name: 'n', serviceIds: [] }
    dispatch.networks.cache({ accountId: 'A', networks: [net], at: 0, list: 'replace' })
    api.networks = later('networks')
    api.single = vi.fn(async () => ({ data: { data: { login: { network: { id: 'N2', connections: [] } } } } }))
    const list = dispatch.networks.fetch({ accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    await dispatch.networks.fetchSingle({ network: net })
    pending
      .find(request => request.key === 'networks')!
      .resolve(
        login({
          networks: [
            {
              id: 'N2',
              name: 'n',
              owner: { id: 'A' },
              permissions: [],
              created: 0,
              connections: [],
              access: [],
              tags: [],
            },
          ],
        })
      )
    await list
    expect(rowsOf((store.getState() as any).networks, 'A').find((n: any) => n.id === 'N2').loaded).toBe(true)
  })

  it('a run read on its own in one account never keeps it out of another account’s page', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    loaded(dispatch, 'jobs', 'B', 0)
    api.jobs = later('jobs')
    const page = dispatch.jobs.fetch({ accountId: 'B', more: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    const single = dispatch.jobs.fetchSingle({ accountId: 'A', jobId: 'both', replace: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    const [forPage, forSingle] = pending.filter(request => request.key === 'jobs')
    forSingle.resolve(login({ jobs: { items: [{ id: 'both', jobDevices: [] }], total: 1 } }))
    await single
    forPage.resolve(login({ jobs: { items: [{ id: 'both', jobDevices: [] }], total: 51 } }))
    await page
    expect((rowsOf((store.getState() as any).jobs, 'B') || []).map((j: any) => j.id)).toContain('both')
  })

  it('a registering voided by its account forgotten registers nothing on a later read', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.full = later('full')
    void dispatch.devices.fetchSingleFull({ id: 'reg', accountId: 'A', newDevice: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    await dispatch.accounts.forget(['A'])
    dispatch.devices.set({ ...heldRows([{ id: 'A-held', accountId: 'A', services: [] }]), total: 5, accountId: 'A' })
    const opened = dispatch.devices.fetchSingleFull({ id: 'reg', accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    for (const request of pending.filter(request => request.key === 'full'))
      request.resolve({ data: { data: { login: { device: [{ id: 'reg' }] } } } })
    await opened
    expect((store.getState() as any).devices.A.total).toBe(5)
  })

  it('a product read on its own is never evicted by a list read that does not list it', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.product = vi.fn(async () => login({ deviceProducts: { items: [{ id: 'deep' }] } }))
    await dispatch.products.fetchSingle({ id: 'deep', accountId: 'A' })
    api.products = vi.fn(async () => login({ deviceProducts: { items: [{ id: 'first' }] } }))
    await dispatch.products.fetch('A')
    // Listed as the list read it; held still, by its id, for the page that shows it (models/itemCache).
    const model = (store.getState() as any).products.A
    expect(listOf(model).map((p: any) => p.id)).toEqual(['first'])
    expect(cached(model.items, 'deep')).toMatchObject({ id: 'deep' })
  })

  it('a run read on its own is never evicted by a first page that does not list it', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.jobs = vi.fn(async () => login({ jobs: { items: [{ id: 'deep', jobDevices: [] }], total: 1 } }))
    await dispatch.jobs.fetchSingle({ accountId: 'A', jobId: 'deep', replace: true })
    api.jobs = vi.fn(async () => login({ jobs: { items: [{ id: 'first', jobDevices: [] }], total: 60 } }))
    await dispatch.jobs.fetch({ accountId: 'A' })
    // Listed as the page read it; held still, by its id, for the page that shows it (models/itemCache).
    const jobs = (store.getState() as any).jobs
    expect(rowsOf(jobs, 'A').map((j: any) => j.id)).toEqual(['first'])
    expect(cached(jobs.items.A, 'deep')).toMatchObject({ id: 'deep' })
  })

  it('a product gone — not found by its id, or absent from a complete list — is evicted', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.product = vi.fn(async () => login({ deviceProducts: { items: [{ id: 'gone' }] } }))
    await dispatch.products.fetchSingle({ id: 'gone', accountId: 'A' })
    api.products = vi.fn(async () => login({ deviceProducts: { items: [{ id: 'first' }], total: 1 } }))
    await dispatch.products.fetch('A')
    expect(listOf((store.getState() as any).products.A).map((p: any) => p.id)).toEqual(['first'])
    api.product = vi.fn(async () => login({ deviceProducts: { items: [] } }))
    await dispatch.products.fetchSingle({ id: 'first', accountId: 'A', replace: true })
    expect(listOf((store.getState() as any).products.A)).toEqual([])
  })

  it('a product page and its settings mounting together share one read of it', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.product = later('product')
    const one = dispatch.products.fetchSingle({ id: 'shared', accountId: 'A' })
    const two = dispatch.products.fetchSingle({ id: 'shared', accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(pending.filter(request => request.key === 'product')).toHaveLength(1)
    pending
      .find(request => request.key === 'product')!
      .resolve(login({ deviceProducts: { items: [{ id: 'shared' }] } }))
    expect(await one).toMatchObject({ id: 'shared' })
    expect(await two).toMatchObject({ id: 'shared' })
  })

  it('a run deleted elsewhere goes once a complete first page no longer lists it', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.jobs = vi.fn(async () => login({ jobs: { items: [{ id: 'deleted', jobDevices: [] }], total: 1 } }))
    await dispatch.jobs.fetchSingle({ accountId: 'A', jobId: 'deleted', replace: true })
    api.jobs = vi.fn(async () => login({ jobs: { items: [], total: 0 } }))
    await dispatch.jobs.fetch({ accountId: 'A' })
    expect(rowsOf((store.getState() as any).jobs, 'A')).toEqual([])
  })

  it('a device held hidden — read on its own — is kept through a list read that does not list it, to be read again', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.full = vi.fn(async () => ({ data: { data: { login: { device: [{ id: 'own' }] } } } }))
    await dispatch.devices.fetchSingleFull({ id: 'own', accountId: 'A', hidden: true })
    api.list = vi.fn(async () => items('listed'))
    await dispatch.devices.fetchList({ accountId: 'A' })
    const model = (store.getState() as any).devices.A
    expect(listedOf(model).map((d: any) => d.id)).toEqual(['listed'])
    // Kept in the cache, but unverified — out of every list of devices, its page reading it again: the list no longer
    // vouches for it.
    expect(cached<any>(model.items, 'own')).toMatchObject({ loaded: false, unverified: true })
    expect(devicesOf(model).map((d: any) => d.id)).not.toContain('own')
  })

  it('the devices of saved connections are what their read says: one no longer answered goes', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    await dispatch.accounts.truncateMergeDevices({
      devices: [{ id: 'old', hidden: true, services: [] }],
      accountId: 'connections',
      at: requestStarted(),
    })
    await dispatch.accounts.truncateMergeDevices({ devices: [], accountId: 'connections', at: requestStarted() })
    expect(devicesOf((store.getState() as any).devices.connections)).toEqual([])
  })

  it('a run asked for by its id and not found is gone from the list', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.jobs = vi.fn(async () => login({ jobs: { items: [{ id: 'deleted2', jobDevices: [] }], total: 1 } }))
    await dispatch.jobs.fetchSingle({ accountId: 'A', jobId: 'deleted2', replace: true })
    api.jobs = vi.fn(async () => login({ jobs: { items: [], total: 0 } }))
    await dispatch.jobs.fetchSingle({ accountId: 'A', jobId: 'deleted2', replace: true })
    expect(rowsOf((store.getState() as any).jobs, 'A').map((j: any) => j.id)).not.toContain('deleted2')
  })

  it('a product as a list sums it up keeps what its own read found beyond that', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.product = vi.fn(async () => login({ deviceProducts: { items: [{ id: 'P3', joinKeys: ['k'] }] } }))
    await dispatch.products.fetchSingle({ id: 'P3', accountId: 'A' })
    api.products = vi.fn(async () => login({ deviceProducts: { items: [{ id: 'P3', name: 'p' }], total: 1 } }))
    await dispatch.products.fetch('A')
    expect(listOf((store.getState() as any).products.A)[0]).toMatchObject({ id: 'P3', name: 'p', joinKeys: ['k'] })
  })

  it('a run found gone by its id is not put back by a page asked for before that answers after', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    const sent = later('jobs')
    api.jobs = (...args: any[]) => {
      const at = requestStarted()
      return (sent as any)(...args).then((answer: any) => startedAt(answer, at))
    }
    const page = dispatch.jobs.fetch({ accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    const lookup = dispatch.jobs.fetchSingle({ accountId: 'A', jobId: 'zombie', replace: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    const [forPage, forLookup] = pending.filter(request => request.key === 'jobs')
    forLookup.resolve(login({ jobs: { items: [], total: 0 } }))
    await lookup
    forPage.resolve(login({ jobs: { items: [{ id: 'zombie', jobDevices: [] }], total: 1 } }))
    await page
    expect((rowsOf((store.getState() as any).jobs, 'A') || []).map((j: any) => j.id)).not.toContain('zombie')
  })

  it('a run named by its id is that run or none — never another put in its place', async () => {
    const { selectScript } = await import('../selectors/scripting')
    const id = (n: number) => `${n}`.padStart(36, '0')
    const state = {
      ...(makeStore().getState() as any),
      files: { ids: { A: ['F'] }, items: { A: heldRows([{ id: 'F' }]).items } },
      jobs: {
        ids: { A: [id(2)] },
        items: { A: heldRows([{ id: id(2), file: { id: 'F' }, created: '2026-01-02' }]).items },
        totals: {},
      },
    }
    expect(selectScript(state, undefined, 'F', id(1))?.job).toBeUndefined()
    expect(selectScript(state, undefined, 'F', id(2))?.job?.id).toBe(id(2))
    expect(selectScript(state, undefined, 'F', 'latest')?.job?.id).toBe(id(2))
  })

  it('a run found gone by a lookup older than a page that lists it stays', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    const sent = later('jobs')
    api.jobs = (...args: any[]) => {
      const at = requestStarted()
      return (sent as any)(...args).then((answer: any) => startedAt(answer, at))
    }
    const lookup = dispatch.jobs.fetchSingle({ accountId: 'A', jobId: 'alive', replace: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    const page = dispatch.jobs.fetch({ accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    const [forLookup, forPage] = pending.filter(request => request.key === 'jobs')
    forPage.resolve(login({ jobs: { items: [{ id: 'alive', jobDevices: [] }], total: 1 } }))
    await page
    forLookup.resolve(login({ jobs: { items: [], total: 0 } }))
    await lookup
    expect((rowsOf((store.getState() as any).jobs, 'A') || []).map((j: any) => j.id)).toContain('alive')
  })

  it('a device read whole on its own after its list was asked for is kept as read when the list lands', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    const sentList = later('list')
    api.list = (...args: any[]) => {
      const at = requestStarted()
      return (sentList as any)(...args).then((answer: any) => startedAt(answer, at))
    }
    const list = dispatch.devices.fetchList({ accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    api.full = vi.fn(async () =>
      startedAt({ data: { data: { login: { device: [{ id: 'A-held', answer: 'detail' }] } } } }, requestStarted())
    )
    await dispatch.devices.fetchSingleFull({ id: 'A-held', accountId: 'A' })
    pending.find(request => request.key === 'list')!.resolve(items('A-held'))
    await list
    expect(devicesOf((store.getState() as any).devices.A).find((d: any) => d.id === 'A-held').answer).toBe('detail')
  })

  it('a product a complete list since no longer lists is not put back by an older read of it', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    const sent = later('product')
    api.product = (...args: any[]) => {
      const at = requestStarted()
      return (sent as any)(...args).then((answer: any) => startedAt(answer, at))
    }
    const read = dispatch.products.fetchSingle({ id: 'removed', accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    dispatch.products.set({ ...heldRows([{ id: 'removed' }]), accountId: 'A' })
    api.products = vi.fn(async () =>
      startedAt(login({ deviceProducts: { items: [{ id: 'kept' }], total: 1 } }), requestStarted())
    )
    await dispatch.products.fetch('A')
    pending
      .find(request => request.key === 'product')!
      .resolve(login({ deviceProducts: { items: [{ id: 'removed' }] } }))
    await read
    expect(listOf((store.getState() as any).products.A).map((p: any) => p.id)).toEqual(['kept'])
  })

  it('a device not found, found when asked again once access is read again, is stored as found', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.basic = vi.fn(async () => access())
    api.full = vi
      .fn()
      .mockResolvedValueOnce({ data: { data: { login: { device: [] } } } })
      .mockResolvedValueOnce({ data: { data: { login: { device: [{ id: 'late' }] } } } })
    await dispatch.devices.fetchSingleFull({ id: 'late', accountId: 'A' })
    expect(devicesOf((store.getState() as any).devices.A).map((d: any) => d.id)).toContain('late')
    expect((store.getState() as any).ui?.noticeMessage).toBeUndefined()
  })

  it('an older full read of a device answering after a newer one writes nothing', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    const sent = later('full')
    api.full = (...args: any[]) => {
      const at = requestStarted()
      return (sent as any)(...args).then((answer: any) => startedAt(answer, at))
    }
    const older = dispatch.devices.fetchSingleFull({ id: 'A-held', accountId: 'A', silent: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    const newer = dispatch.devices.fetchSingleFull({ id: 'A-held', accountId: 'A', silent: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    const [first, second] = pending.filter(request => request.key === 'full')
    second.resolve({ data: { data: { login: { device: [{ id: 'A-held', answer: 'newer' }] } } } })
    await newer
    first.resolve({ data: { data: { login: { device: [{ id: 'A-held', answer: 'older' }] } } } })
    await older
    expect(devicesOf((store.getState() as any).devices.A).find((d: any) => d.id === 'A-held').answer).toBe('newer')
  })

  it('a product list asked for before a credential read keeps the credentials that read found', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    const sentList = later('products')
    api.products = (...args: any[]) => {
      const at = requestStarted()
      return (sentList as any)(...args).then((answer: any) => startedAt(answer, at))
    }
    dispatch.products.set({ ...heldRows([{ id: 'C', registrationCode: 'old' }]), accountId: 'A' })
    const list = dispatch.products.fetch('A')
    await new Promise(resolve => setTimeout(resolve, 0))
    api.product = vi.fn(async () =>
      startedAt(login({ deviceProducts: { items: [{ id: 'C', registrationCode: 'new' }] } }), requestStarted())
    )
    await dispatch.products.refreshCredentials({ productId: 'C', accountId: 'A' })
    pending
      .find(request => request.key === 'products')!
      .resolve(login({ deviceProducts: { items: [{ id: 'C', registrationCode: 'old' }], total: 1 } }))
    await list
    expect(listOf((store.getState() as any).products.A)[0].registrationCode).toBe('new')
  })

  it('partner stats, whose rows are not stored, keep their state to the run', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    loaded(dispatch, 'partnerStats', 'B')
    const lists = (store.getState() as any).lists
    expect(lists.run.partnerStats.B.loaded).toBe(true)
    expect(lists.entries.partnerStats).toBeUndefined()
  })

  it('Load More moves on only once its page answers: one voided by a let-in, or failed, leaves the offset', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    loaded(dispatch, 'devices', 'B', 50)
    api.list = later('list')
    const voided = dispatch.devices.fetchList({ accountId: 'B', more: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(listState(store.getState() as any, 'devices', 'B').loadingMore).toBe(true)
    await letInB(dispatch)
    pending.find(request => request.key === 'list')!.resolve(items('late'))
    await voided
    expect(listState(store.getState() as any, 'devices', 'B')).toMatchObject({ from: 50, loading: false })
    expect(devicesOf((store.getState() as any).devices.B).map((d: any) => d.id)).toEqual(['B-held'])

    // Let go of, it is never paged further: Load More reads every page it had again instead, its offset kept.
    const asked: number[][] = []
    api.list = vi.fn(async (options: any) => (asked.push([options.from, options.size]), items('again')))
    await dispatch.devices.fetchList({ accountId: 'B', more: true })
    expect(asked).toEqual([[0, 100]])
    expect(listState(store.getState() as any, 'devices', 'B')).toMatchObject({ from: 50, stale: false })

    // A next page that fails leaves the offset; one that answers moves it.
    api.list = vi.fn(async () => 'ERROR')
    await dispatch.devices.fetchList({ accountId: 'B', more: true })
    expect(listState(store.getState() as any, 'devices', 'B').from).toBe(50)
    api.list = vi.fn(async (options: any) => (options.from === 100 ? items('next') : 'ERROR'))
    await dispatch.devices.fetchList({ accountId: 'B', more: true })
    expect(listState(store.getState() as any, 'devices', 'B').from).toBe(100)
  })

  it('a next page refreshes nothing before it: a list to be read again stays so', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    loaded(dispatch, 'devices', 'B', 0)
    dispatch.lists.expire({ list: 'devices', keys: ['B'] })
    const gen = listGeneration({ list: 'devices', key: 'B' })
    dispatch.lists.started({ list: 'devices', key: 'B', gen, more: true })
    dispatch.lists.ended({ list: 'devices', key: 'B', gen, more: true, ok: true, from: 50 })
    expect(listState(store.getState() as any, 'devices', 'B')).toMatchObject({ from: 50, stale: true })
  })

  it('a filter whose first read failed is never paged with the old offset: every page it had is read anew', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    loaded(dispatch, 'devices', 'B', 500)
    api.list = vi.fn(async () => 'ERROR')
    await dispatch.devices.fetchList({ accountId: 'B' })
    expect(listState(store.getState() as any, 'devices', 'B')).toMatchObject({ from: 500, stale: true })
    const asked: number[] = []
    api.list = vi.fn(async (options: any) => (asked.push(options.from), items('match')))
    await dispatch.devices.fetchList({ accountId: 'B', more: true })
    expect(asked).toEqual([0])
    expect(listState(store.getState() as any, 'devices', 'B')).toMatchObject({ from: 500, stale: false })
  })

  it('a job asked for again while it is read is read once more after, not once each time', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.jobs = later('jobs')
    const first = dispatch.jobs.fetchSingle({ accountId: 'A', jobId: 'J' })
    await new Promise(resolve => setTimeout(resolve, 0))
    for (let i = 0; i < 5; i++) void dispatch.jobs.fetchSingle({ accountId: 'A', jobId: 'J' })
    expect(pending.filter(request => request.key === 'jobs')).toHaveLength(1)
    pending.find(request => request.key === 'jobs')!.resolve(login({ jobs: { items: [], total: 0 } }))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(pending.filter(request => request.key === 'jobs')).toHaveLength(2)
    pending.filter(request => request.key === 'jobs')[1].resolve(login({ jobs: { items: [], total: 0 } }))
    await first
    expect(pending.filter(request => request.key === 'jobs')).toHaveLength(2)
  })

  it('a read voided as it is let in never undoes one made since', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    api.list = later('list')
    const before = dispatch.devices.fetchList({ accountId: 'B' })
    await new Promise(resolve => setTimeout(resolve, 0))
    await letInB(dispatch)
    const since = dispatch.devices.fetchList({ accountId: 'B' })
    await new Promise(resolve => setTimeout(resolve, 0))
    const [first, second] = pending.filter(request => request.key === 'list')
    second.resolve(items('new'))
    await since
    first.resolve(items('old'))
    await before
    const state = store.getState() as any
    expect(listState(state, 'devices', 'B')).toMatchObject({ loaded: true, stale: false, loading: false })
    expect(listedOf(state.devices.B).map((d: any) => d.id)).toEqual(['new'])
  })

  it('a detail read under another account, voided by the let-in, needs reading again', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    loaded(dispatch, 'detail', 'A/device')
    api.full = later('full')
    const out = dispatch.devices.fetchSingleFull({ id: 'other', accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(listState(store.getState() as any, 'detail', 'A/other').loading).toBe(true)
    await letInB(dispatch)
    pending
      .find(request => request.key === 'full')!
      .resolve({ data: { data: { login: { device: [{ id: 'other' }] } } } })
    await out
    const state = store.getState() as any
    expect(listState(state, 'detail', 'A/other').loading).toBe(false)
    expect(listState(state, 'detail', 'A/device').stale).toBe(true)
  })

  it('forgotten and reached again, its lists start afresh', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    loaded(dispatch, 'devices', 'B', 100)
    dispatch.lists.started({
      list: 'devices',
      key: 'B',
      gen: listGeneration({ list: 'devices', key: 'B' }),
      more: false,
    })
    await dispatch.accounts.forget(['B'])
    expect(listState(store.getState() as any, 'devices', 'B')).toMatchObject({
      loaded: false,
      stale: false,
      from: 0,
      loading: false,
      loadingMore: false,
    })
  })

  it('is read again where it is shown: what was read of it while locked is not kept', async () => {
    ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
    const store = makeStore()
    const dispatch = store.dispatch as any
    dispatch.accounts.set({ locks: { A: NEED } })
    api.sessions = vi.fn(async () => 'ERROR')
    // Read while locked: what a refusal left (here, nothing listed).
    const read = vi.fn(async () => ((store.getState() as any).accounts.locks?.A ? 'nothing (locked)' : 'all of it'))
    const useStore = accountStore(read)
    const Show = () => createElement('div', null, useStore().value ?? 'reading')
    const container = document.createElement('div')
    await act(async () => createRoot(container).render(createElement(Provider, { store } as any, createElement(Show))))
    expect(container.textContent).toBe('nothing (locked)')

    api.basic = vi.fn(async () => access())
    await act(async () => dispatch.accounts.fetchAccess())
    expect(container.textContent).toBe('all of it')
    expect(read).toHaveBeenCalledTimes(2)
  })
})

describe('a read refused for an account (locked)', () => {
  it('is no answer of its sessions: what was read of them stays, the others are read', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    const held = (id: string, accountId: string) => ({ id, target: { id: 's', accountId, deviceId: 'd' } })
    dispatch.sessions.set({ all: [held('sA', 'A'), held('sB', 'B')] })
    // getAccountIds: the person's own first, then A and B. A is refused: its alias is null, with its error.
    api.sessions = vi.fn(async () => ({
      data: {
        data: { login: { _0: { sessions: [] }, _1: null, _2: { sessions: [session('sB-new')] } } },
        errors: [{ message: 'refused', path: ['login', '_1'], extensions: { code: 'SSO_REQUIRED' } }],
      },
    }))
    await dispatch.sessions.fetch()
    const ids = (store.getState() as any).sessions.all.map((x: any) => x.id).sort()
    expect(ids).toEqual(['sA', 'sB-new'])
  })

  it('one answered with nothing and no error (no longer visible) has no sessions', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    const held = (id: string, accountId: string) => ({ id, target: { id: 's', accountId, deviceId: 'd' } })
    dispatch.sessions.set({ all: [held('sA', 'A'), held('sB', 'B')] })
    api.sessions = vi.fn(async () => ({
      data: { data: { login: { _0: { sessions: [] }, _1: null, _2: { sessions: [session('sB-new')] } } } },
    }))
    await dispatch.sessions.fetch()
    const ids = (store.getState() as any).sessions.all.map((x: any) => x.id).sort()
    expect(ids).toEqual(['sB-new'])
  })

  it('a nested field failing is not its sessions failing: what it lists is read', async () => {
    const store = makeStore()
    const dispatch = store.dispatch as any
    const held = (id: string, accountId: string) => ({ id, target: { id: 's', accountId, deviceId: 'd' } })
    dispatch.sessions.set({ all: [held('sA', 'A')] })
    api.sessions = vi.fn(async () => ({
      data: {
        data: { login: { _0: { sessions: [] }, _1: { sessions: [session('sA-new')] }, _2: { sessions: [] } } },
        errors: [{ message: 'odd', path: ['login', '_1', 'sessions', 0, 'endpoint', 'proxy'] }],
      },
    }))
    await dispatch.sessions.fetch()
    expect((store.getState() as any).sessions.all.map((x: any) => x.id)).toEqual(['sA-new'])
  })
})

/* THE PER-ITEM CACHE (models/itemCache): each finding of the hand-ordered reads (Codex rounds 26 to 53) as the order its
   reads answer in — every item is as the newest read of it says, whatever answers last. Stamps are when each request
   was sent: `at(1)` sent before `at(2)`. */
describe('per-item cache: overlapping reads in any order', () => {
  const base = requestStarted()
  const at = (n: number) => base + n
  const store = () => {
    const made = makeStore()
    return { dispatch: made.dispatch as any, state: () => made.getState() as any }
  }

  it('a run’s own read newer than a page answering after keeps its details (r32, r38, r40)', () => {
    const { dispatch, state } = store()
    dispatch.jobs.cache({ accountId: 'A', jobs: [{ id: 'run', status: 'FINISHED' }], at: at(2), list: 'add' })
    dispatch.jobs.cache({ accountId: 'A', jobs: [{ id: 'run', status: 'RUNNING' }], at: at(1), list: 'replace' })
    expect(cached<any>(state().jobs.items.A, 'run').status).toBe('FINISHED')
    expect(rowsOf(state().jobs, 'A').map((j: any) => j.id)).toEqual(['run'])
  })

  it('a run deleted stays gone: an older page, or an older read of it, never puts it back (r43, r47)', () => {
    const { dispatch, state } = store()
    dispatch.jobs.cache({ accountId: 'A', jobs: [], at: at(2), list: 'add', drop: ['gone'] })
    dispatch.jobs.cache({ accountId: 'A', jobs: [{ id: 'gone' }], at: at(1), list: 'replace' })
    dispatch.jobs.cache({ accountId: 'A', jobs: [{ id: 'gone' }], at: at(1), list: 'add' })
    expect(cached(state().jobs.items.A, 'gone')).toBeUndefined()
    expect(rowsOf(state().jobs, 'A')).toEqual([])
  })

  it('an older read finding a run gone never evicts it from a newer page (r44)', () => {
    const { dispatch, state } = store()
    dispatch.jobs.cache({ accountId: 'A', jobs: [{ id: 'run' }], at: at(2), list: 'replace' })
    dispatch.jobs.cache({ accountId: 'A', jobs: [], at: at(1), list: 'add', drop: ['run'] })
    expect(rowsOf(state().jobs, 'A').map((j: any) => j.id)).toEqual(['run'])
  })

  it('a complete page drops the runs it leaves out, a file’s page those of that file alone (r41, r53)', async () => {
    const { dispatch, state } = store()
    dispatch.jobs.cache({
      accountId: 'A',
      jobs: [
        { id: 'mine', file: { id: 'F' } },
        { id: 'other', file: { id: 'G' } },
      ],
      at: at(1),
      list: 'replace',
    })
    api.jobs = vi.fn(async () => login({ jobs: { items: [], total: 0 } }))
    await dispatch.jobs.fetch({ accountId: 'A', fileID: 'F' })
    expect(cached(state().jobs.items.A, 'mine')).toBeUndefined()
    expect(cached(state().jobs.items.A, 'other')).toBeDefined()
  })

  it('a product’s own read newer than a list answering after is kept whole, listed or not (r40, r42, r46)', () => {
    const { dispatch, state } = store()
    const full = { id: 'P', name: 'p', joinKeys: ['k'], registrationCodes: [{ code: 'NEW' }] }
    dispatch.products.cache({ accountId: 'A', products: [full], at: at(2), list: 'add' })
    dispatch.products.cache({ accountId: 'A', products: [{ id: 'P', name: 'old' }], at: at(1), list: 'replace' })
    expect(cached(state().products.A.items, 'P')).toEqual(full)
    // Listed still: written since the list was sent.
    expect(listOf(state().products.A).map((p: any) => p.id)).toEqual(['P'])
  })

  it('a product found gone — by its id, or left out of a complete list — goes, and an older read never brings it back (r41)', () => {
    const { dispatch, state } = store()
    dispatch.products.cache({ accountId: 'A', products: [{ id: 'P' }], at: at(1), list: 'add' })
    dispatch.products.cache({ accountId: 'A', products: [], at: at(3), drop: ['P'] })
    dispatch.products.cache({ accountId: 'A', products: [{ id: 'P' }], at: at(2), list: 'add' })
    expect(cached(state().products.A.items, 'P')).toBeUndefined()
    expect(listOf(state().products.A)).toEqual([])
  })

  it('one a complete list left out, never held here, is not put in by an older read answering after (r47, r48)', () => {
    const { dispatch, state } = store()
    dispatch.products.cache({ accountId: 'A', products: [{ id: 'first' }], at: at(2), list: 'replace', complete: true })
    dispatch.products.cache({ accountId: 'A', products: [{ id: 'deleted' }], at: at(1), list: 'add' })
    expect(cached(state().products.A.items, 'deleted')).toBeUndefined()
    // One sent after the list is news: it was made since.
    dispatch.products.cache({ accountId: 'A', products: [{ id: 'made' }], at: at(3), list: 'add' })
    expect(listOf(state().products.A).map((p: any) => p.id)).toEqual(['first', 'made'])
  })

  it('credentials read late, or a summary listing the product, never undo newer credentials (r46, r49, r50, r51, r52)', () => {
    const { dispatch, state } = store()
    dispatch.products.cache({ accountId: 'A', products: [{ id: 'P', registrationCodes: [] }], at: at(1), list: 'add' })
    const fresh = { registrationCode: 'NEW', registrationCodes: [{ code: 'NEW' }] } as any
    dispatch.products.mergeCredentials({ accountId: 'A', productId: 'P', credentials: fresh, at: at(4) })
    // A credential read sent before (a code revoked since), and a list summary sent before, answering after.
    const revoked = { registrationCode: 'OLD', registrationCodes: [{ code: 'OLD' }] } as any
    dispatch.products.mergeCredentials({ accountId: 'A', productId: 'P', credentials: revoked, at: at(2) })
    dispatch.products.cache({
      accountId: 'A',
      products: [{ id: 'P', registrationCode: 'OLD' }],
      at: at(3),
      list: 'replace',
    })
    expect(cached<any>(state().products.A.items, 'P').registrationCode).toBe('NEW')
  })

  it('a file’s own read newer than the files list answering after keeps its details (r51)', () => {
    const { dispatch, state } = store()
    dispatch.files.cache({ accountId: 'A', files: [{ id: 'F', name: 'new' }], at: at(2), list: 'add', drop: [] })
    dispatch.files.cache({ accountId: 'A', files: [{ id: 'F', name: 'old' }], at: at(1), list: 'replace', drop: [] })
    expect(cached<any>(state().files.items.A, 'F').name).toBe('new')
  })

  it('a network read whole stays loaded through its list answering after; each account’s apart (r32, r37)', () => {
    const { dispatch, state } = store()
    const net = (accountId: string, loaded: boolean) => ({ id: 'N', accountId, loaded, serviceIds: [] })
    dispatch.networks.cache({ accountId: 'A', networks: [net('A', false)], at: at(1), list: 'replace' })
    dispatch.networks.cache({ accountId: 'B', networks: [net('B', false)], at: at(1), list: 'replace' })
    dispatch.networks.cache({ accountId: 'A', networks: [net('A', true)], at: at(3) })
    dispatch.networks.cache({ accountId: 'A', networks: [net('A', false)], at: at(2), list: 'replace' })
    expect(cached<any>(state().networks.items.A, 'N').loaded).toBe(true)
    expect(cached<any>(state().networks.items.B, 'N').loaded).toBe(false)
  })

  it('the devices of saved connections their read leaves out go — only where it is the newer (r42, r53)', () => {
    const { dispatch, state } = store()
    const device = (id: string) => ({ id, accountId: 'connections', services: [], hidden: true })
    dispatch.devices.cache({
      accountId: 'connections',
      devices: [device('kept'), device('gone')],
      at: at(1),
      list: 'replace',
    })
    dispatch.devices.cache({ accountId: 'connections', devices: [device('kept')], at: at(3), list: 'replace' })
    // An older read listing it, answering last, never puts it back.
    dispatch.devices.cache({ accountId: 'connections', devices: [device('gone')], at: at(2), list: 'replace' })
    const ids = devicesOf(state().devices.connections).map((d: any) => d.id)
    expect(ids).toEqual(['kept'])
  })

  it('a device listed is shown, though a read of it alone held it hidden (r46)', () => {
    const { dispatch, state } = store()
    dispatch.devices.cache({
      accountId: 'A',
      devices: [{ id: 'D', accountId: 'A', services: [], hidden: true }],
      at: at(1),
    })
    dispatch.devices.cache({
      accountId: 'A',
      devices: [{ id: 'D', accountId: 'A', services: [] }],
      at: at(2),
      list: 'replace',
    })
    expect(devicesOf(state().devices.A).find((d: any) => d.id === 'D').hidden).toBeFalsy()
  })

  it('a device read answering after a newer one writes nothing — not its saved connections either (r52)', async () => {
    const { dispatch, state } = store()
    api.full = later('full')
    const updated = vi.fn()
    dispatch.connections.updateConnectionState = updated
    const older = dispatch.devices.fetchSingleFull({ id: 'A-held', accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    const newer = dispatch.devices.fetchSingleFull({ id: 'A-held', accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    const [first, second] = pending.filter(request => request.key === 'full')
    second.resolve({ data: { data: { login: { device: [{ id: 'A-held', answer: 'newer' }] } } } })
    await newer
    updated.mockClear()
    first.resolve({ data: { data: { login: { device: [{ id: 'A-held', answer: 'older' }] } } } })
    await older
    expect(updated).not.toHaveBeenCalled()
    expect(devicesOf(state().devices.A).find((d: any) => d.id === 'A-held').answer).toBe('newer')
  })

  it('a device miss older than a read finding it removes nothing (r53)', () => {
    const { dispatch, state } = store()
    dispatch.devices.cache({
      accountId: 'A',
      devices: [{ id: 'D', accountId: 'A', services: [] }],
      at: at(2),
      list: 'append',
    })
    dispatch.devices.uncache({ accountId: 'A', ids: ['D'], at: at(1) })
    expect(listedOf(state().devices.A).map((d: any) => d.id)).toContain('D')
  })

  it('a device registered by two reads, in either order, is listed and counted once (r29, r30)', async () => {
    for (const order of [
      [0, 1],
      [1, 0],
    ]) {
      pending.length = 0
      const { dispatch, state } = store()
      api.full = later('full')
      const total = state().devices.A.total || 0
      void dispatch.devices.fetchSingleFull({ id: 'new', accountId: 'A', newDevice: true })
      void dispatch.devices.fetchSingleFull({ id: 'new', accountId: 'A', newDevice: true })
      await new Promise(resolve => setTimeout(resolve, 0))
      const reads = pending.filter(request => request.key === 'full')
      for (const i of order) {
        reads[i].resolve({ data: { data: { login: { device: [{ id: 'new' }] } } } })
        await new Promise(resolve => setTimeout(resolve, 0))
      }
      expect(listedOf(state().devices.A).filter((d: any) => d.id === 'new')).toHaveLength(1)
      expect(state().devices.A.total).toBe(total + 1)
    }
  })

  it('a device read whole is as it says: a service removed goes; a list page merges into what is held (c1)', () => {
    const { dispatch, state } = store()
    const dev = (services: string[]) => ({ id: 'D', accountId: 'A', services: services.map(id => ({ id })) })
    dispatch.devices.cache({ accountId: 'A', devices: [dev(['s1', 's2'])], at: at(1), list: 'replace', merge: true })
    dispatch.devices.cache({ accountId: 'A', devices: [dev(['s1'])], at: at(2) })
    expect(cached<any>(state().devices.A.items, 'D').services.map((x: any) => x.id)).toEqual(['s1'])
  })

  it('an older miss of a device a newer read found keeps it: no cleanup everywhere (c1)', async () => {
    const { dispatch } = store()
    dispatch.devices.cache({ accountId: 'A', devices: [{ id: 'D', accountId: 'A', services: [] }], at: at(2) })
    expect(await dispatch.accounts.removeDeviceFrom({ id: 'D', accountIds: ['A'], at: at(1) })).toBe(true)
  })

  it('a file’s size leaves its stamp alone: its details read since still land (c1)', () => {
    const { dispatch, state } = store()
    dispatch.files.cache({ accountId: 'A', files: [{ id: 'F', name: 'old' }], at: at(1), list: 'replace', drop: [] })
    dispatch.files.setSizes({ accountId: 'A', sizes: { F: 5 } })
    dispatch.files.cache({ accountId: 'A', files: [{ id: 'F', name: 'new' }], at: at(2), list: 'add', drop: [] })
    expect(cached<any>(state().files.items.A, 'F').name).toBe('new')
  })

  it('credentials are as their newest read says, whatever else of the product was written since (c1)', () => {
    const { dispatch, state } = store()
    dispatch.products.cache({ accountId: 'A', products: [{ id: 'P', name: 'p' }], at: at(1), list: 'add' })
    // A summary sent after the credential refresh, carrying none of them, answers first.
    dispatch.products.cache({ accountId: 'A', products: [{ id: 'P', name: 'renamed' }], at: at(3), list: 'replace' })
    const fresh = { registrationCode: 'NEW' } as any
    dispatch.products.mergeCredentials({ accountId: 'A', productId: 'P', credentials: fresh, at: at(2) })
    expect(cached<any>(state().products.A.items, 'P')).toMatchObject({ name: 'renamed', registrationCode: 'NEW' })
    // An older summary, answering last, leaves them as read.
    dispatch.products.cache({ accountId: 'A', products: [{ id: 'P', registrationCode: 'OLD' }], at: at(4) })
    expect(cached<any>(state().products.A.items, 'P').registrationCode).toBe('OLD')
  })

  it('a device changed since a filtered list was sent is no member of it; one registered since is (c1)', () => {
    const { dispatch, state } = store()
    const dev = (id: string) => ({ id, accountId: 'A', services: [] })
    dispatch.devices.cache({ accountId: 'A', devices: [dev('changed')], at: at(1), list: 'replace' })
    dispatch.devices.cache({ accountId: 'A', devices: [dev('changed')], at: at(3) })
    dispatch.devices.cache({ accountId: 'A', devices: [dev('new')], at: at(3), list: 'prepend' })
    dispatch.devices.cache({ accountId: 'A', devices: [dev('match')], at: at(2), list: 'replace' })
    expect(listedOf(state().devices.A).map((d: any) => d.id)).toEqual(['new', 'match'])
  })

  it('requests after a stamp a run before stored are newer than it (c1)', () => {
    requestsAfter(base + 1e9)
    expect(requestStarted()).toBeGreaterThan(base + 1e9)
  })

  it('Refresh reads a job at once though a read of it is stalled; the newer answer stands (c2)', async () => {
    pending.length = 0
    const { dispatch, state } = store()
    api.jobs = later('jobs')
    void dispatch.jobs.fetchSingle({ accountId: 'A', jobId: 'R' })
    await new Promise(resolve => setTimeout(resolve, 0))
    const refresh = dispatch.jobs.fetchSingle({ accountId: 'A', jobId: 'R', fresh: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    const [stalled, fresh] = pending.filter(request => request.key === 'jobs')
    fresh.resolve(login({ jobs: { items: [{ id: 'R', status: 'FINISHED', jobDevices: [] }], total: 1 } }))
    await refresh
    expect(cached<any>(state().jobs.items.A, 'R').status).toBe('FINISHED')
    expect(listState(state(), 'jobs', 'A/jobs:R').loading).toBe(false)
    // The stalled read answering at last changes nothing.
    stalled.resolve(login({ jobs: { items: [{ id: 'R', status: 'RUNNING', jobDevices: [] }], total: 1 } }))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(cached<any>(state().jobs.items.A, 'R').status).toBe('FINISHED')
  })

  it('Refresh reads a product at once though a read of it is stalled; pages mounting after share it (c2)', async () => {
    pending.length = 0
    const { dispatch, state } = store()
    api.product = later('product')
    void dispatch.products.fetchSingle({ id: 'P', accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    const refresh = dispatch.products.fetchSingle({ id: 'P', accountId: 'A', fresh: true })
    const mounted = dispatch.products.fetchSingle({ id: 'P', accountId: 'A' })
    await new Promise(resolve => setTimeout(resolve, 0))
    const reads = pending.filter(request => request.key === 'product')
    expect(reads).toHaveLength(2)
    reads[1].resolve(login({ deviceProducts: { items: [{ id: 'P', name: 'fresh' }] } }))
    expect(await refresh).toMatchObject({ name: 'fresh' })
    expect(await mounted).toMatchObject({ name: 'fresh' })
    expect(cached<any>(state().products.A.items, 'P').name).toBe('fresh')
  })

  it('a presence event leaves a full read sent before it to land, its presence kept over it (r2)', () => {
    const { dispatch, state } = store()
    const dev = (over: object) => ({ id: 'D', accountId: 'A', services: [{ id: 'S', state: 'inactive' }], ...over })
    dispatch.devices.cache({ accountId: 'A', devices: [dev({ state: 'inactive' })], at: at(1), list: 'replace' })
    dispatch.devices.patchItem({
      accountId: 'A',
      id: 'D',
      paths: { state: 'active', 'services.S.state': 'active' },
      at: at(3),
    })
    dispatch.devices.cache({ accountId: 'A', devices: [dev({ state: 'inactive', loaded: true })], at: at(2) })
    const held = cached<any>(state().devices.A.items, 'D')
    expect(held).toMatchObject({ loaded: true, state: 'active' })
    expect(held.services[0].state).toBe('active')
    // A read sent after the event is news over it.
    dispatch.devices.cache({ accountId: 'A', devices: [dev({ state: 'inactive' })], at: at(4) })
    expect(cached<any>(state().devices.A.items, 'D').state).toBe('inactive')
  })

  it('a device registered keeps its list membership through a change of its fields (r2)', () => {
    const { dispatch, state } = store()
    const dev = { id: 'new', accountId: 'A', services: [] }
    dispatch.devices.cache({ accountId: 'A', devices: [dev], at: at(2), list: 'prepend' })
    dispatch.devices.cache({ accountId: 'A', devices: [{ ...dev, name: 'n' }], at: at(3) })
    dispatch.devices.cache({ accountId: 'A', devices: [], at: at(1), list: 'replace' })
    expect(listedOf(state().devices.A).map((d: any) => d.id)).toEqual(['new'])
  })

  it('a run a complete page of its file left out is not put back by an older lookup (r2)', () => {
    const { dispatch, state } = store()
    dispatch.jobs.cache({ accountId: 'A', jobs: [], at: at(2), list: 'add', complete: { file: 'F' } })
    dispatch.jobs.cache({ accountId: 'A', jobs: [{ id: 'deleted', file: { id: 'F' } }], at: at(1), list: 'add' })
    dispatch.jobs.cache({ accountId: 'A', jobs: [{ id: 'other', file: { id: 'G' } }], at: at(1), list: 'add' })
    expect(cached(state().jobs.items.A, 'deleted')).toBeUndefined()
    expect(cached(state().jobs.items.A, 'other')).toBeDefined()
  })

  it('a confirmed miss older than a read finding the device says nothing (r2)', async () => {
    pending.length = 0
    const { dispatch, state } = store()
    api.basic = vi.fn(async () => ({ data: { data: { login: { access: [] } } } }))
    const redirected = vi.fn()
    const set = dispatch.ui.set
    dispatch.ui.set = (params: any) => (params?.redirect && redirected(params.redirect), set(params))
    let n = 0
    api.full = vi.fn(() =>
      sentInOrder(async () => {
        n++
        if (n === 2) {
          // While the confirming read is out, a newer one finds the device.
          dispatch.devices.cache({
            accountId: 'A',
            devices: [{ id: 'A-held', accountId: 'A', services: [] }],
            at: requestStarted(),
          })
        }
        return { data: { data: { login: { device: [] } } } }
      })
    )
    await dispatch.devices.fetchSingleFull({ id: 'A-held', accountId: 'A', redirect: '/devices' })
    expect(redirected).not.toHaveBeenCalled()
    expect(cached(state().devices.A.items, 'A-held')).toBeDefined()
  })

  it('a list leaving a device out unloads it without a newer stamp: a full read sent before still lands (r3)', () => {
    const { dispatch, state } = store()
    const dev = (over: object) => ({ id: 'D', accountId: 'A', services: [], ...over })
    dispatch.devices.cache({ accountId: 'A', devices: [dev({ loaded: true })], at: at(1), list: 'replace' })
    dispatch.devices.cache({ accountId: 'A', devices: [], at: at(3), list: 'replace' })
    expect(cached<any>(state().devices.A.items, 'D').loaded).toBe(false)
    dispatch.devices.cache({ accountId: 'A', devices: [dev({ loaded: true, name: 'full' })], at: at(2) })
    expect(cached<any>(state().devices.A.items, 'D')).toMatchObject({ loaded: true, name: 'full' })
  })

  it('saved connections follow only what the cache took: an older answer never reaches them (connections)', async () => {
    const { dispatch } = store()
    const followed = vi.fn()
    dispatch.connections.updateFromServices = followed
    const dev = (state: string) => ({ id: 'D', accountId: 'connections', services: [{ id: 'S', state }], hidden: true })
    await dispatch.accounts.truncateMergeDevices({ devices: [dev('active')], accountId: 'connections', at: at(2) })
    await dispatch.accounts.truncateMergeDevices({ devices: [dev('inactive')], accountId: 'connections', at: at(1) })
    expect(followed).toHaveBeenCalledTimes(1)
    expect(followed.mock.calls[0][0].devices[0].services[0].state).toBe('active')
  })

  it('a product’s whole read answering after a newer summary still lands what only it carries (r4)', () => {
    const { dispatch, state } = store()
    dispatch.products.cache({
      accountId: 'A',
      products: [{ id: 'P', name: 'p', joinKeys: [] }],
      at: at(1),
      list: 'add',
    })
    dispatch.products.cache({ accountId: 'A', products: [{ id: 'P', name: 'renamed' }], at: at(3), list: 'replace' })
    dispatch.products.cache({
      accountId: 'A',
      products: [{ id: 'P', name: 'p', joinKeys: ['k'] }],
      at: at(2),
      list: 'add',
    })
    expect(cached<any>(state().products.A.items, 'P')).toMatchObject({ name: 'renamed', joinKeys: ['k'] })
  })

  it('a network’s detail read stamps only what it carries: its list answering after still renames it (r5)', () => {
    const { dispatch, state } = store()
    const net = (name: string) => ({ id: 'N', accountId: 'A', name, loaded: false, serviceIds: ['old'] })
    dispatch.networks.cache({ accountId: 'A', networks: [net('old')], at: at(1), list: 'replace' })
    dispatch.networks.cache({ accountId: 'A', networks: [{ id: 'N', serviceIds: ['s'], loaded: true }], at: at(3) })
    dispatch.networks.cache({ accountId: 'A', networks: [net('new')], at: at(2), list: 'replace' })
    expect(cached<any>(state().networks.items.A, 'N')).toMatchObject({ name: 'new', loaded: true, serviceIds: ['s'] })
  })

  it('saved connections follow the cached presence of the services a read carried, and only those (r4, r5)', async () => {
    const { dispatch } = store()
    const followed = vi.fn()
    dispatch.connections.updateFromServices = followed
    const dev = (states: Record<string, string>) => ({
      id: 'D',
      accountId: 'A',
      services: Object.entries(states).map(([id, state]) => ({ id, state })),
    })
    dispatch.devices.cache({ accountId: 'A', devices: [dev({ S: 'inactive', T: 'active' })], at: at(1) })
    dispatch.devices.patchItem({ accountId: 'A', id: 'D', paths: { 'services.S.state': 'active' }, at: at(3) })
    await dispatch.devices.write({
      accountId: 'A',
      devices: [dev({ S: 'inactive' })],
      at: at(2),
      merge: true,
      read: true,
    })
    const [{ devices }] = followed.mock.calls[0]
    expect(devices[0].services).toEqual([{ id: 'S', state: 'active' }])
  })

  it('a device a list left out is out of every list of devices until read again (r5, r7)', () => {
    const { dispatch, state } = store()
    const dev = { id: 'D', accountId: 'A', services: [] }
    dispatch.devices.cache({ accountId: 'A', devices: [dev], at: at(1), list: 'replace' })
    dispatch.devices.cache({ accountId: 'A', devices: [], at: at(2), list: 'replace' })
    expect(devicesOf(state().devices.A).map((d: any) => d.id)).not.toContain('D')
    dispatch.devices.cache({ accountId: 'A', devices: [dev], at: at(3), merge: true })
    expect(devicesOf(state().devices.A).map((d: any) => d.id)).toContain('D')
  })

  it('a list older than a device’s own read leaves it verified (r8)', () => {
    const { dispatch, state } = store()
    const dev = { id: 'D', accountId: 'A', services: [], loaded: true }
    dispatch.devices.cache({ accountId: 'A', devices: [dev], at: at(3) })
    dispatch.devices.cache({ accountId: 'A', devices: [], at: at(2), list: 'replace' })
    expect(cached<any>(state().devices.A.items, 'D')).toMatchObject({ loaded: true })
    expect(cached<any>(state().devices.A.items, 'D').unverified).toBeFalsy()
  })

  it('the newest stamp stored counts patches and fields written on their own (r8)', () => {
    expect(newestStamp({ D: { at: 1, patched: { state: { value: 'active', at: 9 } } } } as any)).toBe(9)
    expect(newestStamp({ P: { at: 1, fieldsAt: { name: 7 } } } as any)).toBe(7)
  })

  it('a device read again after a list left it out shows only the services that read found (r9)', () => {
    const { dispatch, state } = store()
    const dev = (services: string[]) => ({ id: 'D', accountId: 'A', services: services.map(id => ({ id })) })
    dispatch.devices.cache({ accountId: 'A', devices: [dev(['s1', 's2'])], at: at(1), list: 'replace', merge: true })
    dispatch.devices.cache({ accountId: 'A', devices: [], at: at(2), list: 'replace', merge: true })
    dispatch.devices.cache({ accountId: 'A', devices: [dev(['s1'])], at: at(3), list: 'replace', merge: true })
    expect(cached<any>(state().devices.A.items, 'D').services.map((x: any) => x.id)).toEqual(['s1'])
  })

  it('files answered for no account are no read: nothing written, nothing gone (r9)', async () => {
    const { dispatch, state } = store()
    dispatch.files.cache({ accountId: 'A', files: [{ id: 'F' }], at: at(1), list: 'replace', drop: [] })
    api.files = vi.fn(async () => ({ data: { data: { login: { account: null } } } }))
    await dispatch.files.fetchSingle({ accountId: 'A', fileId: 'F' })
    await dispatch.files.fetch('A')
    expect(cached(state().files.items.A, 'F')).toBeDefined()
  })

  it('a script’s latest is its own runs list’s newest: a run a refreshed first page left out is no longer it (r10)', async () => {
    const { selectScript } = await import('../selectors/scripting')
    const { dispatch, state } = store()
    dispatch.files.cache({
      accountId: 'A',
      files: [{ id: 'F', executable: true }],
      at: at(1),
      list: 'replace',
      drop: [],
    })
    const run = (id: string, created: string) => ({ id, file: { id: 'F' }, created })
    dispatch.jobs.cache({
      accountId: 'A',
      jobs: [run('deleted', '2026-02-01'), run('older', '2026-01-01')],
      at: at(1),
      list: 'replace',
    })
    // The file's first page, sent after: not every run there is (more than a page), and no longer the deleted one.
    dispatch.jobs.cache({
      accountId: 'A',
      jobs: [run('older', '2026-01-01')],
      at: at(2),
      list: 'add',
      fileList: { key: 'A/F', more: false },
    })
    expect(
      selectScript({ ...state(), accounts: { ...state().accounts, activeId: 'A' } }, undefined, 'F', 'latest')?.job?.id
    ).toBe('older')
  })

  it('a whole read’s later pages are as of when each was sent: a read of a device between them is older (r10)', () => {
    const { dispatch, state } = store()
    const dev = (name: string) => ({ id: 'D', accountId: 'A', services: [], name })
    // A detail read sent after the first page, before the second, answering first.
    dispatch.devices.cache({ accountId: 'A', devices: [dev('detail')], at: at(2) })
    dispatch.devices.cache({
      accountId: 'A',
      devices: [dev('page2')],
      at: at(1),
      list: 'replace',
      stamps: { D: at(3) },
    })
    expect(cached<any>(state().devices.A.items, 'D').name).toBe('page2')
  })

  it('a run read on its own joins its script’s own list: saved, it is the latest (r11)', () => {
    const { dispatch, state } = store()
    const run = (id: string) => ({ id, file: { id: 'F' } })
    dispatch.jobs.cache({
      accountId: 'A',
      jobs: [run('old')],
      at: at(1),
      list: 'add',
      fileList: { key: 'A/F', more: false },
    })
    dispatch.jobs.cache({ accountId: 'A', jobs: [run('new')], at: at(2), list: 'add', listed: true })
    expect(state().jobs.fileIds['A/F']).toEqual(['new', 'old'])
  })

  it('runs answered for no account are no read: nothing written, nothing gone (r11)', async () => {
    const { dispatch, state } = store()
    dispatch.jobs.cache({ accountId: 'A', jobs: [{ id: 'R' }], at: at(1), list: 'replace' })
    api.jobs = vi.fn(async () => ({ data: { data: { login: { account: null } } } }))
    await dispatch.jobs.fetchSingle({ accountId: 'A', jobId: 'R' })
    await dispatch.jobs.fetch({ accountId: 'A' })
    expect(rowsOf(state().jobs, 'A').map((j: any) => j.id)).toEqual(['R'])
  })

  it('an automatic load shares a read of the list out rather than replacing it (r11)', async () => {
    pending.length = 0
    const { dispatch } = store()
    api.files = later('files')
    void dispatch.files.fetchIfEmpty('B')
    await new Promise(resolve => setTimeout(resolve, 0))
    void dispatch.files.fetchIfEmpty('B')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(pending.filter(request => request.key === 'files')).toHaveLength(1)
  })

  it('a script’s history is its own runs list, and an account refresh lets that list go to be read again (r12)', async () => {
    const { selectJobs } = await import('../selectors/scripting')
    const { dispatch, state } = store()
    const run = (id: string) => ({ id, file: { id: 'F' } })
    dispatch.jobs.cache({ accountId: 'A', jobs: [run('kept'), run('deleted')], at: at(1), list: 'replace' })
    dispatch.jobs.cache({
      accountId: 'A',
      jobs: [run('kept')],
      at: at(2),
      list: 'add',
      fileList: { key: 'A/F', more: false },
    })
    const view = () => ({ ...state(), accounts: { ...state().accounts, activeId: 'A' } })
    expect(selectJobs(view(), undefined, 'F').map((j: any) => j.id)).toEqual(['kept'])
    await dispatch.jobs.dropTotalsWithin('A')
    expect(state().jobs.fileIds['A/F']).toBeUndefined()
  })

  it('a product answered for no account is no read: nothing gone (r13)', async () => {
    const { dispatch, state } = store()
    dispatch.products.cache({ accountId: 'A', products: [{ id: 'P' }], at: at(1), list: 'add' })
    api.product = vi.fn(async () => ({ data: { data: { login: { account: null } } } }))
    await dispatch.products.fetchSingle({ id: 'P', accountId: 'A', fresh: true })
    expect(cached(state().products.A.items, 'P')).toBeDefined()
  })

  it('a registration kept beside a new search is listed only where it matches that search (r14)', async () => {
    const { dispatch, state } = store()
    const dev = (id: string, name: string) => ({ id, accountId: 'A', name, services: [] })
    dispatch.devices.cache({ accountId: 'A', devices: [dev('reg', 'other')], at: at(3), list: 'prepend' })
    dispatch.devices.cache({ accountId: 'A', devices: [dev('hit', 'pump')], at: at(2), list: 'replace' })
    await dispatch.devices.keepMatching({ accountId: 'A', read: ['hit'], appliedName: 'pump' })
    expect(listedOf(state().devices.A).map((d: any) => d.id)).toEqual(['hit'])
  })

  it('an account’s file rows stay the same array while another account’s files change (r15)', async () => {
    const { getFiles } = await import('../selectors/state')
    const { dispatch, state } = store()
    dispatch.files.cache({ accountId: 'A', files: [{ id: 'F' }], at: at(1), list: 'replace', drop: [] })
    const before = getFiles(state()).A
    dispatch.files.cache({ accountId: 'B', files: [{ id: 'G' }], at: at(2), list: 'replace', drop: [] })
    expect(getFiles(state()).A).toBe(before)
  })

  it('a device confirmed gone before any list held it stays out of an older list answering after (r17)', async () => {
    const { dispatch, state } = store()
    await dispatch.accounts.removeDeviceFrom({ id: 'X', accountIds: ['A'], at: at(2) })
    dispatch.devices.cache({
      accountId: 'A',
      devices: [{ id: 'X', accountId: 'A', services: [] }],
      at: at(1),
      list: 'replace',
    })
    expect(cached(state().devices.A.items, 'X')).toBeUndefined()
  })

  it('Stop cancels exactly the reads a Refresh started: none counted, their late answers landing nowhere (final)', async () => {
    pending.length = 0
    const { collectReads, cancelReads } = await import('./lists')
    const { dispatch, state } = store()
    api.product = later('product')
    const collected = collectReads()
    const refresh = dispatch.products.fetchSingle({ id: 'P', accountId: 'A', fresh: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    collected.stop()
    cancelReads(dispatch, collected.reads)
    expect(listState(state(), 'products', 'A/product:P').loading).toBe(false)
    pending.find(request => request.key === 'product')!.resolve(login({ deviceProducts: { items: [{ id: 'P' }] } }))
    await refresh
    expect(cached(state().products.A.items, 'P')).toBeUndefined()
  })

  it('a network not found is kept while an account is locked: not finding it is no sign it is gone (final)', async () => {
    const { dispatch, state } = store()
    dispatch.networks.cache({
      accountId: 'A',
      networks: [{ id: 'N', accountId: 'A', cloud: true }],
      at: at(1),
      list: 'replace',
    })
    const url = 'https://login.test/upgrade'
    dispatch.accounts.set({ locks: { B: { code: 'SSO_REQUIRED', accountId: 'B', url } } })
    api.basic = vi.fn(async () => ({
      data: { data: { login: { access: [{ organizationId: 'B', status: 'sso_required', url }] } } },
    }))
    api.single = vi.fn(async () => ({ data: { data: { login: { network: null } } } }))
    await dispatch.networks.fetchSingle({ network: { id: 'N', accountId: 'A', cloud: true } as any })
    expect(cached(state().networks.items.A, 'N')).toBeDefined()
  })
})
