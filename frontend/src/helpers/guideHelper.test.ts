import { describe, it, expect } from 'vitest'
import {
  DISMISSAL_DATED_FROM,
  parseCloudGuides,
  toCloudGuides,
  fromCloudGuides,
  mergeGuides,
  serializeGuides,
} from './guideHelper'

describe('guideHelper', () => {
  it('reads a legacy permanent dismissal as dated', () => {
    expect(toCloudGuides({ poppedBubbles: [], expireBubbles: true }).dismissed).toBe(DISMISSAL_DATED_FROM)
  })

  it('round-trips the local state', () => {
    const ui = { poppedBubbles: ['a', 'b'], expireBubbles: 5, guidesResetDate: 3 }
    expect(fromCloudGuides(toCloudGuides(ui))).toEqual(ui)
  })

  it('rejects records it cannot read, and drops junk entries', () => {
    expect(parseCloudGuides(undefined)).toBeUndefined()
    expect(parseCloudGuides('x')).toBeUndefined()
    expect(parseCloudGuides({ dismissed: 1 })).toBeUndefined()
    expect(parseCloudGuides({ popped: ['a', 2], dismissed: 'x', reset: 9 })).toEqual({
      popped: ['a'],
      dismissed: null,
      reset: 9,
    })
  })

  it('reads back the string it saves', () => {
    const guides = { popped: ['a'], dismissed: 1_800_000_000_000, reset: null }
    expect(parseCloudGuides(serializeGuides(guides))).toEqual(guides)
  })

  it('lets the newer reset win outright', () => {
    const before = { popped: ['a', 'b'], dismissed: 15, reset: 10 }
    const after = { popped: [], dismissed: null, reset: 20 }
    expect(mergeGuides(before, after)).toBe(after)
    expect(mergeGuides(after, before)).toBe(after)
  })

  it('keeps a dismiss-all made after the newer reset', () => {
    const reset = { popped: [], dismissed: null, reset: 20 }
    const dismissedLater = { popped: ['a'], dismissed: 30, reset: 10 }
    expect(mergeGuides(reset, dismissedLater)).toEqual({ popped: [], dismissed: 30, reset: 20 })
  })

  it('keeps every pop and the latest dismissal since the same reset', () => {
    expect(
      mergeGuides({ popped: ['a'], dismissed: null, reset: 10 }, { popped: ['b', 'a'], dismissed: 50, reset: 10 })
    ).toEqual({
      popped: ['a', 'b'],
      dismissed: 50,
      reset: 10,
    })
  })
})
