import { describe, expect, it } from 'vitest'
import { withoutSecondaryRows } from './secondaryRows'

describe('stored rows of another sign-in', () => {
  it('are dropped as stored state loads: the top level, all and accounts', () => {
    expect(withoutSecondaryRows({ acct1: { all: [1] }, 'acct2~sub9': { all: [2] }, initialized: true })).toEqual({
      acct1: { all: [1] },
      initialized: true,
    })
    expect(withoutSecondaryRows({ all: { a: [1], 'b~s': [2] }, accounts: { a: 1, 'a~s': 2 }, other: 'x' })).toEqual({
      all: { a: [1] },
      accounts: { a: 1 },
      other: 'x',
    })
  })

  it('drops saved connections another sign-in kept, and leaves one record a service', () => {
    const all = [
      { id: 'svc-1', name: 'mine' },
      { id: 'svc-1', name: 'theirs', sub: 'sub9' },
      { id: 'svc-2', sub: '' },
      { id: 'svc-2', name: 'dup' },
    ]
    expect(withoutSecondaryRows({ all }, 'connections')).toEqual({ all: [{ id: 'svc-1', name: 'mine' }, { id: 'svc-2', sub: '' }] })
  })

  it('leaves lists and anything not a lookup as it is', () => {
    expect(withoutSecondaryRows({ all: [{ id: 'x~y' }] })).toEqual({ all: [{ id: 'x~y' }] })
    expect(withoutSecondaryRows(undefined)).toBeUndefined()
  })
})
