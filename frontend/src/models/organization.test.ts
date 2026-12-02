import { describe, it, expect, vi } from 'vitest'

const { graphQLFetchOrganizations, graphQLSetOrganization, selectOrganization } = vi.hoisted(() => ({
  graphQLFetchOrganizations: vi.fn(),
  graphQLSetOrganization: vi.fn(),
  selectOrganization: vi.fn(),
}))
vi.mock('../services/graphQLRequest', () => ({
  graphQLFetchOrganizations,
  graphQLFetchGuests: vi.fn(),
  graphQLGetResellerReportUrl: vi.fn(),
}))
vi.mock('../services/graphQLMutation', () => ({ graphQLSetOrganization }))
vi.mock('../hooks/useDeviceSessions', () => ({ selectDeviceSessionsSetting: () => false }))
vi.mock('./accounts', () => ({ getAccountIds: () => ['me', 'org-a', 'org-b'] }))
vi.mock('../selectors/organizations', () => ({ selectOrganization, selectOrganizationReseller: vi.fn() }))
vi.mock('../i18n', () => ({ default: { t: (k: string) => k } }))

import organization from './organization'

describe('organization.fetch', () => {
  it('applies the orgs that resolved and keeps what the failed ones had', async () => {
    const dispatch: any = { organization: { set: vi.fn(), setAccounts: vi.fn() } }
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

    await effects.fetch(undefined, {})

    // Only what resolved is written: org-b keeps what was read of it before, as the store has it then.
    const accounts = dispatch.organization.setAccounts.mock.calls[0][0]
    expect(Object.keys(accounts)).toEqual(['org-a'])
    expect(accounts['org-a'].name).toBe('Cat Demo')
    expect(dispatch.organization.set).toHaveBeenCalledWith({ initialized: true })
  })
})

/* A setting is saved to the account asked for, never to whatever its details' id says: an organization whose details are
   missing (locked, or not read yet) has none, which graphql would read as the person's own account. */
describe('organization.setOrganization', () => {
  const run = async (accountId: string, details: { id: string }) => {
    const dispatch: any = { organization: { setActive: vi.fn(), fetch: vi.fn() }, ui: { set: vi.fn() } }
    const effects = (organization as any).effects(dispatch)
    selectOrganization.mockReturnValue(details)
    graphQLSetOrganization.mockReset().mockResolvedValue({})
    await effects.setOrganization({ accountId, name: 'New name' }, { auth: { user: { id: 'me' } } })
    return dispatch
  }

  it("an organization's details missing: saved to it, not the person's own, and not said to be created", async () => {
    const dispatch = await run('org-a', { id: '' })
    expect(graphQLSetOrganization).toHaveBeenCalledWith({ name: 'New name', accountId: 'org-a' })
    expect(dispatch.ui.set).not.toHaveBeenCalled()
  })

  it("the person's own account with no organization yet: created there, and said so", async () => {
    const dispatch = await run('me', { id: '' })
    expect(graphQLSetOrganization).toHaveBeenCalledWith({ name: 'New name', accountId: 'me' })
    expect(dispatch.ui.set).toHaveBeenCalledWith({ successMessage: expect.any(String) })
  })
})
