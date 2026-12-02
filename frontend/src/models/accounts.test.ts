import { describe, it, expect, vi } from 'vitest'

vi.mock('../services/graphQL', () => ({}))
vi.mock('../services/graphQLMutation', () => ({ graphQLLeaveMembership: vi.fn(async () => ({ data: {} })), graphQLCreateOrganization: vi.fn() }))
vi.mock('../selectors/devices', () => ({}))
vi.mock('./devices', () => ({}))
vi.mock('../selectors/accounts', () => ({
  selectActiveAccountId: (state: any) => state.accounts.activeId || state.auth.user.id,
}))

import accounts from './accounts'

const CLEARED = { selected: [], selectionAnchor: undefined }
const state = { accounts: { activeId: 'ORG-A', membership: [] }, auth: { user: { id: 'USER' } }, user: { id: 'USER' } }

async function run(effect: 'select' | 'parse', payload: unknown) {
  const order: string[] = []
  const dispatch = {
    logs: { reset: vi.fn() },
    ui: { set: vi.fn(() => order.push('ui.set')) },
    accounts: { set: vi.fn(() => order.push('accounts.set')), fetchAccess: vi.fn() },
    networks: { fetchIfEmpty: vi.fn() },
    devices: { fetchIfEmpty: vi.fn() },
    files: { fetchIfEmpty: vi.fn() },
    tags: { fetchIfEmpty: vi.fn() },
    products: { fetchIfEmpty: vi.fn() },
    partnerStats: { fetchIfEmpty: vi.fn() },
  }
  await (accounts as any).effects(dispatch)[effect](payload, state)
  return { dispatch, order }
}

describe('the device selection belongs to the account it was made in', () => {
  it('is cleared before select() changes the account', async () => {
    const { dispatch, order } = await run('select', 'ORG-B')
    expect(dispatch.ui.set).toHaveBeenCalledWith(CLEARED)
    expect(order).toEqual(['ui.set', 'accounts.set'])
  })

  it('is kept when select() is given the account already active', async () => {
    const { dispatch } = await run('select', 'ORG-A')
    expect(dispatch.ui.set).not.toHaveBeenCalled()
  })

  it('is cleared before parse() drops an organization the user has left', async () => {
    const { dispatch, order } = await run('parse', { data: { data: { login: { membership: [] } } } })
    expect(dispatch.ui.set).toHaveBeenCalledWith(CLEARED)
    expect(dispatch.accounts.set).toHaveBeenCalledWith({ membership: [], activeId: undefined })
    expect(order).toEqual(['ui.set', 'accounts.set'])
  })
})

describe('a share ended with some accounts here', () => {
  const devices = {
    ORG_A: { all: [{ id: 'd1' }, { id: 'd2' }], total: 2 },
    ORG_B: { all: [{ id: 'd1' }], total: 1 },
  }
  const shared = {
    ...state,
    accounts: { activeId: 'ORG_A', membership: [{ account: { id: 'ORG_A' } }, { account: { id: 'ORG_B' } }] },
    devices,
  }
  const effects = () => {
    const dispatch: any = { accounts: { setDevices: vi.fn() }, devices: { set: vi.fn() } }
    return { dispatch, fx: (accounts as any).effects(dispatch) }
  }

  it('takes the device out of those accounts alone, and says another here still has it', async () => {
    const { dispatch, fx } = effects()
    expect(await fx.removeDeviceFrom({ id: 'd1', accountIds: ['ORG_A'] }, shared)).toBe(true)
    expect(dispatch.accounts.setDevices).toHaveBeenCalledWith({ devices: [{ id: 'd2' }], accountId: 'ORG_A' })
    expect(dispatch.accounts.setDevices).toHaveBeenCalledTimes(1)
    expect(dispatch.devices.set).toHaveBeenCalledWith({ total: 1, accountId: 'ORG_A' })
  })

  it('and that nobody here has it once every account that had it lost it', async () => {
    const { fx } = effects()
    expect(await fx.removeDeviceFrom({ id: 'd1', accountIds: ['ORG_A', 'ORG_B'] }, shared)).toBe(false)
  })
})

