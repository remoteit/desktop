import { describe, it, expect, vi } from 'vitest'

/* Reads in flight (accountScope's `reading` counts) are this run's alone: a count stored as the app closed mid-read
   would never be counted down, and its account would show as reading for good — jobs.loadMore refusing. The store
   neither writes them nor restores them, for every persisted model that keeps one. */

vi.mock('../services/browser', () => ({ default: {}, getLocalStorage: vi.fn(), setLocalStorage: vi.fn() }))

import { readsTransform } from '../store'
import { models } from './index'
import { PERSISTED_MODELS } from './persistedModels'
import { withoutReads } from './accountScope'

const counted = PERSISTED_MODELS.filter(name => 'reading' in ((models as any)[name].state || {}))

describe('reads in flight across a reload', () => {
  it('the persisted models that count reads are the ones expected', () => {
    expect([...counted].sort()).toEqual(['files', 'jobs', 'networks'])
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

  it('a slice with no reads is passed through as it is', () => {
    const user = { id: 'ME' }
    expect(withoutReads(user)).toBe(user)
    expect(withoutReads(undefined)).toBeUndefined()
  })
})
