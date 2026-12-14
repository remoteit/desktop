import { describe, it, expect, vi } from 'vitest'

const { withReason } = vi.hoisted(() => ({ withReason: vi.fn() }))
vi.mock('./graphQL', () => ({ graphQLRequestWithReason: withReason, graphQLGetErrors: vi.fn() }))
vi.mock('./post', () => ({ post: vi.fn() }))
vi.mock('./graphQLDaemon', () => ({ UNSUPPORTED: 'UNSUPPORTED', withoutDeviceSessions: () => false }))

import {
  MemberAction,
  graphQLAddLocationDevice,
  graphQLMemberAction,
  graphQLRemoveLocationDevice,
} from './graphQLLocations'
import { askDeviceCarries, deviceCarries, deviceMemberRead, subscribeDeviceCarries } from './deviceCarries'
import { forgetAccounts } from '../models/accountScope'

const MEMBER = { device: { id: 'D1', name: 'd1' }, serves: ['EXIT'], refusals: [], state: 'ACTIVE', checks: [] }
const answers = (field: string, value: unknown) =>
  withReason.mockResolvedValueOnce({ data: { data: { [field]: value } } })
const add = async (deviceId: string) => {
  answers('addLocationDevice', MEMBER)
  await graphQLAddLocationDevice('L1', deviceId)
}

describe('whether a device serves a location is told by every change to its membership', () => {
  it('added to a location, wherever from: a member, and whoever shows it is told', async () => {
    const told = vi.fn()
    const stop = subscribeDeviceCarries(told)
    expect(deviceCarries('D1')).toBeUndefined()
    await add('D1')
    expect(deviceCarries('D1')).toBe(true)
    expect(told).toHaveBeenCalledTimes(1)
    stop()
  })

  it.each(['DRAIN', 'UNDRAIN', 'RETIRE'] as MemberAction[])('%s: still a member', async action => {
    await add('D2')
    withReason.mockImplementationOnce(async (mutation: string) => {
      const field = /mutation (\w+)/.exec(mutation)![1]
      return { data: { data: { [field[0].toLowerCase() + field.slice(1)]: { ...MEMBER, state: 'RETIRED' } } } }
    })
    await graphQLMemberAction('D2', action)
    expect(deviceCarries('D2')).toBe(true)
  })

  it('removed: no longer a member', async () => {
    await add('D3')
    answers('removeLocationDevice', true)
    await graphQLRemoveLocationDevice('D3')
    expect(deviceCarries('D3')).toBe(false)
  })

  it('a change refused, or one that failed, tells nothing', async () => {
    await add('D4')
    withReason.mockResolvedValueOnce({ reason: 'it serves Office, where 1 other device serves it' })
    await graphQLRemoveLocationDevice('D4')
    withReason.mockResolvedValueOnce('ERROR')
    await graphQLRemoveLocationDevice('D4')
    expect(deviceCarries('D4')).toBe(true)
  })

  it('a read made before a change, answering after it, lands nowhere', async () => {
    let answer: (member: any) => void = () => {}
    const asking = askDeviceCarries('D5', () => new Promise(resolve => (answer = resolve)))
    await add('D5')
    answer(null)
    await asking
    expect(deviceCarries('D5')).toBe(true)
  })

  it('a page’s read, begun before a change made elsewhere and answering after it, lands nowhere too', async () => {
    await add('D7')
    const tell = deviceMemberRead('D7')
    answers('removeLocationDevice', true)
    await graphQLRemoveLocationDevice('D7')
    tell(MEMBER as any)
    expect(deviceCarries('D7')).toBe(false)
    // One begun since is kept, and so is one after another read: reads stand in for no change.
    deviceMemberRead('D7')(MEMBER as any)
    expect(deviceCarries('D7')).toBe(true)
    const older = deviceMemberRead('D7')
    deviceMemberRead('D7')(null)
    older(null)
    expect(deviceCarries('D7')).toBe(false)
  })

  it('a read that failed is asked again; one the API cannot answer says not a member', async () => {
    await askDeviceCarries('D8', async () => 'ERROR')
    expect(deviceCarries('D8')).toBe(false)
    const read = vi.fn(async () => MEMBER as any)
    await askDeviceCarries('D8', read)
    expect(read).toHaveBeenCalledTimes(1)
    expect(deviceCarries('D8')).toBe(true)
    await askDeviceCarries('D9', async () => 'UNSUPPORTED')
    expect(deviceCarries('D9')).toBe(false)
  })

  it('a change answered after the cache was dropped (signed out, another role) tells nothing: the device is asked again', async () => {
    let answer: (result: any) => void = () => {}
    withReason.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
    const adding = graphQLAddLocationDevice('L1', 'D6')
    forgetAccounts(['ACCOUNT'])
    answer({ data: { data: { addLocationDevice: MEMBER } } })
    expect(await adding).toMatchObject({ device: { id: 'D1' } })
    expect(deviceCarries('D6')).toBeUndefined()
  })
})
