import { describe, it, expect } from 'vitest'
import { EVERY_ACCOUNT, forgetAccounts, newestReads, readSignedIn } from './accountScope'

/* Each read asks, where it writes, whether it may: so an older answer coming first lands, and an older one coming after a
   newer one has landed does not. */
describe('newestReads', () => {
  it('an answer lands unless a read of the same thing started after it has landed', () => {
    const reads = newestReads()
    const older = reads('org-a')
    const newer = reads('org-a')
    const other = reads('org-b')
    expect(older()).toBe(true)
    expect(newer()).toBe(true)
    expect(older()).toBe(false)
    expect(other()).toBe(true)
  })

  it('a newer read still out, or never written, takes nothing from an older answer', () => {
    const reads = newestReads()
    const older = reads('org-a')
    reads('org-a')
    expect(older()).toBe(true)
  })

  it('an account forgotten since the read started gets nothing', () => {
    const reads = newestReads()
    const read = reads('org-a')
    forgetAccounts(['org-a'])
    expect(read()).toBe(false)
  })

  it("the person's own reads end with the sign-out, not with one account forgotten", () => {
    const reads = newestReads(readSignedIn)
    const read = reads('me')
    forgetAccounts(['me'])
    expect(read()).toBe(true)
    forgetAccounts(EVERY_ACCOUNT)
    expect(read()).toBe(false)
  })

  it('what is no account is voided by no forgetting', () => {
    const reads = newestReads(null)
    const read = reads('')
    forgetAccounts(EVERY_ACCOUNT)
    expect(read()).toBe(true)
  })
})
