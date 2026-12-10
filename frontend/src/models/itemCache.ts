import { requestStarted } from './accountScope'

/* THE PER-ITEM CACHE. Every item an account's list and a read of one item both return — a device, a job, a product, a
   file, a network — is kept once, by id, in its account's cache of its kind, with the stamp of the read that wrote it:
   when that read's request was sent (accountScope requestStarted / startOf). Every write goes through cacheWrite and
   every removal through cacheDrop, and either takes effect only for an item it is no older than: so whichever reads
   overlap, and in whatever order they answer, each item is as the newest read of it said. A list holds ids and its
   paging alone; views take its rows from the cache (cacheRows).

   A removal leaves a tombstone (no item, its stamp): a read sent before it, answering after, never puts the item back.
   A complete list (every item there is) leaves its mark likewise (cacheComplete): one it did not list, held or not, was
   gone when it was sent — a read sent before, answering after, never puts it in. An account forgotten takes its caches
   with it (each model's forgetting of its slice). */

/** `listedAt`: when it was put in its list on its own (a run started, a device registered) — the list's membership,
 *  apart from how fresh the item is. */
/** `patched`: fields changed on their own since the item was read (a device's presence), each with its value and stamp —
 *  kept over an older read of the whole item answering after. Paths are `field`, or `field.<id>.field` within an array
 *  of items by id. */
// Each mark's ids as a set, made once per mark: lists run to tens of thousands of items.
const markSets = new WeakMap<string[], Set<string>>()
const listedBy = (ids: string[] | undefined, id: string) => {
  if (!ids) return false
  let set = markSets.get(ids)
  if (!set) markSets.set(ids, (set = new Set(ids)))
  return set.has(id)
}

export type Entry<T> = {
  item?: T
  at: number
  ids?: string[]
  listedAt?: number
  patched?: ILookup<{ value: unknown; at: number }>
  /** Each field's own stamp, where the item is written field by field (cacheWriteFields). */
  fieldsAt?: ILookup<number>
}
export type Cache<T> = ILookup<Entry<T>>

// The latest complete list's mark: when it was sent, and what it listed — the whole list's, or a scope's within it (a
// file's runs). No item's id (ids are never empty, nor begin with a NUL).
const COMPLETE = ''
const scopeKey = (scope: string) => `\u0000${scope}`

// A value set at a path in an item (`field`, or `field.<id>.field` within an array of items by id): a copy.
function setAt(target: any, path: string[], value: unknown): any {
  const [head, ...rest] = path
  if (!rest.length) return { ...target, [head]: value }
  const within = target?.[head]
  if (!Array.isArray(within)) return target
  const [id, ...field] = rest
  return { ...target, [head]: within.map(each => (each?.id === id ? setAt(each, field, value) : each)) }
}

// An item written, with the fields patched since the read that wrote it put back over it.
function withPatches<T>(item: T, patched: Entry<T>['patched'], at: number) {
  const kept = Object.entries(patched || {}).filter(([, patch]) => patch.at > at)
  let next: any = item
  for (const [path, patch] of kept) next = setAt(next, path.split('.'), patch.value)
  return { item: next as T, patched: kept.length ? Object.fromEntries(kept) : undefined }
}

/** A stamp for a write made here and now (a change made, an event): newer than every read sent before it. */
export const writtenNow = () => requestStarted()

/** These items, as a read stamped `at` found them: each written where that read is no older than what is held of it —
 *  merged into what is held (`merge`), or in its place. */
export function cacheWrite<T extends { id: string }>(
  cache: Cache<T> | undefined,
  items: T[],
  at: number,
  merge?: (held: T, item: T) => T,
  scopeOf?: (item: T) => string | undefined,
  /** Each item's own stamp, where a read's items were sent apart (its pages): `at` otherwise. */
  atOf?: (item: T) => number | undefined
): Cache<T> {
  const next = { ...cache }
  const readAt = at
  for (const item of items) {
    const at = atOf?.(item) ?? readAt
    const held = next[item.id]
    if (held && at < held.at) continue
    // Left out by a complete list sent after this read — the whole list, or its scope's — it was gone by then.
    const scope = scopeOf?.(item)
    const marks = [next[COMPLETE], scope !== undefined ? next[scopeKey(scope)] : undefined]
    if (marks.some(mark => mark && at < mark.at && !listedBy(mark.ids, item.id))) continue
    const written = withPatches(merge && held?.item ? merge(held.item, item) : item, held?.patched, at)
    // Its list membership is its own (cacheListed): a write of its fields leaves it as it was.
    next[item.id] = { ...written, at, ...(held?.listedAt !== undefined ? { listedAt: held.listedAt } : {}) }
  }
  return next
}

/** These items, field by field: each field as the newest read carrying it said, a read that carries none of a field
 *  (a summary, a change) never making it older. Where reads of one item carry different fields (a product's summary
 *  and its whole read): a read answering late still lands the fields no newer read carried. */
export function cacheWriteFields<T extends { id: string }>(
  cache: Cache<T> | undefined,
  items: Partial<T>[],
  at: number
): Cache<T> {
  const next: Cache<T> = { ...cache }
  for (const item of items as (Partial<T> & { id: string })[]) {
    const held = next[item.id]
    const mark = next[COMPLETE]
    if (!held?.item) {
      if ((held && at < held.at) || (mark && at < mark.at && !listedBy(mark.ids, item.id))) continue
      next[item.id] = {
        item: item as T,
        at,
        fieldsAt: Object.fromEntries(Object.keys(item).map(key => [key, at])),
        ...(held?.listedAt !== undefined ? { listedAt: held.listedAt } : {}),
      }
      continue
    }
    const fieldsAt = { ...held.fieldsAt }
    let written: any = held.item
    for (const [key, value] of Object.entries(item)) {
      if (at < (fieldsAt[key] ?? (held.fieldsAt ? -Infinity : held.at))) continue
      if (written[key] !== value) written = { ...written, [key]: value }
      fieldsAt[key] = at
    }
    next[item.id] = { ...held, item: written, at: Math.max(held.at, at), fieldsAt }
  }
  return next
}