describe('accounts no longer reached', () => {
  it('are forgotten when the memberships are read again: a join ended, an organization left', async () => {
    const before = {
      ...state,
      accounts: { activeId: 'ORG-A', membership: [{ account: { id: 'ORG-A' } }, { account: { id: 'ORG-JOINED' } }] },
    }
    const dispatch: any = { ui: { set: vi.fn() }, accounts: { set: vi.fn(), fetchAccess: vi.fn(), forget: vi.fn() } }
    const member = { created: '2026-12-01', customRole: { id: 'r', name: 'Admin' }, organization: { account: { id: 'ORG-A' }, name: 'A' } }
    const now = { data: { data: { login: { membership: [member] } } } }
    await (accounts as any).effects(dispatch).parse(now, before)
    expect(dispatch.accounts.forget).toHaveBeenCalledWith(['ORG-JOINED'])
  })

  it('take what was read of them with them', async () => {
    const lookup = (ids: string[]) => Object.fromEntries(ids.map(id => [id, [id]]))
    const held = {
      networks: { all: lookup(['ORG-A', 'GONE']) },
      tags: { all: lookup(['ORG-A', 'GONE']) },
      files: { all: lookup(['GONE']) },
      jobs: { all: lookup(['GONE', 'ORG-A']) },
      organization: { accounts: lookup(['GONE']) },
      applicationTypes: { account: lookup(['GONE', 'ORG-A']) },
      search: { results: lookup(['GONE', 'ORG-A']) },
    }
    const set = () => vi.fn()
    const dispatch: any = {
      devices: { forgetAccounts: vi.fn() },
      networks: { set: set() },
      tags: { set: set() },
      files: { set: set() },
      jobs: { set: set() },
      organization: { set: set() },
      products: { forgetAccounts: vi.fn() },
      partnerStats: { forgetAccounts: vi.fn() },
      applicationTypes: { set: set() },
      search: { set: set() },
      sessions: { forgetAccounts: vi.fn() },
    }
    await (accounts as any).effects(dispatch).forget(['GONE'], held)
    expect(dispatch.devices.forgetAccounts).toHaveBeenCalledWith(['GONE'])
    expect(dispatch.networks.set).toHaveBeenCalledWith({ all: { 'ORG-A': ['ORG-A'] } })
    expect(dispatch.files.set).toHaveBeenCalledWith({ all: {} })
    expect(dispatch.organization.set).toHaveBeenCalledWith({ accounts: {} })
    expect(dispatch.products.forgetAccounts).toHaveBeenCalledWith(['GONE'])
    expect(dispatch.partnerStats.forgetAccounts).toHaveBeenCalledWith(['GONE'])
    expect(dispatch.applicationTypes.set).toHaveBeenCalledWith({ account: { 'ORG-A': ['ORG-A'] } })
    expect(dispatch.search.set).toHaveBeenCalledWith({ results: { 'ORG-A': ['ORG-A'] } })
    expect(dispatch.sessions.forgetAccounts).toHaveBeenCalledWith(['GONE'])
  })
})

describe('leaving or losing an organization here', () => {
  it('forgets what was read of it, as a later memberships read can no longer find it left', async () => {
    const dispatch: any = { ui: { set: vi.fn() }, accounts: { set: vi.fn(), select: vi.fn(), forget: vi.fn(), removeMembership: vi.fn(), fetchOrganizationClosures: vi.fn() }, organization: { fetch: vi.fn() } }
    const fx = (accounts as any).effects(dispatch)
    await fx.leaveMembership('ORG-A', { ...state, accounts: { activeId: 'ORG-A', membership: [{ account: { id: 'ORG-A' } }] } })
    await fx.organizationClosed('ORG-B', state)
    expect(dispatch.accounts.forget.mock.calls).toEqual([[['ORG-A']], [['ORG-B']]])
  })
})
