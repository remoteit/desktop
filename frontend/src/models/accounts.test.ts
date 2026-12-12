import { describe, it, expect, vi } from 'vitest'

const { basic, graphQLCreateOrganization } = vi.hoisted(() => ({ basic: vi.fn(), graphQLCreateOrganization: vi.fn() }))
vi.mock('../services/graphQL', () => ({ graphQLBasicRequest: basic }))
vi.mock('../services/graphQLMutation', () => ({
  graphQLLeaveMembership: vi.fn(async () => ({ data: {} })),
  graphQLCreateOrganization,
}))
vi.mock('../selectors/devices', () => ({}))
vi.mock('./devices', () => ({}))
vi.mock('../selectors/accounts', () => ({
  selectActiveAccountId: (state: any) => state.accounts.activeId || state.auth.user.id,
}))

import accounts from './accounts'
import { EVERY_ACCOUNT, FORGET_ACCOUNTS, accountCache, forgetAccounts } from './accountScope'
import { heldCalls } from '../test/heldCalls'
import { heldRows } from '../test/cacheState'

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
    ORG_A: { ...heldRows([{ id: 'd1' }, { id: 'd2' }]), total: 2 },
    ORG_B: { ...heldRows([{ id: 'd1' }]), total: 1 },
  }
  const shared = {
    ...state,
    accounts: { activeId: 'ORG_A', membership: [{ account: { id: 'ORG_A' } }, { account: { id: 'ORG_B' } }] },
    devices,
  }
  const effects = () => {
    const dispatch: any = { devices: { set: vi.fn(), remove: vi.fn() } }
    return { dispatch, fx: (accounts as any).effects(dispatch) }
  }

  it('takes the device out of those accounts alone, and says another here still has it', async () => {
    const { dispatch, fx } = effects()
    expect(await fx.removeDeviceFrom({ id: 'd1', accountIds: ['ORG_A'] }, shared)).toBe(true)
    expect(dispatch.devices.remove).toHaveBeenCalledWith(expect.objectContaining({ ids: ['d1'], accountId: 'ORG_A' }))
    expect(dispatch.devices.remove).toHaveBeenCalledTimes(1)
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
      accounts: {
        activeId: 'ORG-A',
        membership: [
          { account: { id: 'ORG-A' }, roleId: 'r' },
          { account: { id: 'ORG-JOINED' }, roleId: 'r' },
        ],
      },
    }
    const dispatch: any = {
      ui: { set: vi.fn() },
      accounts: { set: vi.fn(), fetchAccess: vi.fn(), forget: vi.fn(), reopen: vi.fn() },
    }
    const member = {
      created: '2026-12-01',
      customRole: { id: 'r', name: 'Admin' },
      organization: { account: { id: 'ORG-A' }, name: 'A' },
    }
    const now = { data: { data: { login: { membership: [member] } } } }
    await (accounts as any).effects(dispatch).parse(now, before)
    expect(dispatch.accounts.forget).toHaveBeenCalledWith(['ORG-JOINED'])
    expect(dispatch.accounts.reopen).not.toHaveBeenCalled()
  })

  it('and one reached now with another role is forgotten, and read again unless a full sync is reading everything', async () => {
    const before = {
      ...state,
      accounts: { activeId: 'ORG-A', membership: [{ account: { id: 'ORG-A' }, roleId: 'ADMIN' }] },
    }
    const member = {
      created: '2026-12-01',
      customRole: { id: 'MEMBER', name: 'Member' },
      organization: { account: { id: 'ORG-A' }, name: 'A' },
    }
    const response = { data: { data: { login: { membership: [member] } } } }
    const dispatch: any = {
      ui: { set: vi.fn() },
      accounts: {
        set: vi.fn(),
        fetchAccess: vi.fn(),
        fetchOrganizationClosures: vi.fn(),
        forget: vi.fn(),
        reopen: vi.fn(),
        parse: (r: any) => fx.parse(r, before),
      },
      sessions: { fetch: vi.fn() },
    }
    const fx = (accounts as any).effects(dispatch)
    expect(await fx.parse(response, before)).toEqual(['ORG-A'])
    expect(dispatch.accounts.forget).toHaveBeenCalledWith(['ORG-A'])

    basic.mockResolvedValue(response)
    await fx.fetch({ syncing: true }, before)
    expect(dispatch.accounts.reopen).not.toHaveBeenCalled()
    await fx.fetch({}, before)
    expect(dispatch.accounts.reopen).toHaveBeenCalledWith('ORG-A')
    expect(dispatch.sessions.fetch).toHaveBeenCalled()
  })

  it('take what was read of them with them: forgotten in one place, the store and every cache beside it', async () => {
    const dispatch: any = Object.assign(vi.fn(), { connections: { fetch: vi.fn() } })
    const told: unknown[] = []
    const off = accountCache(forgotten => told.push(forgotten))
    await (accounts as any).effects(dispatch).forget(['GONE'])
    off()
    expect(told).toEqual([['GONE']])
    expect(dispatch).toHaveBeenCalledWith({ type: FORGET_ACCOUNTS, payload: ['GONE'] })
    // The devices of saved connections, kept by no account, read again for what is reached now.
    expect(dispatch.connections.fetch).toHaveBeenCalled()
  })
})

