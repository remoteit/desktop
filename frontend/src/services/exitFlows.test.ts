import { describe, it, expect, vi, beforeEach } from 'vitest'

const { request } = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock('../store', () => ({
  store: { getState: () => ({ ui: {} }), dispatch: { ui: { set: vi.fn(), deprecated: vi.fn() } } },
}))
vi.mock('./remoteit', () => ({ apiRequest: vi.fn((_method, _url, send) => send({ authorization: 'token' })) }))
vi.mock('../helpers/apiHelper', () => ({ getApiURL: () => 'https://api.test/graphql' }))
vi.mock('./Network', () => ({ default: { offline: vi.fn() } }))
vi.mock('axios', () => ({ default: { request, isAxiosError: () => false } }))

import { LOOK_BACK_DAYS, WINDOWS, appendFlows, fetchExitFlows } from './exitFlows'
import type { UserExitFlow } from './exitFlows'

const FLOW: UserExitFlow = {
  id: 'f1',
  exitId: 'E1',
  location: { id: '4c1e1d3a-0000-4000-8000-000000000001', name: 'Portland' },
  start: '2026-11-10T18:00:00.000Z',
  end: '2026-11-10T18:02:00.000Z',
  received: '2026-11-10T18:02:01.000Z',
  accountId: null,
  accountEmail: null,
  sessionId: null,
  proto: 'tcp',
  address: '203.0.113.5',
  port: 40000,
  source: '198.51.100.1:5000',
  clientId: 'C1',
  destination: '93.184.216.34:443',
  up: 1200,
  down: 34000,
  localAccount: '501',
  personId: 'P1',
  personEmail: 'pat@example.com',
}

const answer = (page: any) => ({ data: { data: { exitFlows: page } } })
const sent = (call: number) => request.mock.calls[call][0].data
const NOW = new Date('2026-11-10T19:00:00.000Z')

beforeEach(() => {
  request.mockReset()
})

describe('an API without device sessions', () => {
  it('answers UNSUPPORTED', async () => {
    request.mockResolvedValueOnce({
      data: { errors: [{ message: 'Cannot query field "exitFlows" on type "Query".' }] },
    })
    expect(await fetchExitFlows({ deviceId: 'D1' }, { hours: 24 })).toBe('UNSUPPORTED')
  })
})

describe('a page', () => {
  it('a device’s, over the window ending when it was first read, and the next page from next', async () => {
    request
      .mockResolvedValueOnce(
        answer({ flows: [FLOW], next: 'c1', from: '2026-11-09T19:00:00.000Z', to: NOW.toISOString() })
      )
      .mockResolvedValueOnce(answer({ flows: [], next: null, from: '2026-11-09T19:00:00.000Z', to: NOW.toISOString() }))
    const first = await fetchExitFlows({ deviceId: 'D1' }, { hours: 24, now: NOW })
    expect(first).toEqual({ flows: [FLOW], next: 'c1', from: '2026-11-09T19:00:00.000Z', to: NOW.toISOString() })
    const { query, variables } = sent(0)
    expect(variables).toEqual({ deviceId: 'D1', from: '2026-11-09T19:00:00.000Z', to: NOW.toISOString(), limit: 50 })
    expect(query).toContain('location { id name }')
    await fetchExitFlows({ deviceId: 'D1' }, { hours: 24, now: NOW }, 'c1')
    expect(sent(1).variables).toMatchObject({ deviceId: 'D1', after: 'c1', to: NOW.toISOString() })
  })

  it('a location’s exit’s', async () => {
    request.mockResolvedValueOnce(answer({ flows: [], next: null }))
    expect(await fetchExitFlows({ location: 'L1' }, { hours: 1, now: NOW })).toEqual({
      flows: [],
      next: null,
      from: null,
      to: null,
    })
    expect(sent(0).variables).toMatchObject({ location: 'L1', from: '2026-11-10T18:00:00.000Z' })
  })

  it('a refusal in graphql’s words; an answer without flows an error', async () => {
    request
      .mockResolvedValueOnce({ data: { errors: [{ message: 'the window is at most 31 days' }] } })
      .mockResolvedValueOnce(answer(null))
    expect(await fetchExitFlows({ deviceId: 'D1' }, { hours: 24 })).toEqual({ reason: 'The window is at most 31 days' })
    expect(await fetchExitFlows({ deviceId: 'D1' }, { hours: 24 })).toBe('ERROR')
  })
})

describe('pages put together', () => {
  it('a flow logged twice, on two pages, is shown once', () => {
    const a = { ...FLOW, id: 'a' }
    const b = { ...FLOW, id: 'b' }
    const c = { ...FLOW, id: 'c' }
    expect(appendFlows([a, b], [b, c, c]).map(f => f.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('the windows offered', () => {
  it('reach back 31 days at most — as far as graphql lets people look — the longest the whole of it', () => {
    expect(LOOK_BACK_DAYS).toBe(31)
    expect(Math.max(...WINDOWS)).toBe(LOOK_BACK_DAYS * 24)
    expect(WINDOWS.every(hours => hours > 0 && hours <= LOOK_BACK_DAYS * 24)).toBe(true)
  })
})
