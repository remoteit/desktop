import { describe, it, expect, vi, beforeEach } from 'vitest'

const { request } = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock('../store', () => ({
  store: { getState: () => ({ ui: {} }), dispatch: { ui: { set: vi.fn(), deprecated: vi.fn() } } },
}))
vi.mock('./remoteit', () => ({ apiRequest: vi.fn((_method, _url, send) => send({ authorization: 'token' })) }))
vi.mock('../helpers/apiHelper', () => ({ getApiURL: () => 'https://api.test/graphql' }))
vi.mock('./Network', () => ({ default: { offline: vi.fn() } }))
vi.mock('axios', () => ({ default: { request, isAxiosError: () => false } }))

import { fetchAdminExitFlows, flowOpener } from './adminExitFlows'

const FLOW = {
  exitId: 'X1',
  location: { id: 'L1', name: 'Portland' },
  start: '2026-11-10T18:00:00.000Z',
  end: '2026-11-10T18:02:00.000Z',
  account: { id: 'A1', email: 'owner@example.com' },
  clientId: 'C1',
  destination: '93.184.216.34:443',
  up: 1200,
  down: 34000,
  localAccount: '501',
  person: { id: 'P1', email: 'pat@example.com' },
}

const answer = (found: any) => ({ data: { data: { adminExitFlows: found } } })
const sent = (call: number) => request.mock.calls[call][0].data
const AT = new Date('2026-11-10T18:01:00.000Z')

beforeEach(() => request.mockReset())

describe('a lookup', () => {
  it('passes only what was asked and gives the flows found, each with its location', async () => {
    request.mockResolvedValueOnce(
      answer({ flows: [FLOW], truncated: false, from: '2026-11-10T17:46:00.000Z', to: '2026-11-10T18:16:00.000Z' })
    )
    const found = await fetchAdminExitFlows({ at: AT, address: ' 203.0.113.7 ', withinMinutes: 15 })
    expect(found).toEqual({
      flows: [FLOW],
      truncated: false,
      from: '2026-11-10T17:46:00.000Z',
      to: '2026-11-10T18:16:00.000Z',
    })
    const { query, variables } = sent(0)
    expect(variables).toEqual({ at: '2026-11-10T18:01:00.000Z', address: '203.0.113.7', withinMinutes: 15 })
    expect(query).toContain('adminExitFlows(at: $at, address: $address, port: $port')
    expect(query).toContain('exitId location { id name }')
    expect(query).toContain('localAccount person { id email }')
  })

  it('says when more matched than were given', async () => {
    request.mockResolvedValueOnce(answer({ flows: [], truncated: true, from: null, to: null }))
    expect(await fetchAdminExitFlows({ at: AT, port: 443, limit: 1000 })).toEqual({
      flows: [],
      truncated: true,
      from: null,
      to: null,
    })
    expect(sent(0).variables).toEqual({ at: AT.toISOString(), port: 443, limit: 1000 })
  })

  it('a refusal in graphql’s words', async () => {
    request.mockResolvedValueOnce({ data: { errors: [{ message: 'this stage keeps no exit flow log' }] } })
    expect(await fetchAdminExitFlows({ at: AT, port: 443 })).toEqual({ reason: 'This stage keeps no exit flow log' })
  })

  it('an answer without its flows is an error', async () => {
    request.mockResolvedValueOnce(answer(null))
    expect(await fetchAdminExitFlows({ at: AT, port: 443 })).toBe('ERROR')
  })
})

describe('who opened a flow', () => {
  it('the person on their OS account, by email, else by ID', () => {
    expect(flowOpener(FLOW)).toBe('pat@example.com on account 501')
    expect(flowOpener({ ...FLOW, person: { id: 'P1', email: null } })).toBe('P1 on account 501')
  })

  it('the OS account alone where no one was signed in; the person alone where the account was not said', () => {
    expect(flowOpener({ localAccount: 'S-1-5-21-1-1001', person: null })).toBe('OS account S-1-5-21-1-1001')
    expect(flowOpener({ person: { id: 'P1', email: 'pat@example.com' } })).toBe('pat@example.com')
    expect(flowOpener({})).toBeNull()
  })
})
