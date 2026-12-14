import { describe, it, expect, vi, beforeEach } from 'vitest'

const { post } = vi.hoisted(() => ({ post: vi.fn() }))
vi.mock('./post', () => ({ post }))
vi.mock('./graphQL', () => ({ graphQLGetErrors: (response: any) => response.data?.errors }))
vi.mock('./graphQLDaemon', () => ({
  UNSUPPORTED: 'UNSUPPORTED',
  withoutDeviceSessions: (errors: any[] | undefined, marker: string) =>
    !!errors?.some(error => error.message.includes(`"${marker}"`)),
}))
vi.mock('./graphQLProxy', () => ({ ENDPOINT_FIELDS: 'id location { id name }' }))
import { graphQLPublicAddresses, publicAddressesOf } from './graphQLPublicAddresses'

const endpoint = (id: string, created: string) => ({
  id,
  serviceId: 'S',
  location: {
    id: 'L',
    name: 'Portland',
    remoteit: true,
    settings: { policy: 'STAGE' as const },
    proxy: { host: 'pdx1a-r3.example', local: false },
  },
  kind: 'https' as const,
  lifetime: 'permanent' as const,
  access: 'signed-in' as const,
  lockedIp: null,
  allow: null,
  host: `${id}.example`,
  port: null,
  url: `https://${id}.example`,
  localAddresses: [],
  created,
  createdBy: null,
  expires: null,
  webAddress: false,
})

describe('publicAddressesOf', () => {
  it('lists every service’s addresses across devices, by device then service then age', () => {
    const read = publicAddressesOf({
      total: 3,
      items: [
        { id: 'D2', name: 'nas', services: [{ id: 'S2', name: 'Web', endpoints: [endpoint('b', '2026-11-02')] }] },
        {
          id: 'D1',
          name: 'gateway',
          services: [
            { id: 'S1', name: 'SSH', endpoints: [] },
            { id: 'S3', name: 'Admin', endpoints: [endpoint('c', '2026-11-03'), endpoint('a', '2026-11-01')] },
          ],
        },
        { id: 'D3', name: 'pi', services: null },
      ],
    })
    expect(read.addresses.map(address => [address.id, address.device.name, address.service.name])).toEqual([
      ['a', 'gateway', 'Admin'],
      ['c', 'gateway', 'Admin'],
      ['b', 'nas', 'Web'],
    ])
    expect(read.devices).toBe(3)
    expect(read.total).toBe(3)
  })

  it('is empty when nothing has an address, and says when the account has more devices than were read', () => {
    const read = publicAddressesOf({
      total: 2500,
      items: [{ id: 'D', name: 'pi', services: [{ id: 'S', name: 'Web' }] }],
    })
    expect(read.addresses).toEqual([])
    expect(read.total).toBeGreaterThan(read.devices)
    expect(publicAddressesOf(null)).toEqual({ addresses: [], devices: 0, total: 0 })
  })
})

describe('graphQLPublicAddresses', () => {
  beforeEach(() => post.mockReset())

  it('reads the account’s devices once, their services’ endpoints with them', async () => {
    post.mockResolvedValue({ data: { data: { login: { account: { devices: { total: 0, items: [] } } } } } })
    expect(await graphQLPublicAddresses('A1')).toEqual({ addresses: [], devices: 0, total: 0 })
    expect(post).toHaveBeenCalledTimes(1)
    const { query, variables } = post.mock.calls[0][0]
    expect(variables).toEqual({ accountId: 'A1', size: 1000 })
    expect(query).toContain('endpoints { id location { id name } }')
  })

  it('none from an API without them, and an error is one', async () => {
    post.mockResolvedValueOnce({ data: { errors: [{ message: 'Cannot query field "endpoints" on type "Service".' }] } })
    expect(await graphQLPublicAddresses()).toBe('UNSUPPORTED')
    post.mockResolvedValueOnce({ data: { errors: [{ message: 'no' }] } })
    expect(await graphQLPublicAddresses()).toBe('ERROR')
    post.mockResolvedValueOnce('ERROR')
    expect(await graphQLPublicAddresses()).toBe('ERROR')
  })
})
