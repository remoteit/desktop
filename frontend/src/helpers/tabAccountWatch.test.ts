import { describe, it, expect, vi } from 'vitest'
import { watchTabAccount } from './tabAccountWatch'

const watched = (start: string | undefined, bound = 'x') => {
  let listener = () => {}
  const state = { gone: start, bound: bound as string | undefined }
  const onGone = vi.fn()
  const onBack = vi.fn()
  watchTabAccount({
    subscribe: l => (listener = l),
    gone: () => state.gone,
    bound: () => state.bound,
    onGone,
    onBack,
  })
  return { state, onGone, onBack, change: () => listener() }
}

describe('watchTabAccount', () => {
  it('closes once when the account goes, however often the registry changes after', () => {
    const w = watched(undefined)
    w.state.gone = 'x@x.test'
    w.change()
    w.change()
    expect(w.onGone).toHaveBeenCalledTimes(1)
  })

  it('boots the page again when the account comes back', () => {
    const w = watched(undefined)
    w.state.gone = 'x@x.test'
    w.change()
    w.state.gone = undefined
    w.change()
    expect(w.onBack).toHaveBeenCalledTimes(1)
  })

  it('a tab that starts with its account gone closes it at once', () => {
    expect(watched('x@x.test').onGone).toHaveBeenCalledTimes(1)
  })

  it('a tab signed out by itself (bound to nobody) does not reload', () => {
    const w = watched(undefined)
    w.state.gone = 'x@x.test'
    w.change()
    w.state.gone = undefined
    w.state.bound = undefined
    w.change()
    expect(w.onBack).not.toHaveBeenCalled()
  })
})
