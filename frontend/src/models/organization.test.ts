import { describe, it, expect, vi } from 'vitest'

const { graphQLFetchOrganizations, graphQLFetchGuests, graphQLSetOrganization, selectOrganization } = vi.hoisted(
  () => ({
    graphQLFetchOrganizations: vi.fn(),
    graphQLFetchGuests: vi.fn(),
    graphQLSetOrganization: vi.fn(),
    selectOrganization: vi.fn(),
  })
)
vi.mock('../services/graphQLRequest', () => ({
  graphQLFetchOrganizations,
  graphQLFetchGuests,
  graphQLGetResellerReportUrl: vi.fn(),
}))
vi.mock('../services/graphQLMutation', () => ({ graphQLSetOrganization }))
vi.mock('../hooks/useDeviceSessions', () => ({ selectDeviceSessionsSetting: () => false }))
vi.mock('./accounts', () => ({ getAccountIds: () => ['me', 'org-a', 'org-b'] }))
vi.mock('../selectors/organizations', () => ({ selectOrganization, selectOrganizationReseller: vi.fn() }))
vi.mock('../i18n', () => ({ default: { t: (k: string) => k } }))

import organization from './organization'
import { forgetAccounts } from './accountScope'
import { heldCalls } from '../test/heldCalls'

// Signed in as 'me', looking at org-a.
const signedIn = { auth: { user: { id: 'me' } }, accounts: { activeId: 'org-a', membership: [] } }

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

    await effects.fetch(undefined, signedIn)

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

/* Two syncs overlap (a reconnect's beside one still out): each reads the organizations, and the older answer may come
   last. */
describe('organization reads side by side', () => {
  const effects = () => {
    const dispatch: any = { organization: { set: vi.fn(), setAccounts: vi.fn(), setActive: vi.fn() } }
    const fx = (organization as any).effects(dispatch)
    dispatch.organization.parse = (params: any) => fx.parse(params)
    return { dispatch, fx }
  }
  const named = (name: string) => ({
    data: { data: { login: { _1: { organization: { id: 'org-a', name, members: [], roles: [] } } } } },
  })
  const guests = (email: string) => ({
    data: { data: { login: { account: { guest: [{ user: { id: 'g', email }, devices: [], networks: [] }] } } } },
  })
  const written = (dispatch: any) =>
    dispatch.organization.setAccounts.mock.calls.map(([accounts]: any) => accounts['org-a']?.name)

  it('the newest read of an organization stands: an older one answering after it does not overwrite it', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const answer = heldCalls(graphQLFetchOrganizations)
    const { dispatch, fx } = effects()
    const older = fx.fetch(undefined, signedIn)
    const newer = fx.fetch(undefined, signedIn)
    answer(1, named('Newer'))
    await newer
    answer(0, named('Older'))
    await older
    expect(written(dispatch).filter(Boolean)).toEqual(['Newer'])
  })

  it('an older answer coming first lands, and stands where a newer read failed for that organization', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const answer = heldCalls(graphQLFetchOrganizations)
    const { dispatch, fx } = effects()
    const older = fx.fetch(undefined, signedIn)
    const newer = fx.fetch(undefined, signedIn)
    answer(0, named('Older'))
    await older
    answer(1, { data: { data: { login: { _1: null } }, errors: [{ message: 'failed' }] } })
    await newer
    expect(written(dispatch).filter(Boolean)).toEqual(['Older'])
    expect(dispatch.organization.set).toHaveBeenCalledWith({ initialized: true })
  })

  it('a newer read that failed for an organization takes nothing from an older answer coming after it', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const answer = heldCalls(graphQLFetchOrganizations)
    const { dispatch, fx } = effects()
    const older = fx.fetch(undefined, signedIn)
    const newer = fx.fetch(undefined, signedIn)
    answer(1, { data: { data: { login: { _1: null } }, errors: [{ message: 'failed' }] } })
    await newer
    answer(0, named('Older'))
    await older
    expect(written(dispatch).filter(Boolean)).toEqual(['Older'])
  })

  it('an organization forgotten while it is read gets nothing of the answer', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const answer = heldCalls(graphQLFetchOrganizations)
    const { dispatch, fx } = effects()
    const read = fx.fetch(undefined, signedIn)
    forgetAccounts(['org-a'])
    answer(0, named('Gone'))
    await read
    expect(written(dispatch).filter(Boolean)).toEqual([])
  })

  it("the newest read of an account's guests stands", async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const answer = heldCalls(graphQLFetchGuests)
    const { dispatch, fx } = effects()
    const older = fx.fetchGuests('org-a')
    const newer = fx.fetchGuests('org-a')
    answer(1, guests('newer@example.test'))
    await newer
    answer(0, guests('older@example.test'))
    await older
    expect(dispatch.organization.setActive.mock.calls.map(([set]: any) => set.guests[0].email)).toEqual([
      'newer@example.test',
    ])
  })
})
