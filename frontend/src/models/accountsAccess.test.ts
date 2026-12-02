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

const URL = 'https://login.test/upgrade?sid=s1&need=sso%3Aorg_1'
const NEED = { code: 'SSO_REQUIRED', accountId: 'ACME', url: URL }

let state: any
let dispatch: any
const effects = () => (accounts as any).effects(dispatch)

beforeEach(() => {
  state = { accounts: { activeId: 'USER', membership: [] }, auth: { user: { id: 'USER' } }, user: { id: 'USER' } }
  dispatch = {
    accounts: { set: vi.fn(), select: vi.fn(), reopen: vi.fn() },
    organization: { fetch: vi.fn() },
  }
  request.mockReset()
  cloudSync.all.mockReset()
})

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
    expect(dispatch.accounts.set).toHaveBeenCalledWith({
      locks: {
        ACME: { code: 'SSO_REQUIRED', accountId: 'ACME', account: 'evan@acme.test', url: URL },
        BETA: { code: 'STEP_UP_REQUIRED', accountId: 'BETA', account: 'e@p.test', url: URL },
      },
    })
  })

  it('changes nothing from an API without it, or a failed read', async () => {
    request.mockResolvedValueOnce('ERROR').mockResolvedValueOnce({ data: { data: { login: {} } } })
    await effects().fetchAccess(undefined, state)
    await effects().fetchAccess(undefined, state)
    expect(dispatch.accounts.set).not.toHaveBeenCalled()
  })

  it('reads again each account let in since, however it was let in', async () => {
    state.accounts.locks = { ACME: NEED, BETA: { ...NEED, accountId: 'BETA' } }
    request.mockResolvedValue({
      data: { data: { login: { access: [{ organizationId: 'BETA', status: 'sso_required', url: URL }] } } },
    })
    await effects().fetchAccess(undefined, state)
    expect(dispatch.accounts.reopen).toHaveBeenCalledTimes(1)
    expect(dispatch.accounts.reopen).toHaveBeenCalledWith('ACME')
    // A read made before is not one made since.
    expect(dispatch.accounts.set).toHaveBeenCalledWith({ locks: { BETA: expect.any(Object) }, letIn: 1 })
  })
})

describe('lock', () => {
  it('adds to the locks known', async () => {
    state.accounts.locks = { BETA: { ...NEED, accountId: 'BETA' } }
    await effects().lock([NEED], state)
    expect(dispatch.accounts.set).toHaveBeenCalledWith({ locks: { BETA: { ...NEED, accountId: 'BETA' }, ACME: NEED } })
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
    expect(cloudSync.all).toHaveBeenCalled()
  })

  it('reads the organizations again where it is not', async () => {
    await effects().reopen('ACME', state)
    expect(cloudSync.all).not.toHaveBeenCalled()
    expect(dispatch.organization.fetch).toHaveBeenCalled()
  })
})
