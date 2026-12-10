import { useEffect, useState, useSyncExternalStore } from 'react'
import { useSelector } from 'react-redux'
import { State } from '../store'
import { getFiles } from '../selectors/state'
import { fetchFileStorage, FileStorage } from '../services/fileStorage'
import { accountGeneration, subscribeForgettings } from '../models/accountScope'

type Read = ReturnType<typeof fetchFileStorage>

// One read per account for every part of a page that asks in the same moment (the bar and the upload form). One asked
// after the account was forgotten is a new read, not the one still out from before (models/accountScope).
const reading = new Map<string, Read>()
function read(accountId: string): Read {
  const key = `${accountId} ${accountGeneration(accountId)}`
  let answer = reading.get(key)
  if (!answer) {
    answer = fetchFileStorage(accountId).finally(() => reading.delete(key))
    reading.set(key, answer)
  }
  return answer
}

/* An account's file storage (services/fileStorage): undefined while read; null where there is none to show — an API
   without it, one the person may not script, or direct uploads off (its numbers are not kept then). Read again
   whenever the account's files are, so an upload or a delete shows in it. */
export function useFileStorage(accountId?: string): FileStorage | null | undefined {
  const files = useSelector((state: State) => (accountId ? getFiles(state)[accountId] : undefined))
  const [storage, setStorage] = useState<FileStorage | null>()
  // The account forgotten while shown (another role, say): what was read goes, and it is read anew.
  const generation = useSyncExternalStore(subscribeForgettings, () => (accountId ? accountGeneration(accountId) : ''))

  useEffect(() => {
    setStorage(undefined)
  }, [generation])

  useEffect(() => {
    if (!accountId) return setStorage(null)
    let current = true
    read(accountId).then(result => {
      if (!current) return
      setStorage(result && typeof result === 'object' && result.directUpload ? result : null)
    })
    return () => {
      current = false
    }
  }, [accountId, files, generation])

  return storage
}
