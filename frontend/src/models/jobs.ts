// import sleep from '../helpers/sleep'
import { getDevices } from '../selectors/devices'
import { graphQLSetJob, graphQLStartJob, graphQLCancelJob, graphQLDeleteJob } from '../services/graphQLMutation'
import { jobRunOptionFields, JobRunOptions, parseJobRunOptions } from '../services/jobRunOptions'
import { AxiosResponse } from 'axios'
import { createModel } from '@rematch/core'
import { graphQLJobs } from '../services/graphQLRequest'
import { getJobLogs, triggerBrowserDownload } from '../services/jobLogs'
import { fetchJobTargets, parseJobDevice } from '../services/jobDevices'
import { jobRunsComplete } from '../helpers/jobHelper'
import { RootModel } from '.'
import { accountReached, forgetsAccounts, startOf } from './accountScope'
import { detailKey, listGeneration, listState, readList, loadsNow } from './lists'
import { Cache, cacheComplete, cacheDrop, cacheListed, cacheWrite, cached, listAsRead, writtenNow } from './itemCache'
import i18n from '../i18n'

type ScriptsState = {
  size: number
  /** Each list's total (models/lists key: an account's, a file's within it), as its latest read said. */
  totals: ILookup<number>
  /** Each account's runs list: their ids (shown sorted newest first) — each run as the account's cache holds it. */
  ids: ILookup<string[]>
  /** Each account's runs as read, by id, with the stamp of the read that wrote each (models/itemCache). */
  items: ILookup<Cache<IJob>>
  /** Each file's runs list, by its key (jobsKey): the runs its own reads listed — its latest among them. */
  fileIds?: ILookup<string[]>
}

const defaultState: ScriptsState = {
  size: 50,
  totals: {},
  ids: {},
  items: {},
  fileIds: {},
}

const REFRESH_MS = 2000
// The jobs read on their own now (fetchSingle), each asked for again meanwhile or not.
const singles = new Map<string, { gen: string; again?: Promise<void>; done: Promise<void> }>()
const refreshing: ILookup<ReturnType<typeof setTimeout>> = {}
/** The list a jobs read is of: the account's, or one file's within it. */
export const jobsKey = (accountId: string, fileID?: string) => (fileID ? `${accountId}/${fileID}` : accountId)
/** A read of one job, or of a few files' jobs, apart from the list — replacing the list never voids it — and of its
 *  account: only that account forgotten or let in does (models/lists). */
export const jobDetailKey = (accountId: string, what: string) => detailKey(accountId, `jobs:${what}`)

