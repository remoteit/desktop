import { describe, it, expect, vi } from 'vitest'

/* Reads in flight (accountScope's `reading` counts) are this run's alone: a count stored as the app closed mid-read
   would never be counted down, and its account would show as reading for good — jobs.loadMore refusing. The store
   neither writes them nor restores them, for every persisted model that keeps one. */

vi.mock('../services/browser', () => ({ default: {}, getLocalStorage: vi.fn(), setLocalStorage: vi.fn() }))

import { readsTransform } from '../store'
import { models } from './index'
import { PERSISTED_MODELS } from './persistedModels'
import { PER_RUN_MODELS, countRead } from './accountScope'

const counted = PERSISTED_MODELS.filter(name => 'reading' in ((models as any)[name].state || {}))

describe('reads in flight across a reload', () => {
  it('every persisted model that counts reads says so (accountScope ACCOUNT_STATE perRun)', () => {
    expect(counted.length).toBeGreaterThan(0)
    for (const name of counted) expect(PER_RUN_MODELS).toContain(name)
  })

  it.each(counted)('%s: a count is neither stored nor restored, and the rest is kept', name => {
    const slice = { ...(models as any)[name].state, reading: { A: 1, B: 2 }, marker: 'kept' }
    const stored = (readsTransform as any).in(slice, name, {})
    expect(stored.reading).toEqual({})
    expect(stored.marker).toBe('kept')
    // A build before this one stored the counts: they go as the state loads.
    const restored = (readsTransform as any).out(slice, name, {})
    expect(restored.reading).toEqual({})
    expect(restored.marker).toBe('kept')
  })

  it.each(counted)('%s: a slice an older build stored, with no count, loads with an empty one to count into', name => {
    const { reading, ...older } = { ...(models as any)[name].state, marker: 'kept' }
    const restored = (readsTransform as any).out(older, name, {})
    expect(restored.reading).toEqual({})
    expect(restored.marker).toBe('kept')
    expect(() => countRead(restored, { accountId: 'A', step: 1 })).not.toThrow()
    expect(restored.reading).toEqual({ A: 1 })
  })

})
