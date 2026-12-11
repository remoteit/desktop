import { useCallback, useRef } from 'react'

/* A read a page makes for itself, into its own state, lands only while it is the last one asked for and what it was
   asked for is still what is shown. Two answers land wrong otherwise:
   - an older read answering after a newer one (one refused while the account was locked, after the read made once it
     was let in) is shown over it;
   - a read asked for what is no longer shown (a change ending after another account was chosen calls the reload it
     was given) stands in for the read of what is: so it is not made at all, and answers undefined.
   One per thing read: `shown` is what the read is of — an account, a device, an exit. The reader changes when `shown`
   does, so an effect that depends on it reads again. Shared reads keep their own (hooks/useAccountStore, useReadOf). */
export function useLastRead(shown: unknown) {
  const now = useRef(shown)
  now.current = shown
  const last = useRef<object>()
  return useCallback(
    async <T>(read: () => Promise<T>, land: (answer: T) => void): Promise<T | undefined> => {
      if (!Object.is(now.current, shown)) return undefined
      const mine = (last.current = {})
      const answer = await read()
      if (last.current === mine && Object.is(now.current, shown)) land(answer)
      return answer
    },
    [shown]
  )
}
