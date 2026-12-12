import { describe, it, expect } from 'vitest'
import { EVERY_ACCOUNT, forgetAccounts, newestReads, readSignedIn } from './accountScope'
import { latestWins } from '../helpers/latestWins'

describe('latestWins', () => {
  it('the newest ticket taken for a key is current; one taken for another key leaves it so', () => {
    const tickets = latestWins()
    const older = tickets.take('A')
    const other = tickets.take('B')
    expect([older(), other()]).toEqual([true, true])
    const newer = tickets.take('A')
    expect([older(), newer(), other()]).toEqual([false, true, true])
  })

  it('invalidated, every ticket out is retired, and one taken after is current', () => {
    const tickets = latestWins()
    const a = tickets.take('A')
    const none = tickets.take()
    tickets.invalidate()
    expect([a(), none()]).toEqual([false, false])
    expect(tickets.take('A')()).toBe(true)
  })
})

describe('newestReads', () => {
  it("a read is current while it is the newest of its account's, and the account was not forgotten since", () => {
    const reads = newestReads()
    const older = reads('org-a')
    const b = reads('org-b')
    const newer = reads('org-a')
    expect([older(), newer(), b()]).toEqual([false, true, true])
    forgetAccounts(['org-a'])
    expect([newer(), b()]).toEqual([false, true])
  })

  it("the person's own reads end with the sign-out, not with one account forgotten", () => {
    const reads = newestReads(readSignedIn)
    const read = reads('me')
    forgetAccounts(['me'])
    expect(read()).toBe(true)
    forgetAccounts(EVERY_ACCOUNT)
    expect(read()).toBe(false)
  })
})
