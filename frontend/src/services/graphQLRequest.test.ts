import { describe, expect, it, vi } from 'vitest'

// A batched read of several accounts at once: one the sign-in can't read (an organization locked by its sign-in rule)
// must not discard the accounts that resolved.
const { partial, basic } = vi.hoisted(() => ({ partial: vi.fn(async () => 'PARTIAL'), basic: vi.fn(async () => 'BASIC') }))
vi.mock('./graphQL', () => ({ graphQLPartialRequest: partial, graphQLBasicRequest: basic, graphQLGetErrors: vi.fn() }))
vi.mock('./post', () => ({ post: vi.fn() }))
vi.mock('./graphQLDaemon', () => ({ withoutDeviceSessions: (q: string) => q }))
vi.mock('./jobDevices', () => ({ jobRunsPaged: () => false, setJobRunsPaged: vi.fn() }))
vi.mock('../helpers/jobHelper', () => ({ JOB_PREVIEW_RUNS: 3 }))

import { graphQLFetchOrganizations, graphQLFetchSessions } from './graphQLRequest'

describe('batched per-account reads', () => {
  it.each([
    ['sessions', graphQLFetchSessions],
    ['organizations', graphQLFetchOrganizations],
  ])('%s keep what resolved when one account is refused', async (_, read) => {
    expect(await read(['me', 'locked-org'])).toBe('PARTIAL')
    expect(String((partial.mock.calls.at(-1) as unknown[])[0])).toContain('_1: account(id: "locked-org")')
  })
})
