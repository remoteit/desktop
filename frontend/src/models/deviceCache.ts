import type { IDeviceState } from './devices'
import { CONNECTIONS_ACCOUNT } from './accountScope'
import { cacheItems, cacheNewer, cacheRows } from './itemCache'

/* An account's devices as its cache holds them (models/itemCache), apart from the devices model so selectors and
   services can read them without loading it. */

/** An account's devices as they were kept as one list: its list's rows (shown), then those read on their own beside them
 *  (held hidden) — each as the cache holds it. The devices of saved connections are all kept hidden. */
export function deviceRows(model: IDeviceState | undefined, accountId?: string): IDevice[] {
  if (!model?.items) return []
  const connections = accountId === CONNECTIONS_ACCOUNT
  const ids = model.ids || []
  const listed = new Set(ids)
  const rows = cacheRows(model.items, ids)
    .filter(d => !d.unverified)
    .map(d => (d.hidden && !connections ? { ...d, hidden: false } : d))
  // Beside the list: those read on their own — not one a list left out since, unverified until read again.
  const beside = cacheItems(model.items)
    .filter(d => !listed.has(d.id) && !d.unverified)
    .map(d => (d.hidden ? d : { ...d, hidden: true }))
  return [...rows, ...beside]
}

/** The cache entry a device or service id is held under in an account's devices: a device's own, or its device's. */
function entryFor(model: IDeviceState | undefined, id: string) {
  if (!model?.items) return undefined
  if (model.items[id]) return id
  return cacheItems(model.items).find(d => d.services?.some(s => s.id === id))?.id
}

/** Whether a read of a device (or service) stamped `at` is no older than what the account's cache holds of it. */
export function deviceNewer(
  state: { devices?: ILookup<IDeviceState | undefined> } | any,
  accountId: string,
  id: string,
  at: number
): boolean {
  const model = state.devices?.[accountId]
  const held = entryFor(model, id)
  return !held || cacheNewer(model!.items, held, at)
}
