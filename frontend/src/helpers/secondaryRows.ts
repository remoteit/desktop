/* What a build with several sign-ins at once kept of another sign-in's accounts it kept under a row of its own, keyed
   `<account>~<sub>` (a lookup's top level, or its `all` / `accounts`). With one account in use those rows belong to no
   one, whoever the stored state's owner: they are dropped as stored state loads, so a device or organization only a
   former sign-in reached is never shown, loaded and unchecked, as this one's. Account ids never hold a `~`. */

/** The models whose stored lookups were keyed by row. */
export const ROW_KEYED_MODELS = [
  'accounts',
  'applicationTypes',
  'connections',
  'devices',
  'files',
  'jobs',
  'networks',
  'organization',
  'products',
  'sessions',
  'tags',
]

const isLookup = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)

const withoutRows = (lookup: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(lookup).filter(([key]) => !key.includes('~')))

/** Saved connections: a record kept for another sign-in carries its `sub`. Those go, and what is left is one record a
 *  service — the selectors and writes now match by service id alone. */
const ownConnections = (all: unknown[]) => {
  const seen = new Set<unknown>()
  return all.filter(record => {
    if (!isLookup(record) || record.sub) return false
    if (seen.has(record.id)) return false
    seen.add(record.id)
    return true
  })
}

/** A model's stored state without another sign-in's rows. */
export function withoutSecondaryRows<T>(stored: T, model?: string): T {
  if (!isLookup(stored)) return stored
  const kept: Record<string, unknown> = withoutRows(stored)
  for (const nested of ['all', 'accounts']) if (isLookup(kept[nested])) kept[nested] = withoutRows(kept[nested])
  if (model === 'connections' && Array.isArray(kept.all)) kept.all = ownConnections(kept.all)
  // A session read for another sign-in carries its `sub` too: none of this one's.
  if (model === 'sessions' && Array.isArray(kept.all)) kept.all = kept.all.filter(record => isLookup(record) && !record.sub)
  return kept as T
}
