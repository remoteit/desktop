import { describe, it, expect, vi, beforeEach } from 'vitest'

const { ui } = vi.hoisted(() => ({ ui: { set: vi.fn() } }))

vi.mock('./Network', () => ({ default: { on: vi.fn(), off: vi.fn() } }))
vi.mock('../store', () => ({ store: { getState: vi.fn() }, dispatch: { ui } }))
vi.mock('../selectors/devices', () => ({ selectDeviceModelAttributes: vi.fn() }))

import cloudSync from './CloudSync'

describe('CloudSync — call', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it.each([
    ['in parallel', true],
    ['in sequence', false],
  ])('runs every fetch %s when one of them throws', async (_, parallel) => {
    const before = vi.fn()
    const failing = vi.fn(async () => {
      throw new TypeError("Cannot read properties of null (reading 'id')")
    })
    const after = vi.fn()

    await expect(cloudSync.call([before, failing, after], parallel)).resolves.toBeUndefined()

    expect(before).toHaveBeenCalled()
    expect(failing).toHaveBeenCalled()
    expect(after).toHaveBeenCalled()
    expect(console.error).toHaveBeenCalledTimes(1)
    expect(ui.set).toHaveBeenLastCalledWith({ fetching: false })
  })
})
