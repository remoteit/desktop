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
  it('an account with no cache yet starts without one — the one a bundle before kept is not read', async () => {
    const store = memory({ [SHARED_CACHE]: 'shared' })
    const cache = accountCacheStorage(store, () => 'app:k2')
    expect(await cache.getItem(SHARED_CACHE)).toBeNull()
    await cache.setItem(SHARED_CACHE, 'mine')
    expect(store.items.get('persist:app:k2')).toBe('mine')
    expect(store.items.get(SHARED_CACHE)).toBe('shared')
  })

  it('answers the store’s one key with the account’s own cache, read and write', async () => {
    const store = memory({ 'persist:app:k1': 'mine', [SHARED_CACHE]: 'shared' })
    const cache = accountCacheStorage(store, () => 'app:k1')
    expect(await cache.getItem(SHARED_CACHE)).toBe('mine')
    await cache.setItem(SHARED_CACHE, 'newer')
    expect(store.items.get('persist:app:k1')).toBe('newer')
    expect(store.items.get(SHARED_CACHE)).toBe('shared')
    await cache.removeItem(SHARED_CACHE)
    expect(store.items.has('persist:app:k1')).toBe(false)
    expect(store.items.get(SHARED_CACHE)).toBe('shared')
  })

  it('a page with no account reads and writes the shared cache as it always did', async () => {
    const store = memory({ [SHARED_CACHE]: 'shared' })
    const cache = accountCacheStorage(store, () => 'app')
    expect(await cache.getItem(SHARED_CACHE)).toBe('shared')
    await cache.setItem(SHARED_CACHE, 'x')
    expect(store.items.get(SHARED_CACHE)).toBe('x')
  })

  it('asks which account only once the read is under way, and only once', async () => {
    let asked = 0
    const cache = accountCacheStorage(memory(), () => {
      asked++
      return 'app:k3'
    })
    const reading = cache.getItem(SHARED_CACHE)
    expect(asked).toBe(0)
    await reading
    await cache.setItem(SHARED_CACHE, 'x')
    expect(asked).toBe(1)
  })
})

describe('accountCacheStorage on a boot that completes a sign-in', () => {
  it('chooses the account’s cache only once its account is known', async () => {
    let known = () => {}
    const ready = new Promise<boolean>(resolve => (known = () => resolve(true)))
    let account = 'app'
    const store = memory({ 'persist:app:k9': 'mine' })
    const reading = accountCacheStorage(
      store,
      () => account,
      () => ready
    ).getItem(SHARED_CACHE)
    account = 'app:k9'
    known()
    expect(await reading).toBe('mine')
  })
})

describe('accountCacheStorage when the sign-in’s account is not known in time', () => {
  it('keeps no cache at all: nothing read, nothing written under another account’s key', async () => {
    const store = memory({ 'persist:app:old': 'old account', [SHARED_CACHE]: 'shared' })
    const cache = accountCacheStorage(
      store,
      () => 'app:old',
      () => Promise.resolve(false)
    )
    expect(await cache.getItem(SHARED_CACHE)).toBeNull()
    await cache.setItem(SHARED_CACHE, 'new account')
    expect(store.items.get('persist:app:old')).toBe('old account')
    expect(store.items.get(SHARED_CACHE)).toBe('shared')
  })
})

describe('accountCacheStorage once the tab’s account is gone', () => {
  it('writes nothing more, a write already queued included, and removes what is kept', async () => {
    const store = memory({ 'persist:app:k1': 'before sign-out' })
    const cache = accountCacheStorage(store, () => 'app:k1')
    const queued = cache.setItem(SHARED_CACHE, 'written back') // a write on its way as the account goes
    await cache.close()
    await queued
    await cache.setItem(SHARED_CACHE, 'later')
    expect(store.items.has('persist:app:k1')).toBe(false)
  })
})
