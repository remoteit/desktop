import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { useSelector } from 'react-redux'
import { selectActiveAccountId } from '../selectors/accounts'
import { useAccountLocked } from './useAccountLocked'
import {
  accountCache,
  accountGeneration,
  isForgotten,
  readFor,
  subscribeForgettings,
} from '../models/accountScope'

/* Something of the active account read once and shared — by a list and the page beside it, where a change made on the
   page is read again for the list (reload). undefined while it is first read. A reload asked for during a read reads
   again once that read is done, so the last change is never missed. A failed read ('ERROR') is shown, not kept: it is
   read again when next asked for, and when the account is let in (hooks/useAccountLocked). An account no longer
   reached (models/accountScope) is dropped, and an answer to a read made before is not kept. */
export function accountStore<T>(read: (accountId: string) => Promise<T>) {
  const byAccount = new Map<string, T>()
  const reading = new Set<string>()
  const again = new Set<string>()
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

  // Reads by account and generation: one asked after the account was forgotten starts apart from one still out from
  // before, whose answer lands nowhere.
  async function load(accountId: string): Promise<void> {
    const key = `${accountId} ${accountGeneration(accountId)}`
    if (reading.has(key)) {
      again.add(key)
      return
    }
    reading.add(key)
    const current = readFor(accountId)
    const value = await read(accountId)
    reading.delete(key)
    if (current()) byAccount.set(accountId, value)
    listeners.forEach(listener => listener())
    if (again.delete(key)) await load(accountId)
  }

  return function useAccountStore() {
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
}
