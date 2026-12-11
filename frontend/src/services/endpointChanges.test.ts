import { describe, it, expect, vi, beforeEach } from 'vitest'

const { basic, withReason } = vi.hoisted(() => ({ basic: vi.fn(), withReason: vi.fn() }))
vi.mock('./graphQL', () => ({
  graphQLBasicRequest: basic,
  graphQLRequestWithReason: withReason,
  graphQLGetErrors: vi.fn(),
}))
vi.mock('./post', () => ({ post: vi.fn() }))
vi.mock('./graphQLDaemon', () => ({ UNSUPPORTED: 'UNSUPPORTED', withoutDeviceSessions: () => false }))
vi.mock('./graphQLDeviceRuns', () => ({ PROXY_DEVICE_FIELDS: '' }))

import {
  graphQLCreateEndpoint,
  graphQLDeleteProxy,
  graphQLMoveProxyEndpoints,
  graphQLRemoveEndpoint,
  graphQLSetProxyPublicEndpoints,
} from './graphQLProxy'
import { endpointsChanged, endpointsRead, followEndpoints } from './endpointChanges'

const NEW = { kind: 'https', access: 'signed-in', lifetime: 'permanent' } as const

describe('every list of endpoints reads again when one is made, removed or moved', () => {
  const read = vi.fn(async () => {})
  let stop = () => {}
  beforeEach(() => {
    read.mockClear()
    stop()
    stop = followEndpoints(read)
  })

  it('made or removed: every list reads again, and the change is answered without waiting for them', async () => {
    let landed = () => {}
    read.mockImplementationOnce(() => new Promise<void>(resolve => (landed = resolve)))
    basic.mockResolvedValue({ data: { data: { createEndpoint: { id: 'E1', url: 'https://e1.example' } } } })
    // The Connect button opens the address it made: a list still reading does not hold it.
    const made: any = await graphQLCreateEndpoint('S1', NEW)
    expect(made.data.data.createEndpoint.url).toBe('https://e1.example')
    expect(read).toHaveBeenCalledTimes(1)
    // Whoever shows a list waits for it before the list is used again.
    let shown = false
    const waiting = endpointsRead().then(() => (shown = true))
    await Promise.resolve()
    expect(shown).toBe(false)
    landed()
    await waiting

    await graphQLRemoveEndpoint('E1')
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('a change that failed reads them again too: its answer lost, it may have been made', async () => {
    basic.mockResolvedValue('ERROR')
    expect(await graphQLCreateEndpoint('S1', NEW)).toBe('ERROR')
    expect(await graphQLRemoveEndpoint('E1')).toBe('ERROR')
    expect(read).toHaveBeenCalledTimes(2)
    basic.mockRejectedValueOnce(new Error('offline'))
    await expect(graphQLRemoveEndpoint('E1')).rejects.toThrow('offline')
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('moved to another proxy: read again once the move is asked for, not when it is only said', async () => {
    withReason.mockResolvedValueOnce({ data: { data: { moveProxyEndpoints: { addresses: [], applied: false } } } })
    await graphQLMoveProxyEndpoints('P1', 'P2', false)
    expect(read).not.toHaveBeenCalled()
    withReason.mockResolvedValueOnce({ data: { data: { moveProxyEndpoints: { addresses: [], applied: true } } } })
    expect(await graphQLMoveProxyEndpoints('P1', 'P2', true)).toEqual({ addresses: [], applied: true })
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('a proxy deleted or closed to public addresses with those it had: read again; asked without, nothing changes', async () => {
    withReason.mockResolvedValue({ data: { data: {} } })
    await graphQLDeleteProxy('P1', false)
    await graphQLSetProxyPublicEndpoints('P1', false, false)
    await graphQLSetProxyPublicEndpoints('P1', true, true)
    expect(read).not.toHaveBeenCalled()
    await graphQLDeleteProxy('P1', true)
    await graphQLSetProxyPublicEndpoints('P1', false, true)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('whoever waits for the lists waits for a change said meanwhile too', async () => {
    const landing: (() => void)[] = []
    read.mockImplementation(() => new Promise<void>(resolve => landing.push(resolve)))
    void endpointsChanged()
    let shown = false
    const waiting = endpointsRead().then(() => (shown = true))
    void endpointsChanged()
    landing[0]()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(shown).toBe(false)
    landing[1]()
    await waiting
    read.mockImplementation(async () => {})
  })

  it('a list that fails to read stops no other, and one no longer shown follows nothing', async () => {
    const other = vi.fn(() => {
      throw new Error('offline')
    })
    const stopOther = followEndpoints(other)
    await endpointsChanged()
    expect(read).toHaveBeenCalledTimes(1)
    stopOther()
    stop()
    await endpointsChanged()
    expect(read).toHaveBeenCalledTimes(1)
    expect(other).toHaveBeenCalledTimes(1)
  })
})
