import { beforeEach, describe, expect, it, vi } from 'vitest'

/* Which accounts this sign-in does not meet the sign-in rule of (services/accessNeeds): read from graphql's
   `login { access }`, added to by refusals, and asked about when one is opened. */

const { request, cloudSync } = vi.hoisted(() => ({ request: vi.fn(), cloudSync: { all: vi.fn() } }))
vi.mock('../services/graphQL', () => ({ graphQLBasicRequest: request }))
vi.mock('../services/graphQLMutation', () => ({}))
vi.mock('../services/oidc', () => ({
  oidcUpgradeURL: (url?: string) => (url?.startsWith('https://login.test/upgrade') ? url : undefined),
}))
vi.mock('../services/CloudSync', () => ({ default: cloudSync }))
vi.mock('../selectors/devices', () => ({}))
vi.mock('./devices', () => ({}))
vi.mock('../selectors/accounts', () => ({
  selectActiveAccountId: (state: any) => state.accounts.activeId || state.auth.user.id,
}))

import accounts from './accounts'
import { LET_IN_ACCOUNTS, accountCache, requestStarted, startedAt } from './accountScope'

const URL = 'https://login.test/upgrade?sid=s1&need=sso%3Aorg_1'
const NEED = { code: 'SSO_REQUIRED', accountId: 'ACME', url: URL }

let state: any
let dispatch: any
const effects = () => (accounts as any).effects(dispatch)

beforeEach(() => {
  state = {
    // Members of ACME and BETA: an account not reached keeps no lock.
    accounts: { activeId: 'USER', membership: ['ACME', 'BETA'].map(id => ({ account: { id } })) },
    auth: { user: { id: 'USER' } },
    user: { id: 'USER' },
    devices: {},
  }
  // The locks as the store keeps them: settled by the effect itself, against the state as it is when each answer lands.
  dispatch = Object.assign(vi.fn(), {
    accounts: {
      set: vi.fn((params: object) => Object.assign(state.accounts, params)),
      select: vi.fn(),
      reopen: vi.fn(),
      countLetIn: vi.fn(),
      forget: vi.fn(),
      letIn: vi.fn(),
      settleLocks: vi.fn((payload: object) => effects().settleLocks(payload, state)),
    },
    organization: { fetch: vi.fn() },
    sessions: { fetch: vi.fn() },
    devices: { set: vi.fn() },
  })
  request.mockReset()
  cloudSync.all.mockReset()
})

const answer = (...locked: string[]) => ({
  data: { data: { login: { access: locked.map(id => ({ organizationId: id, status: 'sso_required', url: URL })) } } },
})

// An access read whose answer comes when told.
function accessRead() {
  let answerWith: (value: unknown) => void = () => {}
  // Stamped with when it was sent, as post stamps each answer.
  request.mockImplementationOnce(() => {
    const at = requestStarted()
    return new Promise(resolve => (answerWith = value => resolve(startedAt(value, at))))
  })
  const done = effects().fetchAccess(undefined, state)
  return { done, answer: (value: unknown) => (answerWith(value), done) }
}

describe('fetchAccess', () => {
  it('locks each org graphql says needs more, and only those', async () => {
    request.mockResolvedValue({
      data: {
        data: {
          login: {
            access: [
              { organizationId: 'ACME', status: 'sso_required', via: 'join', as: 'evan@acme.test', url: URL },
              { organizationId: 'BETA', status: 'step_up_required', via: 'direct', as: 'e@p.test', url: URL },
              { organizationId: 'OPEN', status: 'ok', via: 'direct', as: 'e@p.test' },
              { organizationId: 'ODD', status: 'sso_required', url: 'https://evil.test/upgrade' },
            ],
          },
        },
      },
    })
    await effects().fetchAccess(undefined, state)
    expect(request.mock.calls[0][0]).toContain('access { organizationId status via as proofUntil url }')
    expect(state.accounts.locks).toEqual({
      ACME: { code: 'SSO_REQUIRED', accountId: 'ACME', account: 'evan@acme.test', url: URL },
      BETA: { code: 'STEP_UP_REQUIRED', accountId: 'BETA', account: 'e@p.test', url: URL },
    })
  })

  it('changes nothing from an API without it, or a failed read', async () => {
    request.mockResolvedValueOnce('ERROR').mockResolvedValueOnce({ data: { data: { login: {} } } })
    await effects().fetchAccess(undefined, state)
    await effects().fetchAccess(undefined, state)
    expect(dispatch.accounts.set).not.toHaveBeenCalled()
  })

  it('lets in each account no longer locked, however it was let in', async () => {
    state.accounts.locks = { ACME: NEED, BETA: { ...NEED, accountId: 'BETA' } }
    request.mockResolvedValue(answer('BETA'))
    await effects().fetchAccess(undefined, state)
    expect(dispatch.accounts.letIn).toHaveBeenCalledTimes(1)
    expect(dispatch.accounts.letIn).toHaveBeenCalledWith(['ACME'])
  })

  it('lets in an account locked while it was read, by the locks as they are when it answers', async () => {
    // Refused for a request made just before this read: it answers after the read started.
    const refusedAt = requestStarted()
    const read = accessRead()
    await effects().lock({ needs: [NEED], at: refusedAt }, state)
    expect(Object.keys(state.accounts.locks)).toEqual(['ACME'])
    await read.answer(answer())
    expect(state.accounts.locks).toEqual({})
    expect(dispatch.accounts.letIn).toHaveBeenCalledWith(['ACME'])
  })
})

