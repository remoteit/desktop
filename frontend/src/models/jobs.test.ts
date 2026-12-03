import { describe, expect, it, vi } from 'vitest'

// A deletion leaves the jobs read meanwhile alone, and the list's paging is the latest read's. (Which account an answer
// lands in: accountScope.test.)
vi.mock('../services/graphQLMutation', () => ({}))
vi.mock('../selectors/scripting', () => ({ selectJobs: () => [] }))
vi.mock('../selectors/devices', () => ({ getDevices: () => [] }))
vi.mock('../services/jobRunOptions', () => ({ jobRunOptionFields: '', parseJobRunOptions: vi.fn() }))
const { graphQLJobs } = vi.hoisted(() => ({ graphQLJobs: vi.fn() }))
vi.mock('../services/graphQLRequest', () => ({ graphQLJobs }))
vi.mock('../services/jobLogs', () => ({ getJobLogs: vi.fn(), triggerBrowserDownload: vi.fn() }))
vi.mock('../services/jobDevices', () => ({ fetchJobTargets: vi.fn(), parseJobDevice: vi.fn() }))
vi.mock('../helpers/jobHelper', () => ({ jobRunsComplete: vi.fn() }))
vi.mock('../i18n', () => ({ default: { t: (k: string) => k } }))

import jobs from './jobs'
import { heldRows, rowsOf } from '../test/cacheState'

describe('jobs', () => {
  it('takes a deleted job out of its account as the list is now', () => {
    const now = {
      ids: { 'org-a': ['j1', 'j2-read-meanwhile'], 'org-b': ['j9'] },
      items: {
        'org-a': heldRows([{ id: 'j1' }, { id: 'j2-read-meanwhile' }]).items,
        'org-b': heldRows([{ id: 'j9' }]).items,
      },
    }
    const next = (jobs as any).reducers.removeJob(now, { accountId: 'org-a', jobId: 'j1' })
    expect(rowsOf(next, 'org-a')).toEqual([{ id: 'j2-read-meanwhile' }])
    expect(rowsOf(next, 'org-b')).toEqual([{ id: 'j9' }])
    // Gone as of now: a read sent before, answering after, never puts it back (models/itemCache).
    const late = (jobs as any).reducers.cache(next, { accountId: 'org-a', jobs: [{ id: 'j1' }], at: 1, list: 'add' })
    expect(rowsOf(late, 'org-a').map((j: any) => j.id)).toEqual(['j2-read-meanwhile'])
  })

  it('keeps each list’s total by its own key: one account’s read answering after another’s changes only its own', async () => {
    const answers: ((value: unknown) => void)[] = []
    graphQLJobs.mockImplementation(() => new Promise(resolve => answers.push(resolve)))
    const dispatch: any = {
      jobs: { set: vi.fn(), write: vi.fn(), setTotal: vi.fn(), dropTotalsWithin: vi.fn(), parse: async () => [] },
      lists: { started: vi.fn(), ended: vi.fn(), dropWithin: vi.fn(), replaced: vi.fn() },
    }
    const fx = (jobs as any).effects(dispatch)
    const state = { jobs: { size: 50 }, lists: { entries: {}, details: {}, reading: {} } }
    const first = fx.fetch({ accountId: 'A' }, state)
    const second = fx.fetch({ accountId: 'B' }, state)
    await new Promise(resolve => setTimeout(resolve, 0))
    const answer = (total: number) => ({ data: { data: { login: { account: { jobs: { total } } } } } })
    answers[1](answer(2))
    await second
    answers[0](answer(1))
    await first
    expect(dispatch.jobs.setTotal.mock.calls.map(([p]: any) => p)).toEqual([
      { key: 'B', total: 2 },
      { key: 'A', total: 1 },
    ])
    expect(dispatch.jobs.write.mock.calls.map(([p]: any) => p.accountId)).toEqual(['B', 'A'])
  })
})
