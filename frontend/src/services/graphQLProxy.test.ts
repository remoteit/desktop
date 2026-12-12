import { beforeEach, describe, expect, it, vi } from 'vitest'

const { post } = vi.hoisted(() => ({ post: vi.fn() }))
vi.mock('./post', () => ({ post }))
vi.mock('./graphQL', () => ({
  graphQLBasicRequest: vi.fn(),
  graphQLRequestWithReason: vi.fn(),
  graphQLGetErrors: (response: any) => response.data?.errors,
}))
vi.mock('../store', () => ({ store: { getState: () => ({}) } }))
vi.mock('./elsewhere', () => ({ FAILED: 'ERROR', findElsewhere: vi.fn() }))

vi.mock('./graphQLDaemon', () => ({
  UNSUPPORTED: 'UNSUPPORTED',
  withoutDeviceSessions: (errors: any[] | undefined, marker: string) =>
    !!errors?.some(error => error.message.includes(`"${marker}"`)),
}))

import { endpointAddress, graphQLServiceEndpoints } from './graphQLProxy'

const lacks = (field: string, type: string) => ({
  data: { errors: [{ message: `Cannot query field "${field}" on type "${type}".` }] },
})
const answer = (endpoints: unknown) => ({
  data: { data: { login: { device: [{ services: [{ id: 'S2' }, { id: 'S1', endpoints }] }] } } },
})

beforeEach(() => post.mockReset())

describe('a service’s endpoints', () => {
  it('each with its location and that location’s proxy, and which is its web address', async () => {
    const endpoint = {
      id: 'E1',
      location: { id: 'L1', name: 'Office', remoteit: false, settings: { policy: 'NONE' }, proxy: null },
      webAddress: true,
    }
    post.mockResolvedValue(answer([endpoint]))
    expect(await graphQLServiceEndpoints('D1', 'S1')).toEqual([endpoint])
    const { query, variables } = post.mock.calls[0][0]
    expect(variables).toEqual({ id: ['D1'] })
    expect(query).toContain('location { id name remoteit settings { policy } proxy { host local } }')
    expect(query).toContain('webAddress')
    expect(query).not.toMatch(/\bproxy \{ id/)
  })

  it('none for a service the device does not list', async () => {
    post.mockResolvedValue(answer([]))
    expect(await graphQLServiceEndpoints('D1', 'S9')).toEqual([])
  })

  it('are none from an API without them, and an error is one', async () => {
    post.mockResolvedValueOnce(lacks('endpoints', 'Service'))
    expect(await graphQLServiceEndpoints('D1', 'S1')).toBe('UNSUPPORTED')
    post.mockResolvedValueOnce({ data: { errors: [{ message: 'no' }] } })
    expect(await graphQLServiceEndpoints('D1', 'S1')).toBe('ERROR')
    post.mockResolvedValueOnce('ERROR')
    expect(await graphQLServiceEndpoints('D1', 'S1')).toBe('ERROR')
  })
})

describe('where an endpoint is reached', () => {
  it('an https one’s whole url; a tcp or udp one’s host and port', () => {
    expect(endpointAddress({ kind: 'https', url: 'https://pi.example.com', host: 'x', port: null })).toBe(
      'https://pi.example.com'
    )
    expect(endpointAddress({ kind: 'tcp', url: 'tcp://gw.example.com:30001', host: 'x', port: 1 })).toBe(
      'gw.example.com:30001'
    )
    expect(endpointAddress({ kind: 'udp', url: '', host: 'gw.example.com', port: 30002 })).toBe('gw.example.com:30002')
  })
})
