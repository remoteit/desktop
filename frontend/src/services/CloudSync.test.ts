import { describe, it, expect, vi, beforeEach } from 'vitest'

const { dispatch } = vi.hoisted(() => ({ dispatch: { ui: { set: vi.fn() } } }))

vi.mock('./Network', () => ({ default: { on: vi.fn(), off: vi.fn() } }))
vi.mock('../store', () => ({ store: { getState: vi.fn() }, dispatch }))
vi.mock('../selectors/devices', () => ({ selectDeviceModelAttributes: vi.fn() }))

import cloudSync from './CloudSync'

describe('CloudSync.call', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  for (const parallel of [true, false]) {
    it(`runs every method when one throws (${parallel ? 'parallel' : 'in order'})`, async () => {
      const before = vi.fn(async () => {})
      const failing = vi.fn(async () => {
        throw new TypeError("Cannot read properties of null (reading 'id')")
      })
      const after = vi.fn(async () => {})

      await expect(cloudSync.call([before, failing, after], parallel)).resolves.toBeUndefined()

      expect(before).toHaveBeenCalledOnce()
      expect(failing).toHaveBeenCalledOnce()
      expect(after).toHaveBeenCalledOnce()
      expect(console.error).toHaveBeenCalledOnce()
      expect(dispatch.ui.set).toHaveBeenLastCalledWith({ fetching: false })
    })
  }
})