describe('memberships read side by side', () => {
  it('only the latest read’s are taken: an older one answering after is not a change back', async () => {
    const answers: ((value: unknown) => void)[] = []
    basic.mockImplementation(() => new Promise(resolve => answers.push(resolve)))
    const parse = vi.fn(async () => [])
    const dispatch: any = { accounts: { fetchOrganizationClosures: vi.fn(), parse } }
    const fx = (accounts as any).effects(dispatch)
    const older = fx.fetch({}, state)
    const newer = fx.fetch({}, state)
    const newerAnswer = { data: { data: { login: { membership: [], newer: true } } } }
    answers[1](newerAnswer)
    await newer
    answers[0]({ data: { data: { login: { membership: [] } } } })
    await older
    expect(parse.mock.calls).toEqual([[newerAnswer]])
    basic.mockReset()
  })
})

describe('what the sign-in reads, answered after the sign-out', () => {
  it('is not written: the memberships, the organizations closing, the locks', async () => {
    const answer = heldCalls(basic)
    const dispatch: any = {
      accounts: { fetchOrganizationClosures: vi.fn(), parse: vi.fn(), set: vi.fn(), settleLocks: vi.fn() },
    }
    const fx = (accounts as any).effects(dispatch)
    const memberships = fx.fetch({}, state)
    const closures = fx.fetchOrganizationClosures(undefined, state)
    const access = fx.fetchAccess(undefined, state)
    forgetAccounts(EVERY_ACCOUNT)
    answer(0, { data: { data: { login: { membership: [] } } } })
    answer(1, { data: { data: { pendingOrganizationClosures: [] } } })
    answer(2, { data: { data: { login: { access: [] } } } })
    await Promise.all([memberships, closures, access])
    expect(dispatch.accounts.parse).not.toHaveBeenCalled()
    expect(dispatch.accounts.set).not.toHaveBeenCalled()
    expect(dispatch.accounts.settleLocks).not.toHaveBeenCalled()
    basic.mockReset()
  })
})

describe('a memberships read sent before an organization was made here', () => {
  it('answering after, does not undo it', async () => {
    const answer = heldCalls(basic)
    const parse = vi.fn(async () => [])
    const dispatch: any = {
      accounts: { fetchOrganizationClosures: vi.fn(), parse, addMembership: vi.fn() },
      organization: { setActive: vi.fn(), fetch: vi.fn() },
    }
    const fx = (accounts as any).effects(dispatch)
    const before = fx.fetch({}, state)
    graphQLCreateOrganization.mockResolvedValueOnce({
      data: {
        data: {
          createOrganization: {
            created: '2026-12-11',
            customRole: { id: 'OWNER', name: 'Owner' },
            organization: { name: 'New', account: { id: 'ORG-NEW', email: 'new@example.test' } },
          },
        },
      },
    })
    await fx.createOrganization({ name: 'New', submissionId: 's' }, state)
    expect(dispatch.accounts.addMembership).toHaveBeenCalled()
    answer(0, { data: { data: { login: { membership: [] } } } })
    await before
    expect(parse).not.toHaveBeenCalled()
    basic.mockReset()
  })
})

describe('organizations closing, read side by side', () => {
  it('the newest read stands: an older one answering after it does not overwrite it', async () => {
    const answer = heldCalls(basic)
    const dispatch: any = { accounts: { set: vi.fn() } }
    const fx = (accounts as any).effects(dispatch)
    const older = fx.fetchOrganizationClosures(undefined, state)
    const newer = fx.fetchOrganizationClosures(undefined, state)
    answer(1, { data: { data: { pendingOrganizationClosures: [] } } })
    await newer
    answer(0, { data: { data: { pendingOrganizationClosures: [{ organizationId: 'ORG-A', name: 'A' }] } } })
    await older
    expect(dispatch.accounts.set.mock.calls).toEqual([
      [{ standaloneOrganizations: true, pendingOrganizationClosures: [] }],
    ])
    basic.mockReset()
  })
})

describe('leaving or losing an organization here', () => {
  it('forgets what was read of it, as a later memberships read can no longer find it left', async () => {
    const dispatch: any = {
      ui: { set: vi.fn() },
      accounts: {
        set: vi.fn(),
        select: vi.fn(),
        forget: vi.fn(),
        removeMembership: vi.fn(),
        fetchOrganizationClosures: vi.fn(),
      },
      organization: { fetch: vi.fn() },
    }
    const fx = (accounts as any).effects(dispatch)
    await fx.leaveMembership('ORG-A', {
      ...state,
      accounts: { activeId: 'ORG-A', membership: [{ account: { id: 'ORG-A' } }] },
    })
    await fx.organizationClosed('ORG-B', state)
    expect(dispatch.accounts.forget.mock.calls).toEqual([[['ORG-A']], [['ORG-B']]])
  })
})
