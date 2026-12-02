import { describe, expect, it, vi } from 'vitest'

// A job saved or deleted lands on the account it was made in, and a deletion leaves the jobs read meanwhile alone.
const { graphQLSetJob, graphQLDeleteJob, active } = vi.hoisted(() => ({
  graphQLSetJob: vi.fn(),
  graphQLDeleteJob: vi.fn(),
  active: { id: 'org-a' },
}))
vi.mock('../services/graphQLMutation', () => ({ graphQLSetJob, graphQLStartJob: vi.fn(), graphQLCancelJob: vi.fn(), graphQLDeleteJob }))
vi.mock('../selectors/scripting', () => ({ selectJobs: () => [] }))
vi.mock('../selectors/devices', () => ({ getDevices: () => [] }))
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: () => active.id }))
vi.mock('../services/jobRunOptions', () => ({ jobRunOptionFields: '', parseJobRunOptions: vi.fn() }))
vi.mock('../services/graphQLRequest', () => ({ graphQLJobs: vi.fn() }))
vi.mock('../services/jobLogs', () => ({ getJobLogs: vi.fn(), triggerBrowserDownload: vi.fn() }))
vi.mock('../services/jobDevices', () => ({ fetchJobTargets: vi.fn(), parseJobDevice: vi.fn() }))
vi.mock('../helpers/jobHelper', () => ({ jobRunsComplete: vi.fn() }))
vi.mock('../i18n', () => ({ default: { t: (k: string) => k } }))

import jobs from './jobs'

const switching = (result: unknown) =>
  vi.fn(async () => {
    active.id = 'org-b'
    return result
  })

describe('jobs', () => {
  it('reads a saved job back in the account it was saved in', async () => {
    active.id = 'org-a'
    graphQLSetJob.mockImplementation(switching({ data: { data: { setJob: 'j1' } } }))
    const dispatch: any = { jobs: { fetchSingle: vi.fn() }, ui: { set: vi.fn() } }
    await (jobs as any).effects(dispatch).save({ fileId: 'f1', jobId: '' }, {})
    expect(dispatch.jobs.fetchSingle).toHaveBeenCalledWith({ jobId: 'j1', accountId: 'org-a' })
  })

  it('takes a deleted job out of its account as the list is now', async () => {
    active.id = 'org-a'
    graphQLDeleteJob.mockImplementation(switching({ data: {} }))
    const dispatch: any = { jobs: { removeJob: vi.fn() }, ui: { set: vi.fn() } }
    await (jobs as any).effects(dispatch).delete({ jobId: 'j1', fileId: 'f1' }, {})
    expect(dispatch.jobs.removeJob).toHaveBeenCalledWith({ accountId: 'org-a', jobId: 'j1' })

    const now = { all: { 'org-a': [{ id: 'j1' }, { id: 'j2-read-meanwhile' }], 'org-b': [{ id: 'j9' }] } }
    expect((jobs as any).reducers.removeJob(now, { accountId: 'org-a', jobId: 'j1' }).all).toEqual({
      'org-a': [{ id: 'j2-read-meanwhile' }],
      'org-b': [{ id: 'j9' }],
    })
  })
})
