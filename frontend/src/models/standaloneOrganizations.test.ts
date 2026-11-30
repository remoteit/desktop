import { describe, expect, it, vi } from 'vitest'
import type { State } from '../store'

const create = vi.hoisted(() => vi.fn())
vi.mock('../services/graphQLMutation', () => ({ graphQLCreateOrganization: create }))
vi.mock('../services/graphQL', () => ({}))
vi.mock('../selectors/devices', () => ({}))
vi.mock('../models/devices', () => ({}))
vi.mock('../models/backend', () => ({}))
vi.mock('../services/browser', () => ({}))
vi.mock('../i18n', () => ({}))

import accounts from './accounts'
import { selectActiveAccountId, selectDefaultAccountId } from '../selectors/accounts'
import { rowKey } from '../helpers/rowKey'

describe('standalone organization creation', () => {
  it('adds the first org to membership without selecting it or making it the default account', async () => {
    const initial = { membership: [], activeId: undefined }
    const membership = vi.fn<typeof accounts.reducers.addMembership>()
    membership.mockImplementation(accounts.reducers.addMembership)
    const select = vi.fn()
    const dispatch = {
      accounts: { addMembership: (member: IMembership) => membership(initial, member), select },
      organization: { setActive: vi.fn(), fetch: vi.fn() },
    }
    const state = {
      accounts: initial,
      auth: { user: { id: 'PERSONAL' } },
      user: { id: 'PERSONAL' },
    } as unknown as State
    create.mockResolvedValue({
      data: {
        data: {
          createOrganization: {
            created: '2026-11-20T00:00:00Z',
            customRole: { id: 'ADMIN', name: 'Admin' },
            license: 'NON_COMMERCIAL',
            organization: { name: 'Field ops', standalone: true, account: { id: 'ORG', email: null } },
          },
        },
      },
    })

    await expect(
      (accounts as any).effects(dispatch).createOrganization({ name: 'Field ops', submissionId: 'request' })
    ).resolves.toBeUndefined()
    expect(create).toHaveBeenCalledWith('Field ops', 'request', '')
    expect(state.accounts.membership).toMatchObject([{ account: { id: 'ORG', email: '' }, roleName: 'Admin' }])
    expect(select).not.toHaveBeenCalled()
    expect(selectActiveAccountId(state)).toBe('PERSONAL')
    expect(selectDefaultAccountId(state)).toBeUndefined()
    expect(dispatch.organization.setActive).toHaveBeenCalledWith({ id: 'ORG', name: 'Field ops' })
  })

  it('keeps the default behavior for a login-backed org', () => {
    const state = {
      accounts: {
        membership: [
          { account: { id: 'ORG' }, standalone: true, created: new Date(1) },
          { account: { id: 'LEGACY' }, created: new Date(2) },
        ],
      },
    } as State
    expect(selectDefaultAccountId(state)).toBe('LEGACY')
  })

  it('made by another sign-in in use, joins that sign-in’s rows and is looked at through them', async () => {
    const signIn = { sub: 'b', id: 'B', email: 'b@x.test', membership: [] as IMembership[] }
    let accountsState = { membership: [], signIns: { b: signIn } } as any
    const dispatch = {
      accounts: {
        addMembership: vi.fn(),
        addSignInMembership: (payload: any) =>
          (accountsState = (accounts as any).reducers.addSignInMembership({ ...accountsState }, payload)),
      },
      organization: { setActive: vi.fn(), fetch: vi.fn() },
    }
    create.mockResolvedValue({
      data: {
        data: {
          createOrganization: {
            created: '2026-11-20T00:00:00Z',
            customRole: { id: 'ADMIN', name: 'Admin' },
            license: 'NON_COMMERCIAL',
            organization: { name: 'Field ops', standalone: true, account: { id: 'ORG', email: null } },
          },
        },
      },
    })

    await expect(
      (accounts as any).effects(dispatch).createOrganization({ name: 'Field ops', submissionId: 'request', owner: 'b' })
    ).resolves.toBeUndefined()
    expect(create).toHaveBeenCalledWith('Field ops', 'request', 'b')
    expect(dispatch.accounts.addMembership).not.toHaveBeenCalled()
    expect(accountsState.membership).toEqual([])
    expect(accountsState.signIns.b.membership).toMatchObject([{ account: { id: 'ORG' }, roleName: 'Admin' }])
    expect(dispatch.organization.setActive).toHaveBeenCalledWith({
      id: 'ORG',
      name: 'Field ops',
      row: rowKey('ORG', 'b'),
    })
  })

  it('made by a sign-in that left meanwhile, is not put back', () => {
    const state = { membership: [], signIns: {} } as any
    const after = (accounts as any).reducers.addSignInMembership(state, {
      sub: 'b',
      member: { account: { id: 'ORG' } },
    })
    expect(after.signIns).toEqual({})
  })
})
