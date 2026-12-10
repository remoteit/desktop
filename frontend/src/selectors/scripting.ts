import { VALID_JOB_ID_LENGTH } from '../constants'
import { getFileJobIds, getFiles, getJobItems, getJobs, optionalSecondParam, optionalThirdParam } from './state'
import { cacheRows, cached } from '../models/itemCache'
import { createSelector } from 'reselect'
import { selectActiveAccountId } from './accounts'
import { byNewest } from '../helpers/utilHelper'

/*
  Newest run first. The API is asked for this order, but the job cache is also
  written to by prepend, append and in place update, any of which can leave the
  cached order stale - so sort here rather than trusting the cache order.
*/
const sortJobs = (jobs: IJob[] = []) => [...jobs].sort(byNewest)

export const selectScripts = createSelector([getFiles, getJobs, selectActiveAccountId], (files, jobs, accountId) => {
  const sorted = sortJobs(jobs[accountId])
  const scripts: IScript[] = (files[accountId] || [])
    .filter(f => f.executable)
    .map(f => {
      const job = sorted.find(j => j.file?.id === f.id)
      return { ...f, job }
    })
  return scripts
})

export const selectFiles = createSelector([getFiles, selectActiveAccountId], (files, accountId) => {
  return files[accountId]?.filter(f => !f.executable) || []
})

// A script's runs as its own list read them, where it was read (models/jobs fileIds) — its history, paging and latest
// from one list; else the account's runs of it.
export const selectJobs = createSelector(
  [getJobs, getJobItems, getFileJobIds, selectActiveAccountId, optionalSecondParam],
  (jobs, items, fileIds, accountId, fileId) => {
    const own = fileId ? fileIds?.[`${accountId}/${fileId}`] : undefined
    if (own) return sortJobs(cacheRows(items?.[accountId], own))
    const sorted = sortJobs(jobs[accountId])
    return fileId ? sorted.filter(f => f.file?.id === fileId) : sorted
  }
)

export const selectFile = createSelector(
  [getFiles, selectActiveAccountId, optionalSecondParam],
  (files, accountId, fileId) => {
    return files[accountId]?.find(f => f.id === fileId)
  }
)

// A run by its id, as the account's cache holds it: listed or not (a page shows the run it names).
export const selectJob = createSelector(
  [getJobItems, selectActiveAccountId, optionalSecondParam],
  (items, accountId, jobId) => (jobId ? cached(items?.[accountId], jobId) : undefined)
)

export const selectScript = createSelector(
  [getFiles, getJobs, getJobItems, getFileJobIds, selectActiveAccountId, optionalSecondParam, optionalThirdParam],
  (files, allJobs, items, fileIds, accountId, fileId, jobId) => {
    const file = files[accountId]?.find(f => f.id === fileId)
    // Its runs as its own list read them, where it was read; else those of the account's list.
    const own = fileIds?.[`${accountId}/${fileId}`]
    const jobs = own
      ? sortJobs(cacheRows(items?.[accountId], own))
      : sortJobs(allJobs[accountId]).filter(j => j.file?.id === fileId)
    // A run named by its id is that run (as the cache holds it, listed or not) or none — never another put in its place
    // (a deleted one's Cancel or Delete would act on it); a script's latest (no id, or a word such as `latest`) is its
    // newest.
    const named = typeof jobId === 'string' && jobId.length >= VALID_JOB_ID_LENGTH
    const held = named ? cached(items?.[accountId], jobId) : undefined
    const job = named ? (held?.file?.id === fileId ? held : undefined) : jobs[0]
    return file ? { ...file, job, jobs } : undefined
  }
)
