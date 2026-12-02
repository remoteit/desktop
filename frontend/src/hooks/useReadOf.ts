import { useCallback, useEffect, useRef, useState } from 'react'
import { useLockedAccounts } from './useAccountLocked'

/* What a read says of one thing (an organization, a device, a service), kept with whose it is: a page shows only the
   answer for the thing it is on now. The page can move on while a read is out — another organization chosen, another
   device opened — and the earlier read's answer, coming last, would otherwise show one thing's settings under another,
   where a change made from them goes to the thing now open. undefined while the thing's answer is read; read again
   with reload, which a change awaits; set when a change already says what is now (undefined: being read again). */
export function useReadOf<T>(
  key: string | undefined,
  read: (key: string) => Promise<T>
): [value: T | undefined, reload: () => Promise<void>, set: (value: T | undefined) => void] {
  const [kept, setKept] = useState<{ key: string; value: T | undefined }>()
  const now = useRef(key)
  now.current = key
  const reading = useRef(read)
  reading.current = read
  // Read again once an account is let in: refused while it was locked, the read said what it could not see.
  const locks = useLockedAccounts()

  // Only the last read asked for lands: one asked for an account let in may answer after a later reload.
  const latest = useRef(new Map<string, object>())
  const reload = useCallback(async () => {
    if (key === undefined) return
    const read = {}
    latest.current.set(key, read)
    const value = await reading.current(key)
    if (now.current === key && latest.current.get(key) === read) setKept({ key, value })
  }, [key])

  useEffect(() => {
    void reload()
  }, [reload, locks])

  const set = useCallback(
    (value: T | undefined) => {
      if (key !== undefined && now.current === key) setKept({ key, value })
    },
    [key]
  )

  return [kept && kept.key === key ? kept.value : undefined, reload, set]
}
