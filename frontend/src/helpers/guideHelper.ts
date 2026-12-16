/* Guide bubble state, as stored on the account (user attributes → `$remoteit.guides`) so that
   dismissing a bubble on one device dismisses it on every device the user signs in to.

   The ui model keeps its local copy (poppedBubbles / expireBubbles / guidesResetDate) as a cache:
   bubbles render from it instantly and offline, and it is what gets uploaded the first time an
   account has no cloud record yet. Once the account has one, the cloud copy wins on each sync. */

export type ICloudGuides = {
  popped: string[]
  /** "dismiss all" timestamp, or null if never dismissed (or reset since) */
  dismissed: number | null
  /** "Reset interactive guides" timestamp, or null if never reset */
  reset: number | null
}

type ILocalGuides = {
  poppedBubbles: string[]
  expireBubbles: number | boolean
  guidesResetDate?: number
}

/* A legacy `true` is read as a dismissal dated to the release that made "dismiss all" dated —
   everything that existed then stays dismissed, and only genuinely newer bubbles return. */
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

export const sameGuides = (a: ICloudGuides, b: ICloudGuides) =>
  a.dismissed === b.dismissed &&
  a.reset === b.reset &&
  a.popped.length === b.popped.length &&
  a.popped.every(guide => b.popped.includes(guide))
