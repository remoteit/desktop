import { beforeEach, describe, expect, it, vi } from 'vitest'

const { post, request, changed, endpoints, carries } = vi.hoisted(() => ({
  post: vi.fn(),
  request: vi.fn(),
  changed: vi.fn(async () => undefined),
  endpoints: vi.fn(async () => undefined),
  carries: vi.fn(),
}))
vi.mock('./post', () => ({ post }))
vi.mock('./graphQL', () => ({
  graphQLRequestWithReason: request,
  graphQLGetErrors: (response: any) => response.data?.errors,
}))
vi.mock('./graphQLDaemon', () => ({
  UNSUPPORTED: 'UNSUPPORTED',
  withoutDeviceSessions: (errors: any[] | undefined, marker: string) =>
    !!errors?.some(error => error.message.includes(`"${marker}"`)),
}))
vi.mock('./locationChanges', () => ({ locationsChanged: changed }))
vi.mock('./endpointChanges', () => ({ endpointsChanged: endpoints }))
vi.mock('./deviceCarries', () => ({ setDeviceCarries: carries, deviceCarriesSince: () => () => true }))
vi.mock('./graphQLProxy', () => ({ ENDPOINT_FIELDS: 'id' }))

import {
  graphQLAccountLocations,
  graphQLAddLocationDevice,
  graphQLDeleteLocation,
  graphQLDeviceLocation,
  graphQLLocationCandidates,
  graphQLRemoveLocationDevice,
  graphQLRenameLocation,
  asksConfirm,
  isRefused,
  routeAdaptor,
} from './graphQLLocations'

const LOCATION = {
  id: '4c1e1d3a-0000-4000-8000-000000000001',
  name: 'Office',
  proxy: { host: 'office-acme.example', certificate: { state: 'ready' } },
  devices: [{ device: { id: 'D1', name: 'Mac' }, certificate: { state: 'pending' } }],
  tags: [{ name: 'lab', color: 1, created: '2026-12-01T00:00:00.000Z' }],
}
const done = (field: string, value: unknown) => ({ data: { data: { [field]: value } } })

beforeEach(() => {
  post.mockReset()
  request.mockReset()
  changed.mockClear()
  endpoints.mockClear()
  carries.mockClear()
})

describe('reads', () => {
  it('an account’s locations and those shared with it, each certificate in a word and its tags’ dates as dates', async () => {
    post.mockResolvedValue({ data: { data: { login: { account: { locations: [LOCATION], sharedLocations: [] } } } } })
    const read = await graphQLAccountLocations('A1')
    if (typeof read !== 'object') throw new Error('not read')
    expect(read.shared).toEqual([])
    expect(read.own[0].proxy?.certificate).toBe('ready')
    expect(read.own[0].devices[0].certificate).toBe('pending')
    expect(read.own[0].tags[0].created).toEqual(new Date('2026-12-01T00:00:00.000Z'))
    expect(post.mock.calls[0][0].variables).toEqual({ accountId: 'A1' })
  })

  it('UNSUPPORTED on an API without device sessions; ERROR on another failure', async () => {
    post.mockResolvedValueOnce({ data: { errors: [{ message: 'Cannot query field "location" on type "Device".' }] } })
    expect(await graphQLDeviceLocation('D1')).toBe('UNSUPPORTED')
    post.mockResolvedValueOnce({ data: { errors: [{ message: 'boom' }] } })
    expect(await graphQLDeviceLocation('D1')).toBe('ERROR')
    post.mockResolvedValueOnce('ERROR')
    expect(await graphQLDeviceLocation('D1')).toBe('ERROR')
  })

  it('candidates: a refusal in graphql’s words, and no change said', async () => {
    request.mockResolvedValue({ reason: 'Name the devices: the account has more than 1,000' })
    expect(await graphQLLocationCandidates('L1')).toEqual({
      reason: 'Name the devices: the account has more than 1,000',
    })
    expect(changed).not.toHaveBeenCalled()
  })
})

describe('changes', () => {
  it('answered, refused or failed, every list of locations reads again', async () => {
    request.mockResolvedValueOnce(done('renameLocation', { id: 'L1' }))
    expect(await graphQLRenameLocation('L1', 'Home')).toEqual({ id: 'L1' })
    request.mockResolvedValueOnce({ reason: 'A name can be at most 255 bytes' })
    expect(isRefused(await graphQLRenameLocation('L1', 'x'.repeat(300)))).toBe(true)
    request.mockResolvedValueOnce('ERROR')
    expect(await graphQLRenameLocation('L1', 'Home')).toEqual({ reason: '' })
    expect(changed).toHaveBeenCalledTimes(3)
  })

  it('a delete confirmed changes public addresses too; unconfirmed, not', async () => {
    request.mockResolvedValue(done('deleteLocation', true))
    await graphQLDeleteLocation('L1')
    expect(endpoints).not.toHaveBeenCalled()
    await graphQLDeleteLocation('L1', true)
    expect(endpoints).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[1][1]).toEqual({ location: 'L1', confirm: true })
  })

  it('a membership changed is told: added, it serves one; removed, none; refused, nothing told', async () => {
    request.mockResolvedValueOnce(done('addLocationDevice', { device: { id: 'D1' }, certificate: null }))
    await graphQLAddLocationDevice('L1', 'D1')
    expect(carries).toHaveBeenLastCalledWith('D1', true)
    request.mockResolvedValueOnce(done('removeLocationDevice', true))
    await graphQLRemoveLocationDevice('D1')
    expect(carries).toHaveBeenLastCalledWith('D1', false)
    request.mockResolvedValueOnce({ reason: 'it serves Office, where 1 other device serves it' })
    await graphQLRemoveLocationDevice('D1')
    expect(carries).toHaveBeenCalledTimes(2)
  })
})

describe('a refusal confirm lifts', () => {
  it('graphql’s, ending “with confirm”; no other', () => {
    expect(
      asksConfirm('Office is the exit of 3 devices: turning it off ends their exit — turn it off with confirm')
    ).toBe(true)
    expect(
      asksConfirm('Office’s proxy has 2 public endpoints: taking no public endpoints removes them — do it with confirm')
    ).toBe(true)
    expect(asksConfirm('Office has 2 devices: take them out first')).toBe(false)
    expect(asksConfirm('')).toBe(false)
  })
})

describe('the device list’s route', () => {
  it('Protect on by the location it routes through; off where none; nothing where not asked', () => {
    expect(routeAdaptor({ route: { location: { id: 'L1', name: 'Office' } } })).toEqual({
      protectExit: { id: 'L1', name: 'Office' },
    })
    expect(routeAdaptor({ route: { location: null } })).toEqual({ protectExit: null })
    expect(routeAdaptor({})).toEqual({})
  })
})
