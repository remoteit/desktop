import { beforeEach, describe, expect, it, vi } from 'vitest'

// The one round that renews the app's sign-in, whichever notice asked: busy together, one outcome, and what the old
// grant was refused read again once it is replaced.

const { renew, core } = vi.hoisted(() => ({ renew: vi.fn(), core: vi.fn() }))
vi.mock('./oidc', () => ({ oidcRenewShellGrant: renew }))
vi.mock('./CloudSync', () => ({ default: { core } }))

async function load() {
  vi.resetModules()
  return await import('./shellGrant')
}

beforeEach(() => {
  renew.mockReset()
  core.mockReset().mockResolvedValue('account')
})

describe('renewShellGrant', () => {
  it('is busy while the round runs, and opens no second one', async () => {
    const grant = await load()
    let answer: (outcome: string) => void = () => {}
    renew.mockReturnValue(new Promise(resolve => (answer = resolve)))
    const told = vi.fn()
    grant.subscribeShellRenewal(told)
    const first = grant.renewShellGrant()
    expect(grant.shellRenewal()).toMatchObject({ renewing: true, renewals: 0 })
    await grant.renewShellGrant()
    expect(renew).toHaveBeenCalledTimes(1)
    answer('renewed')
    await first
    expect(grant.shellRenewal()).toEqual({ renewing: false, problem: undefined, renewals: 1 })
    expect(told).toHaveBeenCalledTimes(2)
  })

  it('reads the account again once the grant is replaced, and only then', async () => {
    const grant = await load()
    renew.mockResolvedValue('renewed')
    await grant.renewShellGrant()
    expect(core).toHaveBeenCalledTimes(1)
    for (const outcome of ['other', 'cancelled', 'failed']) {
      renew.mockResolvedValue(outcome)
      await grant.renewShellGrant()
    }
    expect(core).toHaveBeenCalledTimes(1)
    expect(grant.shellRenewal().renewals).toBe(1)
  })

  it('says why nothing changed — another account, or a failure — and nothing of a cancel', async () => {
    const grant = await load()
    renew.mockResolvedValue('other')
    await grant.renewShellGrant()
    expect(grant.shellRenewal().problem).toBe('other')
    renew.mockResolvedValue('cancelled')
    await grant.renewShellGrant()
    expect(grant.shellRenewal().problem).toBeUndefined()
    renew.mockResolvedValue('failed')
    await grant.renewShellGrant()
    expect(grant.shellRenewal().problem).toBe('failed')
    // The next round starts clean.
    renew.mockResolvedValue('renewed')
    await grant.renewShellGrant()
    expect(grant.shellRenewal().problem).toBeUndefined()
  })
})
