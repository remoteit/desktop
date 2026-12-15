import { describe, it, expect, vi } from 'vitest'

const { dispatch } = vi.hoisted(() => ({ dispatch: { ui: { set: vi.fn() } } }))

vi.mock('./Network', () => ({ default: { on: vi.fn(), off: vi.fn() } }))
vi.mock('../store', () => ({ store: { getState: vi.fn() }, dispatch }))
vi.mock('../selectors/devices', () => ({ selectDeviceModelAttributes: vi.fn() }))
const { notify } = vi.hoisted(() => ({ notify: vi.fn(() => Promise.resolve()) }))
vi.mock('./airbrake', () => ({ airbrake: () => ({ notify }) }))

import cloudSync from './CloudSync'

describe('CloudSync.call', () => {
  it.each([true, false])('runs every fetch and clears the spinner when one throws (parallel: %s)', async parallel => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const after = vi.fn()
    const error = new Error('sessions')
    notify.mockClear()

    await cloudSync.call([() => Promise.reject(error), after], parallel)

    expect(after).toHaveBeenCalled()
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ error }))
    expect(dispatch.ui.set).toHaveBeenLastCalledWith({ fetching: false })
  })

  it('runs the rest and clears the spinner when the report itself throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    notify.mockImplementation(() => {
      throw new Error('airbrake')
    })
    const after = vi.fn()

    await cloudSync.call([() => Promise.reject(new Error('sessions')), after])

    expect(after).toHaveBeenCalled()
    expect(dispatch.ui.set).toHaveBeenLastCalledWith({ fetching: false })
  })
})
