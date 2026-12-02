import type { State } from '../store'

/** The devices of connections that no account's list holds are kept under this key (models/connections), the signed-in
 *  person's beside their accounts'. */
export const CONNECTIONS_ACCOUNT = 'connections'

/** Whether this sign-in reaches an account now: its person's own, or an organization it is a member of (a joined
 *  account's included). Every write of an account's slice (devices, networks, tags, files, jobs, products, partner stats,
 *  application types, organization details) asks it of the store as it is when the write is made — each effect names the
 *  account it read for, and its answer lands only there: an account no longer reached (left, unjoined, signed out of)
 *  gets nothing, so a late answer never recreates what accounts.forget dropped. */
export function accountReached(state: State, accountId: string | undefined): boolean {
  const userId = state.auth?.user?.id
  if (!userId || !accountId) return false
  if (accountId === userId || accountId === CONNECTIONS_ACCOUNT) return true
  return state.accounts.membership.some(member => member.account.id === accountId)
}

/* What is kept of an account outside the store (hooks/useAccountStore, services/deviceIdentity) is dropped with the
   store's (accounts.forget, through forgotten), and so is an answer to a read made before: each such read takes
   readFor(accountId) as it starts and keeps its answer only while that says it is still current. */
const forgets = new Map<string, number>()
const forgetListeners = new Set<(accountIds: string[]) => void>()

export function forgotten(accountIds: string[]) {
  accountIds.forEach(id => forgets.set(id, (forgets.get(id) || 0) + 1))
  forgetListeners.forEach(listener => listener(accountIds))
}

export function onForgotten(listener: (accountIds: string[]) => void): () => void {
  forgetListeners.add(listener)
  return () => {
    forgetListeners.delete(listener)
  }
}

/** Whether a read for this account, started now, is still current when asked: not if the account was forgotten since. */
export function readFor(accountId: string): () => boolean {
  const at = forgets.get(accountId) || 0
  return () => (forgets.get(accountId) || 0) === at
}

/* Reads in flight, by account (files, networks, jobs, search): an account shows as loading only while a read of it is
   out — a read of the account looked at before, still out after a switch, never says this one is loading, nor does its
   end say this one is done. A count, as reads of one account overlap (a list and one item). */
export type AccountReads = ILookup<number>

/** The persisted models that count reads in flight (store.ts's readsTransform). */
export const READ_COUNTED_MODELS = ['files', 'jobs', 'networks'] as const

/** A read-counting model's state as stored, or as it loads from storage: with no reads in flight. They are of this run
 *  alone — one kept when the app closed mid-read would never be counted over, and its account would show as reading for
 *  good (jobs.loadMore refusing). Always an empty count, also for state a build without the count stored: countRead
 *  needs one to count into. */
export function withoutReads<T>(state: T): T {
  if (!state || typeof state !== 'object') return state
  return { ...state, reading: {} }
}

/** Whether a read of this account is out. */
export const isReading = (reads: AccountReads | undefined, accountId: string | undefined): boolean =>
  !!accountId && (reads?.[accountId] || 0) > 0

/** A model's reducer: one more read of an account out (+1), or one over (-1). */
export function countRead<S extends { reading: AccountReads }>(state: S, { accountId, step }: ReadStep): S {
  const count = (state.reading[accountId] || 0) + step
  if (count > 0) state.reading[accountId] = count
  else delete state.reading[accountId]
  return state
}
export type ReadStep = { accountId: string; step: 1 | -1 }

/** A read of an account, counted out while it is (countRead). */
export async function reading<T>(count: (step: ReadStep) => unknown, accountId: string, read: () => Promise<T>) {
  count({ accountId, step: 1 })
  try {
    return await read()
  } finally {
    count({ accountId, step: -1 })
  }
}
