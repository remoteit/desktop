import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { useSelector } from 'react-redux'
import { selectActiveAccountId } from '../selectors/accounts'
import { useAccountLocked } from './useAccountLocked'
import { accountCache, accountGeneration, isForgotten, readFor, subscribeForgettings } from '../models/accountScope'

/* Something of the active account read once and shared — by a list and the page beside it, where a change made on the
   page is read again for the list (reload). undefined while it is first read. A reload asked for during a read reads
   again once that read is done, so the last change is never missed. A failed read ('ERROR') is shown, not kept: it is
   read again when next asked for, and when the account is let in (accounts.letIn forgets it). An account no longer
   reached (models/accountScope) is dropped, and an answer to a read made before is not kept. */
export function accountStore<T>(read: (accountId: string) => Promise<T>) {
  const byAccount = new Map<string, T>()
  const reading = new Map<string, Promise<void>>()
  const again = new Set<string>()
  // How many times each account's answer was dropped by forgetOthers: a read begun before is not kept.
  const dropped = new Map<string, number>()
  const listeners = new Set<() => void>()

  accountCache(forgotten => {
    for (const id of [...byAccount.keys()]) if (isForgotten(forgotten, id)) byAccount.delete(id)
    listeners.forEach(listener => listener())
  })

  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  const keyOf = (accountId: string) => `${accountId} ${accountGeneration(accountId)}`

  // Reads by account and generation: one asked after the account was forgotten starts apart from one still out from
  // before, whose answer lands nowhere. A reload asked for during a read is answered once a read begun after it has
  // landed, so whoever awaits it (a page opened on what was just made) finds the change in the list. One generation
  // has one read out at a time: a reload owed by a read the account was forgotten under is handed to the generation
  // there is now, never read beside its read — the older of two such answers could land last and be kept.
  function load(accountId: string): Promise<void> {
    const key = keyOf(accountId)
    const out = reading.get(key)
    if (out) {
      again.add(key)
      return out
    }
    const reads = (async () => {
      let owed = false
      try {
        do {
          again.delete(key)
          const current = readFor(accountId)
          const drops = dropped.get(accountId)
          const value = await read(accountId)
          if (current() && dropped.get(accountId) === drops) byAccount.set(accountId, value)
          listeners.forEach(listener => listener())
          owed = again.has(key)
        } while (owed && key === keyOf(accountId))
      } finally {
        again.delete(key)
        reading.delete(key)
      }
      if (owed) await load(accountId)
    })()
    reading.set(key, reads)
    return reads
  }

  /** What the store already holds of the active account, without reading it: undefined until some page has. */
  function useCached() {
    const accountId = useSelector(selectActiveAccountId)
    return useSyncExternalStore(subscribe, () => byAccount.get(accountId))
  }

  function useAccountStore() {
    const accountId = useSelector(selectActiveAccountId)
    const locked = useAccountLocked(accountId)
    const value = useSyncExternalStore(subscribe, () => byAccount.get(accountId))
    // Forgotten while shown (another role, say): read again.
    const generation = useSyncExternalStore(subscribeForgettings, () => accountGeneration(accountId))

    useEffect(() => {
      const kept = byAccount.get(accountId)
      if (kept === undefined || kept === 'ERROR') load(accountId)
    }, [accountId, locked, generation])

    const reload = useCallback(() => load(accountId), [accountId])
    return { value, reload }
  }

  /** Every account's kept answer but one's dropped, and any read of theirs still out not kept: each is read again when
   *  next shown. */
  function forgetOthers(accountId: string) {
    for (const id of new Set([...byAccount.keys(), ...[...reading.keys()].map(key => key.split(' ')[0])]))
      if (id !== accountId) {
        byAccount.delete(id)
        dropped.set(id, (dropped.get(id) || 0) + 1)
      }
  }

  return Object.assign(useAccountStore, { useCached, reload: load, forgetOthers })
}
