import { describe, it, expect, vi } from 'vitest'

const { withReason } = vi.hoisted(() => ({ withReason: vi.fn() }))
vi.mock('./graphQL', () => ({ graphQLRequestWithReason: withReason, graphQLGetErrors: vi.fn() }))
vi.mock('./post', () => ({ post: vi.fn() }))
vi.mock('./graphQLDaemon', () => ({ UNSUPPORTED: 'UNSUPPORTED', withoutDeviceSessions: () => false }))

import { graphQLAddExitDevice, graphQLAddProxyDevice, graphQLRunAction, RunAction } from './graphQLDeviceRuns'
import { askDeviceCarries, deviceCarries, deviceRunsRead, subscribeDeviceCarries } from './deviceCarries'
import { forgetAccounts } from '../models/accountScope'

const answers = (field: string, runs: object) => withReason.mockResolvedValueOnce({ data: { data: { [field]: runs } } })
const EXIT = { exit: { id: 'D1' }, proxy: null }
const PROXY = { exit: null, proxy: { id: 'D1' } }
const NONE = { exit: null, proxy: null }

describe('whether a device carries an exit or a proxy is told by every change to what it runs', () => {
  it('added to an exit or a proxy, wherever from: carries, and whoever shows it is told', async () => {
    const told = vi.fn()
    const stop = subscribeDeviceCarries(told)
    expect(deviceCarries('D1')).toBeUndefined()
    answers('addExitDevice', EXIT)
    await graphQLAddExitDevice('E1', 'D1')
    expect(deviceCarries('D1')).toBe(true)
    expect(told).toHaveBeenCalledTimes(1)
    answers('addProxyDevice', PROXY)
    await graphQLAddProxyDevice('P1', 'D2')
    expect(deviceCarries('D2')).toBe(true)
    stop()
  })

  it.each(
    (['device', 'proxy', 'exit'] as const).flatMap(scope =>
      (['DRAIN', 'UNDRAIN', 'RETIRE', 'REMOVE'] as RunAction[]).map(action => [scope, action] as const)
    )
  )('%s %s: what the device runs after is what stands', async (scope, action) => {
    answers('addExitDevice', EXIT)
    await graphQLAddExitDevice('E1', 'D3')
    withReason.mockImplementationOnce(async (mutation: string) => {
      const field = /mutation (\w+)/.exec(mutation)![1]
      return { data: { data: { [field]: action === 'REMOVE' ? NONE : EXIT } } }
    })
    await graphQLRunAction(scope, 'D3', action)
    expect(deviceCarries('D3')).toBe(action !== 'REMOVE')
  })

  it('a change refused, or one that failed, tells nothing', async () => {
    answers('addExitDevice', EXIT)
    await graphQLAddExitDevice('E1', 'D4')
    withReason.mockResolvedValueOnce({ reason: 'It is the last device in service' })
    await graphQLRunAction('exit', 'D4', 'REMOVE')
    withReason.mockResolvedValueOnce('ERROR')
    await graphQLRunAction('exit', 'D4', 'REMOVE')
    expect(deviceCarries('D4')).toBe(true)
  })

  it('a read made before a change, answering after it, lands nowhere', async () => {
    let answer: (runs: any) => void = () => {}
    const asking = askDeviceCarries('D5', () => new Promise(resolve => (answer = resolve)))
    answers('addExitDevice', EXIT)
    await graphQLAddExitDevice('E1', 'D5')
    answer(NONE)
    await asking
    expect(deviceCarries('D5')).toBe(true)
  })

  it('the runs page’s read, begun before a change made elsewhere and answering after it, lands nowhere too', async () => {
    answers('addExitDevice', EXIT)
    await graphQLAddExitDevice('E1', 'D7')
    const tell = deviceRunsRead('D7')
    withReason.mockResolvedValueOnce({ data: { data: { removeExitDevice: NONE } } })
    await graphQLRunAction('exit', 'D7', 'REMOVE')
    tell(EXIT as any)
    expect(deviceCarries('D7')).toBe(false)
    // One begun since is kept, and so is one after another read: reads stand in for no change.
    deviceRunsRead('D7')(EXIT as any)
    expect(deviceCarries('D7')).toBe(true)
    const older = deviceRunsRead('D7')
    deviceRunsRead('D7')(NONE)
    older(NONE)
    expect(deviceCarries('D7')).toBe(false)
  })

  it('a change answered after the cache was dropped (signed out, another role) tells nothing: the device is asked again', async () => {
    let answer: (result: any) => void = () => {}
    withReason.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
    const adding = graphQLAddExitDevice('E1', 'D6')
    forgetAccounts(['ACCOUNT'])
    answer({ data: { data: { addExitDevice: EXIT } } })
    expect(await adding).toEqual({ runs: EXIT })
    expect(deviceCarries('D6')).toBeUndefined()
  })
})
