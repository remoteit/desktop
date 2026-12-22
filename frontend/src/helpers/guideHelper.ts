import isEqual from 'lodash.isequal'
import type { UIState } from '../models/ui'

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

const parseJson = (value: unknown): unknown => {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}

/** The cloud record, or undefined if the account has none (or something unreadable). */
export const parseCloudGuides = (value: unknown): ICloudGuides | undefined => {
  const record = parseJson(value)
  if (!record || typeof record !== 'object') return undefined
  const { popped, dismissed, reset } = record as Record<string, unknown>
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

// The attribute API saves every leaf as its own row: numbers in a 32-bit INT (a timestamp overflows it), and
// arrays as index keys that a shorter array never clears. One JSON string avoids both.
export const serializeGuides = (guides: ICloudGuides): string => JSON.stringify(guides)

// The newer reset wins outright, since it clears everything before it. Short of a reset nothing un-pops a
// bubble, so pops missing from one side (another device's write, a failed save) are kept, not dropped.
export const mergeGuides = (cloud: ICloudGuides, local: ICloudGuides): ICloudGuides => {
  const cloudReset = cloud.reset ?? 0
  const localReset = local.reset ?? 0
  if (cloudReset !== localReset) {
    const [newer, older] = cloudReset > localReset ? [cloud, local] : [local, cloud]
    // A "dismiss all" made after the reset still stands; pops carry no time, so the older side's are dropped
    const dismissed = Math.max(newer.dismissed ?? 0, older.dismissed ?? 0)
    return dismissed > (newer.reset ?? 0) && dismissed !== newer.dismissed ? { ...newer, dismissed } : newer
  }
  return {
    popped: [...new Set([...cloud.popped, ...local.popped])],
    dismissed: Math.max(cloud.dismissed ?? 0, local.dismissed ?? 0) || null,
    reset: cloud.reset,
  }
}

const sorted = (guides: ICloudGuides) => ({ ...guides, popped: [...guides.popped].sort() })

export const sameGuides = (a: ICloudGuides, b: ICloudGuides) => isEqual(sorted(a), sorted(b))
