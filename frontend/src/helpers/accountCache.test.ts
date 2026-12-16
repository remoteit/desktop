import { describe, it, expect } from 'vitest'
import { accountCacheStorage, SHARED_CACHE } from './accountCache'

const memory = (initial: Record<string, unknown> = {}) => {
  const items = new Map(Object.entries(initial))
  return {
    items,
    getItem: async (key: string) => items.get(key) ?? null,
    setItem: async (key: string, value: unknown) => void items.set(key, value),
    removeItem: async (key: string) => void items.delete(key),
  }
}

describe('accountCacheStorage', () => {
  it('reads and writes the account’s own cache', async () => {
    const store = memory({ 'persist:app:k1': 'mine', [SHARED_CACHE]: 'shared' })
    const cache = accountCacheStorage(store, 'app:k1')
    expect(await cache.getItem('persist:app:k1')).toBe('mine')
    await cache.setItem('persist:app:k1', 'newer')
    expect(store.items.get('persist:app:k1')).toBe('newer')
    expect(store.items.get(SHARED_CACHE)).toBe('shared')
  })

  it('an account with no cache yet starts from the one kept before, and writes only its own', async () => {
    const store = memory({ [SHARED_CACHE]: 'shared' })
    const cache = accountCacheStorage(store, 'app:k2')
    expect(await cache.getItem('persist:app:k2')).toBe('shared')
    await cache.setItem('persist:app:k2', 'mine')
    expect(store.items.get(SHARED_CACHE)).toBe('shared')
    expect(await cache.getItem('persist:app:k2')).toBe('mine')
  })

  it('a page with no account reads the shared cache as it always did', async () => {
    const cache = accountCacheStorage(memory({ [SHARED_CACHE]: 'shared' }), 'app')
    expect(await cache.getItem(SHARED_CACHE)).toBe('shared')
  })
})
