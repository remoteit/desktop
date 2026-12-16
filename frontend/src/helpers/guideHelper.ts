import isEqual from 'lodash.isequal'
import type { UIState } from '../models/ui'

/* Guide bubble state as stored on the account (`$remoteit.guides`), so a bubble dismissed on one
   device is dismissed on all. The ui model's copy is a cache that the cloud copy overrides. */

export type ICloudGuides = {
  popped: string[]
  /** "dismiss all" timestamp, or null if never dismissed (or reset since) */
  dismissed: number | null
  /** "Reset interactive guides" timestamp, or null if never reset */
  reset: number | null
}

type ILocalGuides = Pick<UIState, 'poppedBubbles' | 'expireBubbles' | 'guidesResetDate'>

/* "Dismiss all" used to be a permanent boolean that also hid every bubble added later; it is now a
   timestamp. A legacy `true` reads as a dismissal dated to that change, so only newer bubbles return. */
export const DISMISSAL_DATED_FROM = new Date('2026-08-01').getTime()

export const dismissedAt = (value: number | boolean): number | undefined =>
  value === true ? DISMISSAL_DATED_FROM : typeof value === 'number' ? value : undefined

const timestamp = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

/** The cloud record, or undefined if the account has none (or something unreadable). */
export const parseCloudGuides = (value: unknown): ICloudGuides | undefined => {
  if (!value || typeof value !== 'object') return undefined
  const { popped, dismissed, reset } = value as Record<string, unknown>
  if (!Array.isArray(popped)) return undefined
  return {
    popped: popped.filter((guide): guide is string => typeof guide === 'string'),
    dismissed: timestamp(dismissed),
    reset: timestamp(reset),
  }
}

export const toCloudGuides = (ui: ILocalGuides): ICloudGuides => ({
  popped: [...ui.poppedBubbles],
  dismissed: dismissedAt(ui.expireBubbles) ?? null,
  reset: ui.guidesResetDate ?? null,
})

export const fromCloudGuides = (cloud: ICloudGuides): ILocalGuides => ({
  poppedBubbles: [...cloud.popped],
  expireBubbles: cloud.dismissed ?? false,
  guidesResetDate: cloud.reset ?? undefined,
})

const sorted = (guides: ICloudGuides) => ({ ...guides, popped: [...guides.popped].sort() })

export const sameGuides = (a: ICloudGuides, b: ICloudGuides) => isEqual(sorted(a), sorted(b))
