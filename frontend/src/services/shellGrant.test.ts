import { beforeEach, describe, expect, it, vi } from 'vitest'

// The one round that renews the app's sign-in, whichever notice asked: busy together, one outcome; and what the old
// grant was refused read again once the shell says the sign-in is current, however that came about.

const { renew, core, shell } = vi.hoisted(() => ({
  renew: vi.fn(),
  core: vi.fn(),
  shell: { stale: false, sub: 'sub-person' as string | undefined, changed: () => {} },
}))
vi.mock('./oidc', () => ({
  oidcRenewShellGrant: renew,
  oidcShellGrantStale: () => shell.stale,
  oidcClaims: () => (shell.sub ? { sub: shell.sub } : undefined),
  oidcShellSubscribe: (listener: () => void) => ((shell.changed = listener), () => {}),
}))
vi.mock('./CloudSync', () => ({ default: { core } }))

async function load(stale = true) {
  vi.resetModules()
  Object.assign(shell, { stale, sub: 'sub-person' })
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
    expect(grant.shellRenewal()).toEqual({ renewing: true })
    await grant.renewShellGrant()
    expect(renew).toHaveBeenCalledTimes(1)
    answer('renewed')
    await first
    expect(grant.shellRenewal()).toEqual({ renewing: false, problem: undefined })
    expect(told).toHaveBeenCalledTimes(2)
  })

  it('says why nothing changed — left as it was, or a failure — and nothing of a cancel', async () => {
    const grant = await load()
    renew.mockResolvedValue('unchanged')
    await grant.renewShellGrant()
    expect(grant.shellRenewal().problem).toBe('unchanged')
    renew.mockResolvedValue('cancelled')
    await grant.renewShellGrant()
    expect(grant.shellRenewal().problem).toBeUndefined()
    for (const outcome of ['busy', 'failed']) {
      renew.mockResolvedValue(outcome)
      await grant.renewShellGrant()
      expect(grant.shellRenewal().problem).toBe(outcome)
    }
    // The next round starts clean.
    renew.mockResolvedValue('renewed')
    await grant.renewShellGrant()
    expect(grant.shellRenewal().problem).toBeUndefined()
    expect(core).not.toHaveBeenCalled() // the shell has not said the sign-in is current
  })
})

describe('the sign-in current again', () => {
  it('reads the account again once, whoever asked for the renewal', async () => {
    await load()
    shell.changed() // still stale: the accounts read again for another reason
    expect(core).not.toHaveBeenCalled()
    shell.stale = false
    shell.changed()
    expect(core).toHaveBeenCalledTimes(1)
    shell.changed()
    expect(core).toHaveBeenCalledTimes(1)
  })

  it('hears it stale after the page booted, too', async () => {
    await load(false)
    shell.stale = true
    shell.changed()
    shell.stale = false
    shell.changed()
    expect(core).toHaveBeenCalledTimes(1)
  })

  it('reads nothing for a sign-in that ended or became another person’s instead, or one that was never stale', async () => {
    await load()
    Object.assign(shell, { stale: false, sub: undefined })
    shell.changed()
    await load()
    Object.assign(shell, { stale: false, sub: 'sub-other' }) // switched: the page reloads as them
    shell.changed()
    await load(false)
    shell.changed()
    expect(core).not.toHaveBeenCalled()
  })
})
