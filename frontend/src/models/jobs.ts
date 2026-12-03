// import sleep from '../helpers/sleep'
import structuredClone from '@ungap/structured-clone'
import { selectJobs } from '../selectors/scripting'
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
import { ReadAlone, detailKey, listGeneration, listState, needsRead, readList } from './lists'
import i18n from '../i18n'

type ScriptsState = {
  size: number
  /** Each list's total (models/lists key: an account's, a file's within it), as its latest read said. */
  totals: ILookup<number>
  all: {
    [accountId: string]: IJob[]
  }
}

const defaultState: ScriptsState = {
  size: 50,
  totals: {},
  all: {},
}

const REFRESH_MS = 2000
// When each job read on its own last started (readSingle), by account and job: a list page of that account read before
// it never undoes it.
const readAlone = new ReadAlone()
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
          // When the request that answered started (one retried without runCounts is placed by its retry).
          const started = startOf(result)
          const total = result?.data?.data?.login?.account?.jobs?.total ?? 0
          const jobs = await dispatch.jobs.parse(result)
          // Asked again where it is written: superseded or let go of while it was parsed, it writes nothing.
          if (!current()) return undefined
          console.log('LOADED JOBS', accountId, jobs)
          const merge = from > 0 || !!fileID
          // A file's complete first page: its runs it no longer lists are gone (deleted elsewhere).
          if (fileID && from === 0 && jobs.length >= total)
            await dispatch.jobs.dropFileRuns({ accountId, fileID, keep: jobs.map(job => job.id), since: started })
          if (merge) await dispatch.jobs.appendJobs({ accountId, jobs, since: started })
          else {
            await dispatch.jobs.replaceAccount({ accountId, jobs, since: started, complete: jobs.length >= total })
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
      dispatch.jobs.set({ totals })
    },
    async loadMore({ fileID, accountId }: { fileID?: string; accountId: string }, state) {
      if (listState(state, 'jobs', jobsKey(accountId, fileID)).loading) return
      await dispatch.jobs.fetch({ fileID, more: true, accountId })
    },
    /** One job read on its own. Asked for again while it is read (a run's burst of events), it is read once more
     *  after, not once each time: one read out at a time a job — of its generation: one voided (models/lists) never
     *  holds back the read replacing it. Answers once the read asked for is done. */
    fetchSingle({ accountId, jobId, replace }: { accountId: string; jobId: string; replace?: boolean }): Promise<void> {
      const key = jobDetailKey(accountId, jobId)
      // Asked for outright (a refresh, a save): the read out now is replaced, not waited on (models/lists) — superseded
      // here, so the read replacing it is the one the next events wait behind.
      if (replace) {
        singles.delete(key)
        dispatch.lists.supersede({ list: 'jobs', key })
      }
      const gen = listGeneration({ list: 'jobs', key })
      const out = singles.get(key)
      if (!replace && out?.gen === gen) {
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
          await dispatch.jobs.readSingle({ accountId, jobId })
        } finally {
          if (singles.get(key) === read) singles.delete(key)
        }
      })()
      singles.set(key, read)
      return read.done
    },
    async readSingle({ accountId, jobId }: { accountId: string; jobId: string }) {
      await readList(
        dispatch,
        { list: 'jobs', key: jobDetailKey(accountId, jobId) },
        async current => {
          const result = await graphQLJobs({ accountId, ids: [jobId] })
          if (result === 'ERROR' || !current()) return undefined
          // When the request that answered started (one retried without runCounts is placed by its retry).
          const started = startOf(result)
          const jobs = await dispatch.jobs.parse(result)
          if (!current()) return undefined
          console.log('LOADED JOB', accountId, jobs)
          // Found: fresh as answered. Asked for by its id and not found: it is gone (deleted) — out of the list as held.
          if (jobs.some(job => job.id === jobId)) {
            // Written only where newer than what a list read since says of it.
            if (readAlone.found(`${accountId}/${jobId}`, started)) await dispatch.jobs.setJobs({ accountId, jobs })
          } else {
            if (readAlone.missing(`${accountId}/${jobId}`, started)) await dispatch.jobs.dropJob({ accountId, jobId })
          }
          return true
        },
        { part: true }
      )
    },
    async fetchByFileIds({ accountId, fileIds }: { accountId: string; fileIds: string[] }) {
      await readList(
        dispatch,
        { list: 'jobs', key: jobDetailKey(accountId, fileIds.join(',')) },
        async current => {
          const result = await graphQLJobs({ accountId, fileIds })
          if (result === 'ERROR' || !current()) return undefined
          // When the request that answered started (one retried without runCounts is placed by its retry).
          const started = startOf(result)
          const jobs = await dispatch.jobs.parse(result)
          if (!current()) return undefined
          console.log('LOADED FILE JOBS', accountId, jobs)
          await dispatch.jobs.appendJobs({ accountId, jobs, since: started })
          return true
        },
        { part: true, replaces: true }
      )
    },
    async fetchIfEmpty(accountId: string, state) {
      if (needsRead(state, 'jobs', accountId)) dispatch.jobs.fetch({ accountId })
    },
    async parse(result: AxiosResponse<any>): Promise<IJob[]> {
      const data = result.data?.data?.login?.account
      return data?.jobs.items.map(j => ({ ...j, jobDevices: (j.jobDevices || []).map(parseJobDevice) })) || []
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
    async fetchTargets({ job, accountId }: { job: IJob; accountId: string }): Promise<IJobDevice['device'][] | undefined> {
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
      const job = selectJobs(state, accountId).find(j => j.id === form.jobId)
      if (job?.status !== 'READY') delete form.jobId
      const data = formAdaptor(form)
      const result = await graphQLSetJob(data)
      if (result === 'ERROR') return '-'
      console.log('SAVED JOB', form, result?.data)
      const jobId: string = result?.data.data.setJob
      await dispatch.jobs.fetchSingle({ jobId, accountId, replace: true })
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
            defaultValue: 'This run has too many devices for one download. Download each device’s log from its own page.',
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
    /** The account's first page, read as it was when `since` started: a job read on its own since (jobs.readSingle)
     *  is newer — kept, where the page has it and where it does not. */
    async replaceAccount(
      { accountId, jobs, since, complete }: { accountId: string; jobs: IJob[]; since: number; complete?: boolean },
      state
    ) {
      const held = state.jobs.all[accountId] || []
      const key = (id: string) => `${accountId}/${id}`
      readAlone.seen(
        jobs.map(job => key(job.id)),
        since
      )
      if (complete)
        readAlone.completed(
          accountId,
          jobs.map(item => key(item.id)),
          since
        )
      if (complete)
        readAlone.omitted(
          held.filter(job => !jobs.some(listed => listed.id === job.id)).map(job => key(job.id)),
          since
        )
      // Each job as the page has it — unless read on its own since: found, as that read found it; gone, left out.
      const kept = jobs
        .filter(job => !readAlone.since(key(job.id), since)?.gone)
        .map(job => (readAlone.since(key(job.id), since) ? held.find(read => read.id === job.id) || job : job))
      // A job read on its own the page does not list (beyond its first page) stays: the page says nothing of it — unless
      // the page is every job there is, and it was not read since the page was asked for.
      const extra = held.filter(
        read =>
          readAlone.held(key(read.id)) &&
          !kept.some(job => job.id === read.id) &&
          (!complete || !!readAlone.since(key(read.id), since))
      )
      dispatch.jobs.setAccount({ accountId, jobs: [...extra, ...kept] })
    },
    // A file's runs a complete read of them did not list, out — but those read on their own since.
    async dropFileRuns(
      { accountId, fileID, keep, since }: { accountId: string; fileID: string; keep: string[]; since: number },
      state
    ) {
      const all = state.jobs.all[accountId] || []
      const gone = (job: IJob) =>
        job.file?.id === fileID && !keep.includes(job.id) && !readAlone.since(`${accountId}/${job.id}`, since)
      if (all.some(gone)) dispatch.jobs.setAccount({ accountId, jobs: all.filter(job => !gone(job)) })
    },
    // A job gone: out of its account's list as it is now.
    async dropJob({ accountId, jobId }: { accountId: string; jobId: string }, state) {
      const all = state.jobs.all[accountId]
      if (all?.some(job => job.id === jobId))
        dispatch.jobs.setAccount({ accountId, jobs: all.filter(job => job.id !== jobId) })
    },
    async setJobs({ accountId, jobs }: { accountId: string; jobs: IJob[] }, state) {
      // Prepends new entries — fetchSingle uses this so freshly-saved jobs appear at the top.
      dispatch.jobs.setAccount({ accountId, jobs: upsertJobs(state.jobs.all[accountId], jobs, 'start') })
    },
    async appendJobs({ accountId, jobs, since }: { accountId: string; jobs: IJob[]; since?: number }, state) {
      // Appends new entries — preserves server order for paginated and filtered fetches. A job read on its own since
      // the page was asked for (readSingle) is newer: kept as it is.
      if (since !== undefined)
        readAlone.seen(
          jobs.map(job => `${accountId}/${job.id}`),
          since
        )
      const fresh = since === undefined ? jobs : jobs.filter(job => !readAlone.since(`${accountId}/${job.id}`, since))
      dispatch.jobs.setAccount({ accountId, jobs: upsertJobs(state.jobs.all[accountId], fresh, 'end') })
    },
    // An account's jobs: to that account, while it is reached (accountScope).
    async setAccount({ jobs, accountId }: { jobs: IJob[]; accountId: string }, state) {
      if (!accountReached(state, accountId)) return
      dispatch.jobs.putAccount({ jobs, accountId })
    },
  }),
  reducers: {
    ...forgetsAccounts('jobs'),
    putAccount(state, { jobs, accountId }: { jobs: IJob[]; accountId: string }) {
      state.all = { ...state.all, [accountId]: jobs }
      return state
    },
    reset() {
      return { ...defaultState }
    },
    set(state, params: Partial<ScriptsState>) {
      Object.keys(params).forEach(key => (state[key] = params[key]))
      return state
    },
    removeJob(state, { accountId, jobId }: { accountId: string; jobId: string }) {
      if (state.all[accountId]) state.all[accountId] = state.all[accountId].filter(job => job.id !== jobId)
      return state
    },
  },
})

function upsertJobs(cache: IJob[] | undefined, incoming: IJob[], position: 'start' | 'end'): IJob[] {
  const updated = structuredClone(cache || [])
  incoming.forEach(job => {
    const index = updated.findIndex(j => j.id === job.id)
    if (index !== -1) updated[index] = job
    else if (position === 'end') updated.push(job)
    else updated.unshift(job)
  })
  return updated
}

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
