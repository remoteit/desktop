import { describe, it, expect, vi } from 'vitest'

/* What is a run's alone (accountScope ACCOUNT_STATE perRun) — the lists' reads in flight, and the state of lists whose
   rows are not stored (models/lists) — is neither stored nor restored: a read stored as the app closed mid-read would
   never end, and a list stored read without its rows would never be read again. */

vi.mock('../services/browser', () => ({ default: {}, getLocalStorage: vi.fn(), setLocalStorage: vi.fn() }))

import { readsTransform } from '../store'
import { PERSISTED_MODELS } from './persistedModels'
import { ACCOUNT_STATE, PER_RUN_MODELS } from './accountScope'

describe('a run’s own state across a reload', () => {
  it('the lists keep their reads, and the state of lists whose rows are not stored, to the run, and are stored otherwise', () => {
    expect(PER_RUN_MODELS).toEqual(['lists'])
    expect(PERSISTED_MODELS).toContain('lists')
    expect(ACCOUNT_STATE.lists.perRun).toEqual(['reading', 'run', 'voids', 'accounts'])
  })

  it('reads in flight and the state of lists not stored are neither stored nor restored, and the rest is kept', () => {
    const slice = {
      entries: { devices: { A: { loaded: true, stale: false, from: 50 } } },
      run: {
        partnerStats: { A: { loaded: true, stale: false, from: 0 } },
        detail: { 'A/d': { loaded: true, stale: false, from: 0 } },
      },
      reading: { 'devices A': { gen: '0.0', reads: 1, more: 0 } },
      voids: { 'devices A': 2 },
      accounts: { A: 1 },
    }
    for (const direction of ['in', 'out'] as const) {
      const kept = (readsTransform as any)[direction](slice, 'lists', {})
      expect(kept).toEqual({ entries: slice.entries, run: {}, reading: {}, voids: {}, accounts: {} })
    }
  })

  it('a slice an older build stored without them loads with empty ones', () => {
    const restored = (readsTransform as any).out({ entries: {} }, 'lists', {})
    expect(restored).toEqual({ entries: {}, run: {}, reading: {}, voids: {}, accounts: {} })
  })
})
