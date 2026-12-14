import { describe, it, expect, vi, beforeEach } from 'vitest'

const { post } = vi.hoisted(() => ({ post: vi.fn() }))
vi.mock('./post', () => ({ post }))
vi.mock('./graphQL', () => ({ graphQLGetErrors: (response: any) => response.data?.errors }))
vi.mock('./graphQLDaemon', () => ({
  UNSUPPORTED: 'UNSUPPORTED',
  withoutDeviceSessions: (errors: any[] | undefined, marker: string) =>
    !!errors?.some(error => error.message.includes(`"${marker}"`)),
}))

import { graphQLProxyAccess } from './graphQLProxyAccess'

const PAGE = { items: [], hasMore: false, last: null }
const sent = () => post.mock.calls[post.mock.calls.length - 1][0]

beforeEach(() => post.mockReset().mockResolvedValue({ data: { data: { proxyAccess: PAGE, adminProxyAccess: PAGE } } }))

describe('a proxy server’s access log', () => {
  it('a location’s, a service’s or a device’s, by proxyAccess', async () => {
    expect(await graphQLProxyAccess({ location: 'L1' }, ['refused'])).toEqual(PAGE)
    expect(sent().query).toContain('proxyAccess(serviceId: $serviceId, location: $location')
    expect(sent().variables).toEqual({ location: 'L1', outcomes: ['refused'], size: 50 })
    await graphQLProxyAccess({ serviceId: 'S1' })
    expect(sent().variables).toEqual({ serviceId: 'S1', size: 50 })
  })

  it('staff’s: the pool’s, one location’s or one device’s, by adminProxyAccess', async () => {
    await graphQLProxyAccess({ admin: true, location: 'L1' }, undefined, 'cursor', 20)
    expect(sent().query).toContain('adminProxyAccess(location: $location, deviceId: $deviceId')
    expect(sent().variables).toEqual({ location: 'L1', after: 'cursor', size: 20 })
    await graphQLProxyAccess({ admin: true })
    expect(sent().variables).toEqual({ size: 50 })
  })

  it('none from an API without it, and an error is one', async () => {
    post.mockResolvedValueOnce({ data: { errors: [{ message: 'Cannot query field "proxyAccess" on type "Query".' }] } })
    expect(await graphQLProxyAccess({ location: 'L1' })).toBe('UNSUPPORTED')
    post.mockResolvedValueOnce({ data: { errors: [{ message: 'no' }] } })
    expect(await graphQLProxyAccess({ location: 'L1' })).toBe('ERROR')
    post.mockResolvedValueOnce('ERROR')
    expect(await graphQLProxyAccess({ location: 'L1' })).toBe('ERROR')
  })
})
