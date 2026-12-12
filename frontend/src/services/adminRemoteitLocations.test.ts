import { describe, it, expect, vi, beforeEach } from 'vitest'

const { offered, account } = vi.hoisted(() => ({ offered: vi.fn(), account: vi.fn() }))
vi.mock('./graphQLLocations', () => ({ graphQLOfferedLocations: offered, graphQLAccountLocations: account }))
vi.mock('./graphQLDaemon', () => ({ UNSUPPORTED: 'UNSUPPORTED' }))

import { memberNames, remoteitLocations } from './adminRemoteitLocations'

const REMOTEIT = { id: 'R', email: 'ops@remote.it' }
const location = (id: string, name: string, fields: any = {}) =>
  ({ id, name, remoteit: true, owner: REMOTEIT, devices: [], ...fields } as any)

beforeEach(() => {
  offered.mockReset()
  account.mockReset()
})

describe('remoteitLocations', () => {
  it('reads the Remote.It account’s own list, found by the locations offered: those with both roles off too', async () => {
    offered.mockResolvedValue([
      location('P', 'Portland'),
      location('M', 'Mine', { remoteit: false, owner: { id: 'A' } }),
    ])
    account.mockResolvedValue({ own: [location('P', 'Portland'), location('F', 'Frankfurt')], shared: [] })
    const found = await remoteitLocations()
    expect(account).toHaveBeenCalledWith('R')
    expect((found as any[]).map(each => each.id)).toEqual(['F', 'P'])
  })

  it('keeps the offered ones where that account cannot be read', async () => {
    offered.mockResolvedValue([location('P', 'Portland')])
    account.mockResolvedValue('ERROR')
    expect((await remoteitLocations()) as any[]).toEqual([location('P', 'Portland')])
  })

  it('asks no account where none of Remote.It’s is offered', async () => {
    offered.mockResolvedValue([location('M', 'Mine', { remoteit: false })])
    expect(await remoteitLocations()).toEqual([])
    expect(account).not.toHaveBeenCalled()
  })

  it('passes a failed read on', async () => {
    offered.mockResolvedValue('ERROR')
    expect(await remoteitLocations()).toBe('ERROR')
    offered.mockResolvedValue('UNSUPPORTED')
    expect(await remoteitLocations()).toBe('UNSUPPORTED')
  })
})

describe('memberNames', () => {
  it('names each member device, by its id where it has no name', () => {
    expect(
      memberNames([
        location('P', 'Portland', { devices: [{ device: { id: 'D1', name: 'pdx-1' } }] }),
        location('F', 'Frankfurt', { devices: [{ device: { id: 'D2', name: null } }] }),
      ])
    ).toEqual({ D1: 'pdx-1', D2: 'D2' })
  })
})
