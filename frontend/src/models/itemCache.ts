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
export type Entry<T> = { item?: T; at: number; ids?: string[]; listedAt?: number }
export type Cache<T> = ILookup<Entry<T>>

// The latest complete list's mark: when it was sent, and what it listed. No item's id (ids are never empty).
const COMPLETE = ''

/** A stamp for a write made here and now (a change made, an event): newer than every read sent before it. */
export const writtenNow = () => requestStarted()

/** These items, as a read stamped `at` found them: each written where that read is no older than what is held of it —
 *  merged into what is held (`merge`), or in its place. */
export function cacheWrite<T extends { id: string }>(
  cache: Cache<T> | undefined,
  items: T[],
  at: number,
  merge?: (held: T, item: T) => T
): Cache<T> {
  const next = { ...cache }
  for (const item of items) {
    const held = next[item.id]
    if (held && at < held.at) continue
    const complete = next[COMPLETE]
    if (complete && at < complete.at && !complete.ids?.includes(item.id)) continue
    next[item.id] = { item: merge && held?.item ? merge(held.item, item) : item, at }
  }
  return next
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
  within?: (item: T) => boolean
): Cache<T> {
  const omitted = Object.entries(cache || {})
    .filter(([id, entry]) => id !== COMPLETE && entry.item && !ids.includes(id) && (!within || within(entry.item)))
    .map(([id]) => id)
  const next = cacheDrop(cache, omitted, at)
  if (within || at < (next[COMPLETE]?.at ?? -Infinity)) return next
  return { ...next, [COMPLETE]: { at, ids } }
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
  const since = held.filter(id => !read.includes(id) && cache?.[id]?.item && (cache[id].listedAt ?? -Infinity) > at)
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
export const newestStamp = (cache: Cache<unknown> | undefined): number =>
  Math.max(-Infinity, ...Object.values(cache || {}).map(entry => entry?.at ?? -Infinity))

/** A cache built from rows an older build stored as a plain list: stamped 0, older than any read of this run. */
export const cacheOf = <T extends { id: string }>(rows: T[] = []): Cache<T> => cacheWrite({}, rows, 0)
