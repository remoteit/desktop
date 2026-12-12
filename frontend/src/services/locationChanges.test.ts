import { describe, expect, it, vi } from 'vitest'
import { followLocations, locationsChanged, locationsRead } from './locationChanges'

describe('locations changed', () => {
  it('every follower reads again; one that fails stops no other; one that stopped is not asked', async () => {
    const a = vi.fn(async () => {
      throw new Error('offline')
    })
    const b = vi.fn()
    const stop = followLocations(a)
    followLocations(b)
    await locationsChanged()
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).toHaveBeenCalledTimes(1)
    stop()
    await locationsChanged()
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).toHaveBeenCalledTimes(2)
  })

  it('read once the last round said is done, one said meanwhile too', async () => {
    let finish: () => void = () => {}
    const slow = vi.fn(() => new Promise<void>(resolve => (finish = resolve)))
    const stop = followLocations(slow)
    void locationsChanged()
    let read = false
    const waited = locationsRead().then(() => (read = true))
    await Promise.resolve()
    expect(read).toBe(false)
    finish()
    await waited
    expect(read).toBe(true)
    stop()
  })
})
