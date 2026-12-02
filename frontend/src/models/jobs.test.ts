import { describe, expect, it, vi } from 'vitest'

// A deletion leaves the jobs read meanwhile alone. (Which account an answer lands in: accountScope.test.)
vi.mock('../services/graphQLMutation', () => ({}))
vi.mock('../selectors/scripting', () => ({ selectJobs: () => [] }))
vi.mock('../selectors/devices', () => ({ getDevices: () => [] }))
vi.mock('../services/jobRunOptions', () => ({ jobRunOptionFields: '', parseJobRunOptions: vi.fn() }))
vi.mock('../services/graphQLRequest', () => ({ graphQLJobs: vi.fn() }))
vi.mock('../services/jobLogs', () => ({ getJobLogs: vi.fn(), triggerBrowserDownload: vi.fn() }))
vi.mock('../services/jobDevices', () => ({ fetchJobTargets: vi.fn(), parseJobDevice: vi.fn() }))
vi.mock('../helpers/jobHelper', () => ({ jobRunsComplete: vi.fn() }))
vi.mock('../i18n', () => ({ default: { t: (k: string) => k } }))

import jobs from './jobs'

describe('jobs', () => {
  it('takes a deleted job out of its account as the list is now', () => {
    const now = { all: { 'org-a': [{ id: 'j1' }, { id: 'j2-read-meanwhile' }], 'org-b': [{ id: 'j9' }] } }
    expect((jobs as any).reducers.removeJob(now, { accountId: 'org-a', jobId: 'j1' }).all).toEqual({
      'org-a': [{ id: 'j2-read-meanwhile' }],
      'org-b': [{ id: 'j9' }],
    })
  })
})