/* The locks are said by answers that cross: each is placed by when its request started, so an older one never undoes
   what a newer one said. */
describe('the order of the locks', () => {
  it('an older access read answering last neither locks again nor lets in', async () => {
    state.accounts.locks = { BETA: { ...NEED, accountId: 'BETA' } }
    const older = accessRead()
    const newer = accessRead()
    await newer.answer(answer('BETA'))
    await older.answer(answer('ACME'))
    expect(Object.keys(state.accounts.locks)).toEqual(['BETA'])

    // Let in by a newer read: an older one saying it is locked still answers too late.
    const before = accessRead()
    const after = accessRead()
    await after.answer(answer())
    expect(state.accounts.locks).toEqual({})
    await before.answer(answer('BETA'))
    expect(state.accounts.locks).toEqual({})
    expect(dispatch.accounts.letIn).toHaveBeenCalledTimes(1)
  })

  it('a refusal older than the newest access read locks nothing it cleared', async () => {
    state.accounts.locks = { ACME: NEED }
    const refusedAt = requestStarted()
    request.mockResolvedValueOnce(answer())
    await effects().fetchAccess(undefined, state)
    expect(state.accounts.locks).toEqual({})
    dispatch.accounts.letIn.mockClear()
    await effects().lock({ needs: [NEED], at: refusedAt }, state)
    expect(state.accounts.locks).toEqual({})
    // What it refused was read before the account was open — read again already, by the access read's let-in.
    expect(dispatch.accounts.letIn).not.toHaveBeenCalled()
  })

  it('refusals outdated by an access read that found an account open read it again once, however many', async () => {
    const refusedAt = requestStarted()
    request.mockResolvedValueOnce(answer())
    await effects().fetchAccess(undefined, state)
    dispatch.accounts.letIn.mockClear()
    await effects().lock({ needs: [NEED], at: refusedAt }, state)
    await effects().lock({ needs: [NEED], at: refusedAt }, state)
    expect(dispatch.accounts.letIn).toHaveBeenCalledTimes(1)
    expect(dispatch.accounts.letIn).toHaveBeenCalledWith(['ACME'])
  })

  it('a refusal newer than an access read still out stands over its answer', async () => {
    const read = accessRead()
    await effects().lock({ needs: [NEED], at: requestStarted() }, state)
    await read.answer(answer())
    expect(Object.keys(state.accounts.locks)).toEqual(['ACME'])
    expect(dispatch.accounts.letIn).not.toHaveBeenCalled()
    // A newer read still lets it in.
    request.mockResolvedValueOnce(answer())
    await effects().fetchAccess(undefined, state)
    expect(state.accounts.locks).toEqual({})
    expect(dispatch.accounts.letIn).toHaveBeenCalledWith(['ACME'])
  })

  it('an older refusal answering after a newer one for the same account changes nothing of what it needs', async () => {
    const older = requestStarted()
    const newer = requestStarted()
    const stepUp = { ...NEED, code: 'STEP_UP_REQUIRED', url: `${URL}&need=acr%3Amfa` }
    await effects().lock({ needs: [stepUp], at: newer }, state)
    await effects().lock({ needs: [NEED], at: older }, state)
    expect(state.accounts.locks.ACME).toEqual(stepUp)
  })
})

