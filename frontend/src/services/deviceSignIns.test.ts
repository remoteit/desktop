import { describe, it, expect, vi, beforeEach } from 'vitest'

const { request } = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock('../store', () => ({
  store: { getState: () => ({ ui: {} }), dispatch: { ui: { set: vi.fn(), deprecated: vi.fn() } } },
}))
vi.mock('./remoteit', () => ({ apiRequest: vi.fn((_method, _url, send) => send({ authorization: 'token' })) }))
vi.mock('../helpers/apiHelper', () => ({ getApiURL: () => 'https://api.test/graphql' }))
vi.mock('./Network', () => ({ default: { offline: vi.fn() } }))
vi.mock('axios', () => ({ default: { request, isAxiosError: () => false } }))

import { graphQLDeviceSignIns, portalUserModeServed, resetDeviceSignIns } from './deviceSignIns'

// Sign-ins per OS account (graphql-api docs/PROXY-GROUPS.md §15): Device.signIns, for whoever manages the device.
const pat = {
  account: '501',
  name: 'pat',
  person: { id: 'PAT', email: 'pat@example.com' },
  since: '2026-11-10T20:00:00Z',
  manages: true,
}
const sam = {
  account: 'S-1-5-21-1-2-3-1013',
  name: 'DESKTOP-7\\sam',
  person: { id: 'SAM', email: null },
  since: null,
  manages: false,
}
const sent = (call: number) => request.mock.calls[call][0].data

beforeEach(() => {
  request.mockReset()
  resetDeviceSignIns()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('a device’s sign-ins per account', () => {
  it('each account, its name, the person, since when, and whether they manage the device', async () => {
    request.mockResolvedValueOnce({ data: { data: { login: { device: [{ id: 'LAPTOP', signIns: [pat, sam] }] } } } })
    expect(await graphQLDeviceSignIns('LAPTOP')).toEqual([pat, sam])
    expect(request).toHaveBeenCalledTimes(1)
    expect(sent(0).query).toContain('signIns { account name person { id email } since manages }')
    expect(sent(0).variables).toEqual({ id: ['LAPTOP'] })
  })

  it('every part of a page asking at once: one read', async () => {
    request.mockResolvedValueOnce({ data: { data: { login: { device: [{ id: 'LAPTOP', signIns: [] }] } } } })
    const [a, b] = await Promise.all([graphQLDeviceSignIns('LAPTOP'), graphQLDeviceSignIns('LAPTOP')])
    expect(a).toEqual([])
    expect(b).toEqual([])
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('a device not managed, or an error: none', async () => {
    request.mockResolvedValueOnce({ data: { data: { login: { device: [{ id: 'LAPTOP', signIns: null }] } } } })
    expect(await graphQLDeviceSignIns('LAPTOP')).toBeNull()
    request.mockResolvedValueOnce({ data: { errors: [{ message: 'Device not found' }] } })
    expect(await graphQLDeviceSignIns('LAPTOP')).toBeNull()
  })
})

describe('user mode per account, chosen in the portal', () => {
  const schema = (names: string[]) => ({ data: { data: { device: { fields: names.map(name => ({ name })) } } } })

  it('offered where the API has both its fields, read once', async () => {
    request.mockResolvedValueOnce(schema(['signIns', 'portalUserMode', 'userModeEligibility']))
    expect(await portalUserModeServed()).toBe(true)
    expect(await portalUserModeServed()).toBe(true)
    expect(request).toHaveBeenCalledTimes(1)
    resetDeviceSignIns()
    request.mockResolvedValueOnce(schema(['signIns', 'portalUserMode']))
    expect(await portalUserModeServed()).toBe(false)
  })

  it('a probe that failed says so, and is asked again', async () => {
    request
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(schema(['portalUserMode', 'userModeEligibility']))
    expect(await portalUserModeServed()).toBe('ERROR')
    expect(await portalUserModeServed()).toBe(true)
  })
})
