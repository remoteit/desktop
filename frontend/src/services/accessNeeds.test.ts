import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { state, dispatch, oidc } = vi.hoisted(() => {
  const state = { accounts: { locks: {} as ILookup<any> } }
  return {
    state,
    dispatch: { accounts: { lock: vi.fn(), fetchAccess: vi.fn(), reopen: vi.fn() } },
    oidc: {
      invalidateOidcToken: vi.fn(),
      oidcOpenUpgrade: vi.fn(),
      oidcUpgradeURL: (url?: string) =>
        typeof url === 'string' && url.startsWith('https://login.test/upgrade') ? url : undefined,
    },
  }
})
vi.mock('../store', () => ({ store: { getState: () => state, dispatch } }))
vi.mock('./oidc', () => oidc)

import {
  accessNeedsOf,
  continueUpgrade,
  onlyAccessNeeds,
  restAccessNeed,
  stopWatchingUpgrade,
  upgraded,
} from './accessNeeds'

const URL = 'https://login.test/upgrade?sid=s1&need=sso%3Aorg_1&account=evan%40acme.test'
const NEED = { code: 'SSO_REQUIRED' as const, accountId: 'ACME', url: URL }

beforeEach(() => {
  state.accounts.locks = { ACME: NEED }
  vi.clearAllMocks()
  dispatch.accounts.fetchAccess.mockReset()
})
afterEach(() => stopWatchingUpgrade())

describe('what a refusal says', () => {
  it('reads GraphQL errors’ extensions', () => {
    const errors = [
      {
        message: 'x',
        extensions: { code: 'SSO_REQUIRED', accountId: 'ACME', need: 'sso:org_1', account: 'e@a.test', url: URL },
      },
      { message: 'y', extensions: { code: 'STEP_UP_REQUIRED', accountId: 'BETA', url: URL } },
      { message: 'z', extensions: { code: 'NO_ACCESS' } },
      { message: 'no account', extensions: { code: 'SSO_REQUIRED', url: URL } },
    ]
    expect(accessNeedsOf(errors)).toEqual([
      { code: 'SSO_REQUIRED', accountId: 'ACME', need: 'sso:org_1', account: 'e@a.test', url: URL },
      { code: 'STEP_UP_REQUIRED', accountId: 'BETA', need: undefined, account: undefined, url: URL },
    ])
    expect(onlyAccessNeeds(errors)).toBe(false)
    expect(onlyAccessNeeds(errors.slice(0, 2))).toBe(true)
    expect(onlyAccessNeeds([])).toBe(false)
  })

  it('reads a REST 403, and nothing else', () => {
    const body = { error: 'sso_required', account_id: 'ACME', need: 'sso:org_1', account: 'e@a.test', url: URL }
    expect(restAccessNeed(403, body)).toEqual({
      code: 'SSO_REQUIRED',
      accountId: 'ACME',
      need: 'sso:org_1',
      account: 'e@a.test',
      url: URL,
    })
    expect(restAccessNeed(401, body)).toBeUndefined()
    expect(restAccessNeed(403, { ...body, error: 'forbidden' })).toBeUndefined()
    expect(restAccessNeed(403, { ...body, url: 'https://evil.test/upgrade' })).toBeUndefined()
    expect(restAccessNeed(403, 'nope')).toBeUndefined()
  })
})

describe('the upgrade', () => {
  it('read again at once where the shell says the person is back', async () => {
    oidc.oidcOpenUpgrade.mockResolvedValue('returned')
    dispatch.accounts.fetchAccess.mockImplementation(async () => (state.accounts.locks = {}))
    expect(await continueUpgrade(NEED)).toBe(true)
    expect(oidc.oidcOpenUpgrade).toHaveBeenCalledWith(URL)
    expect(oidc.invalidateOidcToken).toHaveBeenCalled()
    expect(dispatch.accounts.fetchAccess).toHaveBeenCalledTimes(1)
  })

  it('opened elsewhere, looked for when the page is looked at again, until it is open', async () => {
    oidc.oidcOpenUpgrade.mockResolvedValue('opened')
    expect(await continueUpgrade(NEED)).toBe(true)
    expect(dispatch.accounts.fetchAccess).not.toHaveBeenCalled()
    // Back too soon: still locked, and still looked for.
    window.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(dispatch.accounts.fetchAccess).toHaveBeenCalledTimes(1))
    await new Promise(resolve => setTimeout(resolve, 0))
    dispatch.accounts.fetchAccess.mockImplementation(async () => (state.accounts.locks = {}))
    window.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(dispatch.accounts.fetchAccess).toHaveBeenCalledTimes(2))
    await new Promise(resolve => setTimeout(resolve, 0))
    // Done: no more looking.
    window.dispatchEvent(new Event('focus'))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(dispatch.accounts.fetchAccess).toHaveBeenCalledTimes(2)
  })

  it('what waited on it is asked instead, with a new token, and one look at a time', async () => {
    oidc.oidcOpenUpgrade.mockResolvedValue('opened')
    let finish: (done: boolean) => void = () => {}
    const done = vi.fn(() => new Promise<boolean>(resolve => (finish = resolve)))
    expect(await continueUpgrade(NEED, done)).toBe(true)
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(done).toHaveBeenCalledTimes(1)
    expect(oidc.invalidateOidcToken).toHaveBeenCalled()
    expect(dispatch.accounts.fetchAccess).not.toHaveBeenCalled()
    finish(true)
    await new Promise(resolve => setTimeout(resolve, 0))
    window.dispatchEvent(new Event('focus'))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('nothing opened: nothing looked for', async () => {
    oidc.oidcOpenUpgrade.mockResolvedValue(false)
    expect(await continueUpgrade(NEED)).toBe(false)
    window.dispatchEvent(new Event('focus'))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(dispatch.accounts.fetchAccess).not.toHaveBeenCalled()
  })

  it('an account still locked is not let in', async () => {
    expect(await upgraded('ACME')).toBe(false)
  })
})
