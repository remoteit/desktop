/* ONE CACHE PER ACCOUNT (store.ts): the persisted app state of a tab's account is kept under 'app:<the account's key>',
   so tabs on two accounts each keep their own and a reload starts from its own account's state. The first boot of an
   account reads the one 'app' cache kept before caches were per account (models/auth fetchUser still resets it when it
   was another account's), and every write goes to the account's own. */
type Storage = {
  getItem: (key: string) => Promise<unknown>
  setItem: (key: string, value: any) => Promise<unknown>
  removeItem: (key: string) => Promise<unknown>
}

export const SHARED_CACHE = 'persist:app'

export function accountCacheStorage(storage: Storage, cacheKey: string): Storage {
  const own = `persist:${cacheKey}`
  return {
    getItem: async key =>
      (await storage.getItem(key)) ?? (key === own && own !== SHARED_CACHE ? storage.getItem(SHARED_CACHE) : null),
    setItem: (key, value) => storage.setItem(key, value),
    removeItem: key => storage.removeItem(key),
  }
}
