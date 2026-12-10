import { describe, it, expect, vi } from 'vitest'

/* One mechanism forgets an account (accountScope): every slice of the store kept by account, and every cache beside it
   registered with accountCache; and a read made before lands nowhere. */

vi.mock('../services/browser', () => ({ default: {}, getLocalStorage: vi.fn(), setLocalStorage: vi.fn() }))

import { models } from './index'
import { ROW_KEYED_MODELS } from '../helpers/secondaryRows'
import {
  ACCOUNT_STATE,
  EVERY_ACCOUNT,
  FORGET_ACCOUNTS,
  accountCache,
  accountGeneration,
  forgetAccounts,
  forgetSlice,
  readFor,
  readSince,
} from './accountScope'

describe('the store’s slices kept by account', () => {
  // Connection records are this machine's, one a service, kept whichever account is in use.
  const keyedElsewhere = ['connections']

  it('every model whose stored state is kept by account is one the table names', () => {
    for (const name of ROW_KEYED_MODELS.filter(name => !keyedElsewhere.includes(name)))
      expect(Object.keys(ACCOUNT_STATE)).toContain(name)
  })

  it.each(Object.keys(ACCOUNT_STATE))('%s forgets with the rest: its reducer of the one action', name => {
    expect(typeof (models as any)[name].reducers[FORGET_ACCOUNTS]).toBe('function')
  })

  it.each(Object.entries(ACCOUNT_STATE).filter(([, keyed]) => keyed.lookups.length))(
    '%s: the forgotten account’s data goes from each lookup, the others’ stays',
    (name, keyed) => {
      let slice: any = { ...(models as any)[name].state, marker: 'kept' }
      for (const path of keyed.lookups) {
        const filled = { A: ['a'], B: ['b'] }
        slice = path ? { ...slice, [path]: filled } : { ...slice, ...filled }
      }
      const forgotten = (models as any)[name].reducers[FORGET_ACCOUNTS](slice, ['A'])
      for (const path of keyed.lookups) {
        const lookup = path ? forgotten[path] : forgotten
        expect(lookup.A).toBeUndefined()
        expect(lookup.B).toEqual(['b'])
      }
      expect(forgotten.marker).toBe('kept')
    }
  )

  it('devices: those of saved connections, kept by no account, go with any forgetting (read again after)', () => {
    const slice = { A: { all: [] }, B: { all: [] }, connections: { all: [] } }
    expect(Object.keys(forgetSlice('devices', slice, ['A']))).toEqual(['B'])
  })

  it('sessions: those of the forgotten account go', () => {
    const held = (id: string, accountId: string) => ({ id, target: { accountId } })
    const slice = { all: [held('a', 'A'), held('b', 'B')] }
    expect(forgetSlice('sessions', slice, ['A']).all.map(s => s.id)).toEqual(['b'])
    expect(forgetSlice('sessions', slice, EVERY_ACCOUNT).all).toEqual([])
  })

  it('a read in flight is counted through it: counted over by the read itself', () => {
    const slice = { ...(models as any).files.state, reading: { A: 1 } }
    expect(forgetSlice('files', slice, ['A']).reading).toEqual({ A: 1 })
  })
})

describe('the caches beside the store', () => {
  it('each registered one is told of every forgetting, until it is taken off', () => {
    const told: unknown[] = []
    const off = accountCache(forgotten => told.push(forgotten))
    forgetAccounts(['A'])
    forgetAccounts([])
    forgetAccounts(EVERY_ACCOUNT)
    off()
    forgetAccounts(['B'])
    expect(told).toEqual([['A'], EVERY_ACCOUNT])
  })

  it('a read of an account lands only if that account was not forgotten since — by itself or with every one', () => {
    const ofA = readFor('A')
    const ofB = readFor('B')
    const before = accountGeneration('A')
    forgetAccounts(['A'])
    expect(ofA()).toBe(false)
    expect(ofB()).toBe(true)
    expect(accountGeneration('A')).not.toBe(before)
    const again = readFor('B')
    forgetAccounts(EVERY_ACCOUNT)
    expect(again()).toBe(false)
  })

  it('a read of what is not kept by account (a device’s) lands only if no account was forgotten since', () => {
    const current = readSince()
    expect(current()).toBe(true)
    forgetAccounts(['ANY'])
    expect(current()).toBe(false)
  })
})
