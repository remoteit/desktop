import { describe, it, expect, vi, beforeEach } from 'vitest'

const { offered, route } = vi.hoisted(() => ({ offered: vi.fn(), route: vi.fn() }))
vi.mock('../../services/graphQLLocations', () => ({ graphQLOfferedLocations: offered, graphQLDeviceRoute: route }))

import { readCloudExits } from './readCloudExits'

// The engine names an exit by its location's id; the account's reads are joined to its list by that id.
const PDX = '6b1c0a52-34a4-4b8e-9f1e-0d2c5a7e9b10'
const OFFICE = '1f7d3e8a-5c2b-4a69-8d0e-3b4c5d6e7f80'
const OLD = '9d8c7b6a-5f4e-4d3c-8b2a-1a0b9c8d7e6f'
const two = { devices: 2, carrying: 2, healthy: 2, draining: 0 }
const one = { devices: 1, carrying: 1, healthy: 1, draining: 0 }
// Remote.It's Portland keeps the stage's policy (its exit traffic charged as the stage's); the others, none.
const location = (id: string, serving: any, policy = id === PDX ? 'STAGE' : 'NONE') => ({
  id,
  name: id,
  settings: { policy },
  exit: { offered: true, dormant: false, serving },
})
const routed = (fields: any) => ({ location: null, through: null, dormant: false, ...fields })

beforeEach(() => {
  offered.mockReset()
  route.mockReset()
})

describe('what the account knows of the machine’s exits', () => {
  it('each offered location’s exit counted, and the member of the one in use', async () => {
    offered.mockResolvedValue([location(PDX, two), location(OFFICE, one)])
    route.mockResolvedValue(routed({ location: location(PDX, two), through: { id: 'E2', name: 'e2' } }))
    const exits = await readCloudExits('MAC')
    expect(offered).toHaveBeenCalledWith('MAC')
    expect(route).toHaveBeenCalledWith('MAC')
    expect([...exits!.serving]).toEqual([
      [PDX, two],
      [OFFICE, one],
    ])
    expect(exits!.inUse).toEqual({ id: PDX, through: { id: 'E2', name: 'e2' }, serving: two })
    expect([...exits!.charged!]).toEqual([PDX])
  })

  it('charged by the location’s policy, whoever owns it: the one in use too, though no longer offered', async () => {
    offered.mockResolvedValue([location(OFFICE, one, 'STAGE'), location(PDX, two, 'NONE')])
    route.mockResolvedValue(routed({ location: location(OLD, one, 'STAGE') }))
    expect([...(await readCloudExits('MAC'))!.charged!].sort()).toEqual([OFFICE, OLD].sort())
  })

  it('a location offered for its proxy server alone is no exit', async () => {
    offered.mockResolvedValue([{ id: OFFICE, name: 'Office', settings: { policy: 'NONE' }, exit: null }])
    route.mockResolvedValue(routed({}))
    expect((await readCloudExits('MAC'))!.serving.has(OFFICE)).toBe(false)
  })

  it('the one in use counted though no longer offered; none in use, none said', async () => {
    offered.mockResolvedValue([])
    route.mockResolvedValue(routed({ location: location(OLD, one) }))
    let exits = await readCloudExits('MAC')
    expect(exits!.serving.get(OLD)).toEqual(one)
    expect(exits!.inUse).toEqual({ id: OLD, through: null, serving: one })
    route.mockResolvedValue(routed({}))
    exits = await readCloudExits('MAC')
    expect(exits!.inUse).toBeNull()
  })

  it('what one read gives where the other fails; nothing where both do', async () => {
    offered.mockResolvedValue('ERROR')
    route.mockResolvedValue(routed({ location: location(PDX, two) }))
    expect([...(await readCloudExits('MAC'))!.serving]).toEqual([[PDX, two]])
    offered.mockResolvedValue([location(PDX, two)])
    route.mockResolvedValue('UNSUPPORTED')
    expect((await readCloudExits('MAC'))!.inUse).toBeNull()
    offered.mockResolvedValue('UNSUPPORTED')
    route.mockResolvedValue('ERROR')
    expect(await readCloudExits('MAC')).toBeNull()
  })
})