describe('an account left', () => {
  it('keeps no lock: a refusal from before it was left answering after never puts one back', async () => {
    const refusedAt = requestStarted()
    dispatch.connections = { fetch: vi.fn() }
    await effects().forget(['ACME'])
    await effects().lock({ needs: [NEED], at: refusedAt }, state)
    expect(state.accounts.locks || {}).toEqual({})
  })

  it('an account access says is locked keeps its lock, though no membership lists it (a joined personal one)', async () => {
    state.accounts.membership = []
    request.mockResolvedValueOnce(answer('ACME'))
    await effects().fetchAccess(undefined, state)
    expect(Object.keys(state.accounts.locks)).toEqual(['ACME'])
  })
})

describe('lock', () => {
  it('adds to the locks known', async () => {
    state.accounts.locks = { BETA: { ...NEED, accountId: 'BETA' } }
    await effects().lock({ needs: [NEED], at: requestStarted() }, state)
    expect(state.accounts.locks).toEqual({ BETA: { ...NEED, accountId: 'BETA' }, ACME: NEED })
  })
})

describe('letIn', () => {
  it('forgets each account let in in every cache, counts it, and reads again in place', async () => {
    const order: string[] = []
    const off = accountCache(forgotten => order.push(`caches ${forgotten}`))
    dispatch.accounts.countLetIn.mockImplementation(() => order.push('count'))
    dispatch.accounts.reopen.mockImplementation(async (id: string) => order.push(`reopen ${id}`))
    dispatch.sessions.fetch.mockImplementation(async () => order.push('sessions'))
    dispatch.connections = {
      fetch: vi.fn(async (options: object) => order.push(`connections ${JSON.stringify(options)}`)),
    }
    await effects().letIn(['ACME', 'BETA'], state)
    off()
    expect(order).toEqual([
      'caches ACME,BETA',
      'count',
      'reopen ACME',
      'reopen BETA',
      'sessions',
      'connections {"prune":false}',
    ])
    // The store keeps its slices — settings, drafts shown — to be read again in place; no read voided stays loading.
    expect(dispatch.accounts.forget).not.toHaveBeenCalled()
    expect(dispatch).toHaveBeenCalledWith({ type: LET_IN_ACCOUNTS, payload: ['ACME', 'BETA'] })
  })

  it('the account looked at is read again whole by its reopen: sessions and connections are not read twice', async () => {
    state.accounts.activeId = 'ACME'
    dispatch.connections = { fetch: vi.fn() }
    await effects().letIn(['ACME'], state)
    expect(dispatch.accounts.reopen).toHaveBeenCalledWith('ACME')
    expect(dispatch.sessions.fetch).not.toHaveBeenCalled()
    expect(dispatch.connections.fetch).not.toHaveBeenCalled()
  })
})

describe('open', () => {
  it('selects the account, and asks about it where it is locked', async () => {
    state.accounts.locks = { ACME: NEED }
    await effects().open('ACME', state)
    expect(dispatch.accounts.select).toHaveBeenCalledWith('ACME')
    expect(dispatch.accounts.set).toHaveBeenCalledWith({ prompt: 'ACME' })
  })

  it('asks nothing of an open one', async () => {
    await effects().open('BETA', state)
    expect(dispatch.accounts.select).toHaveBeenCalledWith('BETA')
    expect(dispatch.accounts.set).not.toHaveBeenCalled()
  })
})

describe('reopen', () => {
  it('reads everything again where it is the one looked at, and asks no more', async () => {
    state.accounts = { ...state.accounts, activeId: 'ACME', prompt: 'ACME' }
    await effects().reopen('ACME', state)
    expect(dispatch.accounts.set).toHaveBeenCalledWith({ prompt: undefined })
    // Reading again what a lock left out prunes no saved connection: a lock elsewhere may still hide one.
    expect(cloudSync.all).toHaveBeenCalledWith({ prune: false })
  })

  it('reads the organizations again where it is not', async () => {
    await effects().reopen('ACME', state)
    expect(cloudSync.all).not.toHaveBeenCalled()
    expect(dispatch.organization.fetch).toHaveBeenCalled()
  })
})
