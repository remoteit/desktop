/* ONE CACHE PER ACCOUNT (store.ts): the persisted app state of a tab's account is kept under 'app:<the account's key>',
   so tabs on two accounts each keep their own and a reload starts from its own account's state. The one 'app' cache a
   bundle before this one kept is not read: an account's first boot here starts without one, as a first sign-in does.

   The store asks for 'persist:app' as it always did; this storage answers it with the account's cache. Which account
   is decided at the first read, never while the modules are still loading: the store is made during that, and the
   account comes from services/oidc, which is not ready to be asked until every module is (main.tsx binds the tab
   first). An async function's body runs at its call up to its first await, so the read waits a turn before asking. */
type Storage = {
  getItem: (key: string) => Promise<unknown>
  setItem: (key: string, value: any) => Promise<unknown>
  removeItem: (key: string) => Promise<unknown>
}

export const SHARED_CACHE = 'persist:app'
/** How long a boot that completes a sign-in waits for its account before choosing a cache (services/oidc tabReady). Here,
 *  not in services/oidc, because the store reads it while the modules load. */
export const TAB_READY_MS = 30_000

/** `ready`: resolves once the tab's account is known — on a boot that completes a sign-in, when the exchange is in —
 *  true; false when the wait ran out first: that page then keeps no cache at all, rather than one that may be another
 *  account's. */
/** `close()`: the tab's account is gone from this browser — nothing more of it is written, a write already queued
 *  included, and what is kept of it is removed (store.ts). */
export function accountCacheStorage(
  storage: Storage,
  cacheKey: () => string,
  ready: () => Promise<boolean> = () => Promise.resolve(true)
): Storage & { close: () => Promise<void> } {
  let closed = false
  let own: Promise<string | null> | undefined
  const mapped = (key: string): Promise<string | null> => {
    own ??= (async () => {
      await null
      return (await ready()) ? `persist:${cacheKey()}` : null
    })()
    return key === SHARED_CACHE ? own : Promise.resolve(key)
  }
  return {
    getItem: async key => {
      const target = await mapped(key)
      return target ? storage.getItem(target) : null
    },
    setItem: async (key, value) => {
      const target = await mapped(key)
      if (target && !closed) await storage.setItem(target, value)
    },
    removeItem: async key => {
      const target = await mapped(key)
      if (target) await storage.removeItem(target)
    },
    close: async () => {
      closed = true
      const target = await mapped(SHARED_CACHE)
      if (target && target !== SHARED_CACHE) await storage.removeItem(target)
    },
  }
}
