import { cacheOf, cacheRows } from '../models/itemCache'
import { deviceRows } from '../models/deviceCache'

/* Tests' view of the per-item cache (models/itemCache): lists as rows, and rows as a list held. None where the account
   holds no list (never read, or forgotten). */

/** A list held: the cache holding each row, stamped older than any read, and the ids of those listed — all but those
 *  held hidden (read on their own, beside the list). */
export const heldRows = <T extends { id: string; hidden?: boolean }>(rows: T[] = []) => ({
  ids: rows.filter(row => !row.hidden).map(row => row.id),
  items: cacheOf(rows),
})

/** An account's devices as one list: listed rows, then those held beside them (hidden). */
export const devicesOf = (model: any): any[] => (model ? deviceRows(model, model.accountId) : (undefined as any))

/** An account's listed devices alone. */
export const listedOf = (model: any): any[] => (model ? cacheRows(model.items, model.ids) : (undefined as any))

/** One account's rows of a slice kept by account (files, jobs, networks). */
export const rowsOf = (slice: any, accountId: string): any[] =>
  slice?.ids?.[accountId] ? cacheRows(slice.items?.[accountId], slice.ids[accountId]) : (undefined as any)

/** An account's rows of a slice kept per account (products). */
export const listOf = (model: any): any[] => (model ? cacheRows(model.items, model.ids) : (undefined as any))
