import { describe, it, expect, vi } from 'vitest'

const { graphQLFetchOrganizations, graphQLUpdateRole, graphQLRemoveRole, activeAccount, orgOf } = vi.hoisted(() => ({
  graphQLFetchOrganizations: vi.fn(),
  graphQLUpdateRole: vi.fn(),
  graphQLRemoveRole: vi.fn(),
  activeAccount: { id: 'org-a' },
  orgOf: vi.fn(),
}))
vi.mock('../services/graphQLRequest', () => ({
  graphQLFetchOrganizations,
  graphQLFetchGuests: vi.fn(),
  graphQLGetResellerReportUrl: vi.fn(),
}))
vi.mock('../services/graphQLMutation', () => ({ graphQLUpdateRole, graphQLRemoveRole }))
vi.mock('../hooks/useDeviceSessions', () => ({ selectDeviceSessionsSetting: () => false }))
vi.mock('./accounts', () => ({ getAccountIds: () => ['me', 'org-a', 'org-b'] }))
vi.mock('../selectors/organizations', () => ({ selectOrganization: orgOf, selectOrganizationReseller: vi.fn() }))
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: () => activeAccount.id }))
vi.mock('../i18n', () => ({ default: { t: (k: string) => k } }))

import organization from './organization'

describe('organization.fetch', () => {
  it('applies the orgs that resolved and keeps what the failed ones had', async () => {
    const dispatch: any = { organization: { set: vi.fn() } }
    const effects = (organization as any).effects(dispatch)
    dispatch.organization.parse = (params: any) => effects.parse(params)
    graphQLFetchOrganizations.mockResolvedValue({
      data: {
        data: {
          login: {
            _0: null,
            _1: { organization: { id: 'org-a', name: 'Cat Demo', created: '2026-01-01', members: [], roles: [] } },
            _2: null,
          },
        },
        errors: [{ message: 'forbidden' }],
      },
    })

    const loaded = { id: 'org-b', name: 'Press Demo' }
    await effects.fetch(undefined, { organization: { accounts: { 'org-b': loaded } } })

    const { accounts } = dispatch.organization.set.mock.calls[0][0]
    expect(Object.keys(accounts).sort()).toEqual(['org-a', 'org-b'])
    expect(accounts['org-a'].name).toBe('Cat Demo')
    expect(accounts['org-b']).toBe(loaded)
  })
})

describe('role changes', () => {
  // The answer lands on the organization it was asked of, even when the person has switched to another meanwhile.
  const switchingMidway = (result: unknown) =>
    vi.fn(async () => {
      activeAccount.id = 'org-b'
      return result
    })

  it('writes the roles a removal leaves to the organization it was made in', async () => {
    activeAccount.id = 'org-a'
    orgOf.mockReturnValue({ roles: [{ id: 'r1', name: 'One' }, { id: 'r2', name: 'Two' }] })
    graphQLRemoveRole.mockImplementation(switchingMidway({ data: {} }))
    const dispatch: any = { organization: { setActive: vi.fn(), fetch: vi.fn() }, ui: { set: vi.fn() } }
    await (organization as any).effects(dispatch).removeRole({ id: 'r1', name: 'One' }, {})
    expect(graphQLRemoveRole).toHaveBeenCalledWith('r1', 'org-a')
    expect(dispatch.organization.setActive).toHaveBeenCalledWith({ roles: [{ id: 'r2', name: 'Two' }], id: 'org-a' })
  })

  it('and the roles an update leaves', async () => {
    activeAccount.id = 'org-a'
    orgOf.mockReturnValue({ roles: [{ id: 'r1', name: 'One', permissions: [] }] })
    graphQLUpdateRole.mockImplementation(switchingMidway({ data: {} }))
    const dispatch: any = { organization: { setActive: vi.fn(), fetch: vi.fn() }, ui: { set: vi.fn() } }
    await (organization as any).effects(dispatch).setRole({ id: 'r1', name: 'Renamed', permissions: [] }, {})
    expect(graphQLUpdateRole.mock.calls[0][0].accountId).toBe('org-a')
    expect(dispatch.organization.setActive.mock.calls[0][0].id).toBe('org-a')
  })
})