/** Fields of an item changed on their own (an event), stamped `at`: set where no older than the read of the item, or a
 *  patch of the same field, held — the item keeping its stamp, so a read of the whole of it sent before still lands,
 *  these fields kept over it. `paths`: `field`, or `field.<id>.field` within an array of items by id. */
export function cachePatch<T>(cache: Cache<T> | undefined, id: string, paths: ILookup<unknown>, at: number): Cache<T> {
  const held = cache?.[id]
  if (!held?.item || at < held.at) return cache || {}
  let item: any = held.item
  const patched = { ...held.patched }
  for (const [path, value] of Object.entries(paths)) {
    if (at < (patched[path]?.at ?? -Infinity)) continue
    item = setAt(item, path.split('.'), value)
    patched[path] = { value, at }
  }
  return { ...cache, [id]: { ...held, item, patched } }
}

/** These items gone, as a read stamped `at` says: each removed where that read is no older than what is held of it. */
export function cacheDrop<T>(cache: Cache<T> | undefined, ids: string[], at: number): Cache<T> {
  const next = { ...cache }
  for (const id of ids) {
    const held = next[id]
    if (held && at < held.at) continue
    next[id] = { at }
  }
  return next
}

/** A complete list, as a read stamped `at` read it: every item it leaves out gone — of those `within` its scope (a
 *  file's runs), or, a list of every item, any at all: its mark then keeps an older read from putting in one it left
 *  out, held now or not. Each only where it is no older than what is held. */
export function cacheComplete<T extends { id: string }>(
  cache: Cache<T> | undefined,
  ids: string[],
  at: number,
  within?: (item: T) => boolean,
  scope?: string
): Cache<T> {
  const read = new Set(ids)
  const omitted = Object.entries(cache || {})
    .filter(([id, entry]) => entry.item && !read.has(id) && (!within || within(entry.item)))
    .map(([id]) => id)
  const next = cacheDrop(cache, omitted, at)
  // Its mark: the whole list's, or its scope's (a file's runs, by its id).
  const key = within ? (scope !== undefined ? scopeKey(scope) : undefined) : COMPLETE
  if (key === undefined || at < (next[key]?.at ?? -Infinity)) return next
  return { ...next, [key]: { at, ids } }
}

/** When the cache learned an item is gone: a read found it gone (its tombstone), or a complete list left it out (its
 *  mark) — none while it is held, or nothing is known of it. */
export function cacheGoneAt<T>(cache: Cache<T> | undefined, id: string): number | undefined {
  const entry = cache?.[id]
  if (entry) return entry.item ? undefined : entry.at
  const mark = cache?.[COMPLETE]
  return mark && !listedBy(mark.ids, id) ? mark.at : undefined
}

/** Whether a read stamped `at` is no older than what is held of this item (so may write or remove it). */
export const cacheNewer = <T>(cache: Cache<T> | undefined, id: string, at: number) =>
  at >= (cache?.[id]?.at ?? -Infinity)

/** These items put in their list on their own, by a read or change stamped `at` (a run started, a device registered). */
export function cacheListed<T>(cache: Cache<T>, ids: string[], at: number): Cache<T> {
  const next = { ...cache }
  for (const id of ids)
    if (next[id]?.item && at > (next[id].listedAt ?? -Infinity)) next[id] = { ...next[id], listedAt: at }
  return next
}

/** A list as a read stamped `at` lists it: what it read, after those put in the list on their own since it was sent
 *  (cacheListed) — they stay listed until a read newer than them leaves them out. An item merely written since (a
 *  change, an event) is no member of a list that does not list it. */
export function listAsRead<T>(cache: Cache<T> | undefined, held: string[] = [], read: string[], at: number): string[] {
  const listed = new Set(read)
  const since = held.filter(id => !listed.has(id) && cache?.[id]?.item && (cache[id].listedAt ?? -Infinity) > at)
  return [...since, ...read]
}

/** An item as held, or none (never read, or gone). */
export const cached = <T>(cache: Cache<T> | undefined, id: string): T | undefined => cache?.[id]?.item

/** A list's rows: its ids, each as the cache holds it (any gone left out). */
export const cacheRows = <T>(cache: Cache<T> | undefined, ids: string[] = []): T[] =>
  ids.map(id => cache?.[id]?.item).filter((item): item is T => !!item)

/** Every item the cache holds. */
export const cacheItems = <T>(cache: Cache<T> | undefined): T[] =>
  Object.values(cache || {})
    .map(entry => entry.item)
    .filter((item): item is T => !!item)

/** The newest stamp a cache holds. */
export function newestStamp(cache: Cache<unknown> | undefined): number {
  // Counted one by one: a large cache never spreads into one call's arguments.
  let newest = -Infinity
  for (const entry of Object.values(cache || {})) {
    if (!entry) continue
    newest = Math.max(newest, entry.at ?? -Infinity)
    // Fields patched since the item was read, and fields written on their own: newer than it, perhaps.
    for (const patch of Object.values(entry.patched || {})) newest = Math.max(newest, patch.at)
    for (const at of Object.values(entry.fieldsAt || {})) newest = Math.max(newest, at)
  }
  return newest
}

/** A cache built from rows an older build stored as a plain list: stamped 0, older than any read of this run. */
export const cacheOf = <T extends { id: string }>(rows: T[] = []): Cache<T> => cacheWrite({}, rows, 0)