export default createModel<RootModel>()({
  state: { ...defaultState },
  effects: dispatch => ({
    /** An account's jobs — or one file's (`fileID`), a list of its own — through the one loader (models/lists): the
     *  first page, or the next (`more`) after the last that answered. */
    async fetch(args: { accountId: string; fileID?: string; more?: boolean }, state) {
      const { accountId, fileID } = args
      const size = state.jobs.size || defaultState.size
      const key = jobsKey(accountId, fileID)
      // Paged further only from a first page that answered, and not let go of since: else its first page is read.
      const list = listState(state, 'jobs', key)
      const more = !!args.more && list.loaded && !list.stale
      const from = more ? listState(state, 'jobs', key).from + size : 0
      const fileIds = fileID ? [fileID] : undefined
      await readList(
        dispatch,
        { list: 'jobs', key },
        async current => {
          const result = await graphQLJobs({ accountId, fileIds, from, size })
          if (result === 'ERROR' || !current()) return undefined
          // Stamped with when its request was sent (a retry without runCounts, with its retry's): each run as of then.
          const at = startOf(result)
          const total = result?.data?.data?.login?.account?.jobs?.total ?? 0
          const jobs = await dispatch.jobs.parse(result)
          // Asked again where it is written: superseded or let go of while it was parsed, it writes nothing.
          if (!current() || !jobs) return undefined
          console.log('LOADED JOBS', accountId, jobs)
          // A complete first page says which runs are gone (deleted elsewhere): the file's, or the account's.
          const complete = from === 0 && jobs.length >= total ? { file: fileID } : undefined
          if (from > 0 || fileID)
            await dispatch.jobs.write({
              accountId,
              jobs,
              at,
              list: 'add',
              complete,
              // A file's own list: its first page as read, then each next page after it.
              ...(fileID ? { fileList: { key, more: from > 0 } } : {}),
            })
          else {
            await dispatch.jobs.write({ accountId, jobs, at, list: 'replace', complete })
            // The account's rows replaced: each file's list within them (its rows, its offset), as they are now, starts
            // afresh — any read of one still out voided — and is read again where it is shown (JobsPage).
            dispatch.lists.dropWithin({ list: 'jobs', accountId })
            dispatch.jobs.dropTotalsWithin(accountId)
          }
          dispatch.jobs.setTotal({ key, total })
          return true
        },
        { more, from, replaces: !more }
      )
    },
    // A list's total, as its read said: kept by its key, while its account is reached.
    async setTotal({ key, total }: { key: string; total: number }, state) {
      if (!accountReached(state, key.split('/')[0])) return
      dispatch.jobs.set({ totals: { ...state.jobs.totals, [key]: total } })
    },
    // The totals of the lists within an account's (its files'), dropped with them.
    async dropTotalsWithin(accountId: string, state) {
      const totals = Object.fromEntries(
        Object.entries(state.jobs.totals || {}).filter(([key]) => !key.startsWith(`${accountId}/`))
      )
      // Each file's own runs list goes with its paging: read again where it is shown.
      const fileIds = Object.fromEntries(
        Object.entries(state.jobs.fileIds || {}).filter(([key]) => !key.startsWith(`${accountId}/`))
      )
      dispatch.jobs.set({ totals, fileIds })
    },
    async loadMore({ fileID, accountId }: { fileID?: string; accountId: string }, state) {
      if (listState(state, 'jobs', jobsKey(accountId, fileID)).loading) return
      await dispatch.jobs.fetch({ fileID, more: true, accountId })
    },
    /** One job read on its own. Asked for again while it is read (a run's burst of events), it is read once more
     *  after, not once each time: one read out at a time a job. Answers once the read asked for is done. Reads of it
     *  overlapping need no ordering here: each writes through the cache, the newest winning (models/itemCache). */
    fetchSingle({ accountId, jobId, fresh }: { accountId: string; jobId: string; fresh?: boolean }): Promise<void> {
      const key = jobDetailKey(accountId, jobId)
      // An explicit Refresh (`fresh`) reads at once, never behind a read out (stalled, perhaps): the one out is let go
      // of, and the cache keeps whichever answer is newer (models/itemCache).
      // Shared only within its generation: one voided (its account forgotten or let in) is never waited on.
      const gen = listGeneration({ list: 'jobs', key })
      const out = singles.get(key)
      if (out?.gen === gen && !fresh) {
        out.again ||= (async () => {
          await out.done
          // Voided meanwhile: the read of the generation since is its caller's.
          if (listGeneration({ list: 'jobs', key }) === gen) await dispatch.jobs.fetchSingle({ accountId, jobId })
        })()
        return out.again
      }
      const read = { gen, again: undefined as Promise<void> | undefined, done: Promise.resolve() }
      read.done = (async () => {
        try {
          await dispatch.jobs.readSingle({ accountId, jobId, fresh })
        } finally {
          if (singles.get(key) === read) singles.delete(key)
        }
      })()
      // Of the generation it started in: a fresh read lets go of the one out as it starts.
      read.gen = listGeneration({ list: 'jobs', key })
      singles.set(key, read)
      return read.done
    },
    async readSingle({ accountId, jobId, fresh }: { accountId: string; jobId: string; fresh?: boolean }) {
      await readList(
        dispatch,
        { list: 'jobs', key: jobDetailKey(accountId, jobId) },
        async current => {
          const result = await graphQLJobs({ accountId, ids: [jobId] })
          if (result === 'ERROR' || !current()) return undefined
          const at = startOf(result)
          const jobs = await dispatch.jobs.parse(result)
          if (!current() || !jobs) return undefined
          console.log('LOADED JOB', accountId, jobs)
          // Found: into the cache and the list. Asked for by its id and not found: gone. Either only where this read is
          // newer than what the cache holds of it.
          const found = jobs.some(job => job.id === jobId)
          await dispatch.jobs.write({ accountId, jobs, at, list: 'add', drop: found ? [] : [jobId], listed: true })
          return true
        },
        { part: true, replaces: fresh }
      )
    },
    async fetchByFileIds({ accountId, fileIds }: { accountId: string; fileIds: string[] }) {
      await readList(
        dispatch,
        { list: 'jobs', key: jobDetailKey(accountId, fileIds.join(',')) },
        async current => {
          const result = await graphQLJobs({ accountId, fileIds })
          if (result === 'ERROR' || !current()) return undefined
          const at = startOf(result)
          const jobs = await dispatch.jobs.parse(result)
          if (!current() || !jobs) return undefined
          console.log('LOADED FILE JOBS', accountId, jobs)
          await dispatch.jobs.write({ accountId, jobs, at, list: 'add' })
          return true
        },
        { part: true }
      )
    },
    async fetchIfEmpty(accountId: string, state) {
      if (loadsNow(state, 'jobs', accountId)) dispatch.jobs.fetch({ accountId })
    },
    async parse(result: AxiosResponse<any>): Promise<IJob[]> {
      // No account in the answer (not reached, or no longer): no runs said — nothing written, nothing found gone.
      const data = result.data?.data?.login?.account
      if (!data?.jobs) return undefined as unknown as IJob[]
      return data.jobs.items.map(j => ({ ...j, jobDevices: (j.jobDevices || []).map(parseJobDevice) })) || []
    },
    // A job read again soon, quietly, at most once in REFRESH_MS: its runs' events (one a run) come by the thousand from
    // a large job, and each changes only its counts.
    async refreshSoon({ accountId, jobId }: { accountId: string; jobId: string }) {
      if (refreshing[jobId]) return
      // Through the job's own read (fetchSingle): one at a time, and none landing over one a refresh made since.
      refreshing[jobId] = setTimeout(async () => {
        delete refreshing[jobId]
        await dispatch.jobs.fetchSingle({ accountId, jobId })
      }, REFRESH_MS)
    },
    // Every device a job ran on, for a new run made from it: those it holds where they are all of them, else read.
    // None where they cannot be read: a new run of only the first few would be a different run.
    async fetchTargets({
      job,
      accountId,
    }: {
      job: IJob
      accountId: string
    }): Promise<IJobDevice['device'][] | undefined> {
      if (jobRunsComplete(job)) return job.jobDevices.map(jd => jd.device)
      const targets = await fetchJobTargets(accountId, job.id)
      if (targets !== 'ERROR') return targets
      dispatch.ui.set({
        errorMessage: i18n.t('notices:job.loadTargetsError', { defaultValue: 'Couldn’t load the devices of this run' }),
      })
    },
    async saveRun({ form, accountId }: { form: IFileForm; accountId: string }): Promise<string> {
      console.log('SAVE AND RUN JOB', form)
      // The run's options (Advanced), only those this API takes: none, and startJob is asked as before.
      const { options } = parseJobRunOptions(i18n.t, form.runOptions, await jobRunOptionFields())
      const jobId = await dispatch.jobs.save({ form, accountId })
      await dispatch.jobs.run({ jobId, fileId: form.fileId, options })
      return jobId
    },
    async save({ form, accountId }: { form: IFileForm; accountId: string }, state): Promise<string> {
      // By its id, as the page that opened it found it: listed or not (models/itemCache).
      const job = form.jobId ? cached(state.jobs.items?.[accountId], form.jobId) : undefined
      if (job?.status !== 'READY') delete form.jobId
      const data = formAdaptor(form)
      const result = await graphQLSetJob(data)
      if (result === 'ERROR') return '-'
      console.log('SAVED JOB', form, result?.data)
      const jobId: string = result?.data.data.setJob
      await dispatch.jobs.fetchSingle({ jobId, accountId })
      dispatch.ui.set({ redirect: `/script/${form.fileId}/latest` })
      return jobId
    },
    async run({ jobId, fileId, options }: { jobId?: string; fileId: string; options?: JobRunOptions }) {
      if (!jobId) return console.error('NO JOB ID TO RUN')
      const result = await graphQLStartJob(jobId, options)
      if (result === 'ERROR') return
      console.log('STARTED JOB', { result, jobId })
      dispatch.ui.set({ redirect: `/script/${fileId}/latest` })
    },
    async downloadLogs({ jobId, jobDeviceId }: { jobId: string; jobDeviceId: string }) {
      const result = await getJobLogs(jobId, jobDeviceId)
      if (result.kind === 'error') {
        dispatch.ui.set({
          errorMessage: i18n.t('notices:job.loadLogsError', {
            message: result.message,
            defaultValue: 'Couldn’t load logs: {{message}}',
          }),
        })
        return false
      }
      if (result.kind === 'missing') {
        dispatch.ui.set({
          errorMessage: i18n.t('notices:job.noLogs', { defaultValue: 'No logs available yet.' }),
        })
        return false
      }
      const entry = result.data.devices.find(d => d.jobDeviceId === jobDeviceId)
      if (!entry?.downloadUrl) {
        dispatch.ui.set({
          errorMessage: i18n.t('notices:job.noDeviceLogs', {
            defaultValue: 'No logs available for this device yet.',
          }),
        })
        return false
      }
      triggerBrowserDownload(entry.downloadUrl, entry.filename || 'logs.tar.gz')
      return true
    },
    async downloadAllLogs({ jobId }: { jobId: string }) {
      const result = await getJobLogs(jobId, undefined, true)
      if (result.kind === 'error') {
        dispatch.ui.set({
          errorMessage: i18n.t('notices:job.loadLogsError', {
            message: result.message,
            defaultValue: 'Couldn’t load logs: {{message}}',
          }),
        })
        return false
      }
      if (result.kind === 'ok' && result.data.zipTooBig) {
        dispatch.ui.set({
          errorMessage: i18n.t('notices:job.zipTooBig', {
            defaultValue:
              'This run has too many devices for one download. Download each device’s log from its own page.',
          }),
        })
        return false
      }
      if (result.kind === 'missing' || !result.data.downloadUrl) {
        dispatch.ui.set({
          errorMessage: i18n.t('notices:job.noRunLogs', {
            defaultValue: 'No logs are available for this run yet.',
          }),
        })
        return false
      }
      triggerBrowserDownload(result.data.downloadUrl, result.data.filename || 'all-logs.zip')
      return true
    },
    async cancel(jobId: string | undefined) {
      const result = await graphQLCancelJob(jobId)
      if (result === 'ERROR') return
      console.log('CANCELED JOB', { result, jobId })
    },
    async delete({ jobId, fileId, accountId }: { jobId: string; fileId: string; accountId: string }) {
      const result = await graphQLDeleteJob(jobId)
      if (result === 'ERROR') {
        dispatch.ui.set({ errorMessage: i18n.t('notices:job.deleteError', { defaultValue: 'Error deleting job' }) })
        return false
      }
      console.log('DELETED JOB', { result, jobId })
      dispatch.jobs.removeJob({ accountId, jobId })
      // Redirect to script page
      dispatch.ui.set({ redirect: `/script/${fileId}` })
      return true
    },
    async unauthorized({ deviceIds, accountId }: { deviceIds: string[]; accountId: string }, state) {
      return getDevices(state, accountId).filter(
        d => deviceIds.includes(d.id) && (!d.permissions.includes('SCRIPTING') || !d.scriptable)
      )
    },
    /** THE write of an account's runs (models/itemCache): each as a read stamped `at` found it, where no older than what
     *  is held; those it says are gone (`drop`) removed likewise; its list replaced by what the read lists, or added to.
     *  To the account named, while it is reached (accountScope). */
    async write(
      params: {
        accountId: string
        jobs: IJob[]
        at: number
        list?: 'replace' | 'add'
        drop?: string[]
        complete?: { file?: string }
        listed?: boolean
        fileList?: { key: string; more: boolean }
      },
      state
    ) {
      if (!accountReached(state, params.accountId)) return
      dispatch.jobs.cache(params)
    },
    // An older build's stored lists, as the cache and its ids (models/itemCache): read as of before this run.
    async migrate(_: void, state) {
      const all = (state.jobs as any).all as ILookup<IJob[]> | undefined
      if (!all) return
      for (const [accountId, jobs] of Object.entries(all)) dispatch.jobs.cache({ accountId, jobs, at: 0, list: 'add' })
      dispatch.jobs.set({ all: undefined } as any)
    },
  }),
  reducers: {
    ...forgetsAccounts('jobs'),
    reset() {
      return { ...defaultState }
    },
    set(state, params: Partial<ScriptsState>) {
      Object.keys(params).forEach(key => (state[key] = params[key]))
      return state
    },
    removeJob(state, { accountId, jobId }: { accountId: string; jobId: string }) {
      // Deleted here: gone as of now — in an account still held (one forgotten meanwhile is not made again).
      if (!state.items?.[accountId]) return state
      state.items = { ...state.items, [accountId]: cacheDrop(state.items?.[accountId], [jobId], writtenNow()) }
      state.ids = { ...state.ids, [accountId]: (state.ids?.[accountId] || []).filter(id => id !== jobId) }
      return state
    },
    cache(
      state,
      {
        accountId,
        jobs,
        at,
        list,
        drop = [],
        complete,
        listed,
        fileList,
      }: {
        accountId: string
        jobs: IJob[]
        at: number
        list?: 'replace' | 'add'
        drop?: string[]
        complete?: { file?: string }
        /** Read on its own (a run started, its page): a member of the list till a list read since leaves it out. */
        listed?: boolean
        /** A page of a file's own list (jobsKey): its ids replaced by a first page's, or a next page's after them. */
        fileList?: { key: string; more: boolean }
      }
    ) {
      const read = jobs.map(job => job.id)
      // A run a complete page of its file left out, sent after this read, stays out (models/itemCache).
      let items = cacheDrop(
        cacheWrite(state.items?.[accountId], jobs, at, undefined, job => job.file?.id),
        drop,
        at
      )
      // A complete first page: the runs it leaves out are gone — the file's, or any of the account's (models/itemCache).
      if (complete)
        items = cacheComplete(
          items,
          read,
          at,
          complete.file ? job => job.file?.id === complete.file : undefined,
          complete.file
        )
      if (listed) items = cacheListed(items, read, at)
      const held = state.ids?.[accountId] || []
      const ids =
        list === 'replace'
          ? listAsRead(items, held, read, at)
          : list === 'add'
          ? [...held, ...read.filter(id => !held.includes(id))]
          : held
      state.items = { ...state.items, [accountId]: items }
      // Shown only while held: one gone (by this read or a newer) is out.
      state.ids = { ...state.ids, [accountId]: ids.filter(id => items[id]?.item) }
      // A run read or started on its own joins its file's own list too, where that was read (its latest, then).
      if (listed)
        for (const job of jobs) {
          const key = job.file?.id && jobsKey(accountId, job.file.id)
          const own = key ? state.fileIds?.[key] : undefined
          if (key && own && !own.includes(job.id) && items[job.id]?.item)
            state.fileIds = { ...state.fileIds, [key]: [job.id, ...own] }
        }
      if (fileList) {
        const was = state.fileIds?.[fileList.key] || []
        const own = fileList.more ? [...was, ...read.filter(id => !was.includes(id))] : listAsRead(items, was, read, at)
        state.fileIds = { ...state.fileIds, [fileList.key]: own.filter(id => items[id]?.item) }
      }
      return state
    },
  },
})

function formAdaptor(form: IFileForm) {
  return {
    fileId: form.fileId,
    jobId: form.jobId,
    arguments: form.argumentValues?.length ? form.argumentValues : undefined,
    tagFilter: form.access === 'TAG' ? form.tag : undefined,
    deviceIds: form.access === 'SELECTED' || form.access === 'CUSTOM' ? form.deviceIds : undefined,
    // all: form.access === 'ALL',
  }
}
