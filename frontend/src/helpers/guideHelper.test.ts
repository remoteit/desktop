import { describe, it, expect } from 'vitest'
import { DISMISSAL_DATED_FROM, parseCloudGuides, toCloudGuides, fromCloudGuides } from './guideHelper'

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
})
