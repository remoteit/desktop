import type { State } from '../store'

/** The devices of connections that no account's list holds are kept under this key (models/connections), the signed-in
 *  person's beside their accounts'. */
export const CONNECTIONS_ACCOUNT = 'connections'

/** Whether this sign-in reaches an account now: its person's own, or an organization it is a member of (a joined
 *  account's included). Every write of an account's slice (devices, networks, tags, files, jobs, products, partner stats,
 *  application types, organization details) asks it of the store as it is when the write is made — each effect names the
 *  account it read for, and its answer lands only there: an account no longer reached (left, unjoined, signed out of)
 *  gets nothing, so a late answer never recreates what forgetAccounts dropped. */
export function accountReached(state: State, accountId: string | undefined): boolean {
  const userId = state.auth?.user?.id
  if (!userId || !accountId) return false
  if (accountId === userId || accountId === CONNECTIONS_ACCOUNT) return true
  return state.accounts.membership.some(member => member.account.id === accountId)
}

/* ONE mechanism forgets an account: accounts.forget — an organization left or closed, a join ended — takes it from the
   store, every slice ACCOUNT_STATE names at once (each model's reducer of FORGET_ACCOUNTS), and from every cache kept
   beside the store (forgetAccounts: each registers how it forgets with accountCache). Every account goes with the rest
   of the person's state (auth.resetAccountData: the store reset, forgetAccounts(EVERY_ACCOUNT)). A cache added is
   registered here or it keeps a forgotten account's data: none has a forgetting of its own anywhere else.

   An account let in (accounts.letIn: its lock cleared, however) is forgotten in every cache beside the store
   (forgetAccounts): what was read of it while it was locked — refused, or what a refusal left — is no answer, a read
   still out lands nowhere, and a view still shown reads it again. A refusal is never kept as an answer anywhere: no
   store read writes one, so the store's slices stay and are read again in place.

   And a read made before lands nowhere. One of an account takes readFor(accountId) as it starts; one of what is not
   kept by account — a device's, a service's, read for whichever account lists it — takes readSince(), which any
   forgetting voids. Each keeps its answer only while that says it is still current — the store's reads too, and
   their writes ask accountReached as they are made besides. */

export const EVERY_ACCOUNT = 'every'
/** The accounts forgotten: those named, or every one. */
export type Forgotten = string[] | typeof EVERY_ACCOUNT

export const isForgotten = (forgotten: Forgotten, accountId: string): boolean =>
  forgotten === EVERY_ACCOUNT || forgotten.includes(accountId)

const caches = new Set<(forgotten: Forgotten) => void>()
const listeners = new Set<() => void>()
// Each account's forgettings, those of every account, and all of them: what a read compares its start with.
const generations = new Map<string, number>()
let everyGeneration = 0
let epoch = 0

/** Registers a cache kept outside the store, by how it drops these accounts' data. Answers how to take it off again. */
export function accountCache(forget: (forgotten: Forgotten) => void): () => void {
  caches.add(forget)
  return () => {
    caches.delete(forget)
  }
}

/** Forgets these accounts — or every one — in every registered cache at once, and voids each read of them still out. */
export function forgetAccounts(forgotten: Forgotten) {
  if (forgotten !== EVERY_ACCOUNT && !forgotten.length) return
  epoch++
  if (forgotten === EVERY_ACCOUNT) everyGeneration++
  else forgotten.forEach(id => generations.set(id, (generations.get(id) || 0) + 1))
  caches.forEach(forget => forget(forgotten))
  listeners.forEach(listener => listener())
}

/** An account's generation: changed by each forgetting of it. Part of a key, it keeps a read from before apart. */
export const accountGeneration = (accountId: string): string => `${everyGeneration}.${generations.get(accountId) || 0}`

/** Whether a read for this account, started now, is still current when asked: not if the account was forgotten since. */
export function readFor(accountId: string): () => boolean {
  const at = accountGeneration(accountId)
  return () => accountGeneration(accountId) === at
}

/** Whether a read of what is not kept by account, started now, is still current: not if any account was forgotten. */
export function readSince(): () => boolean {
  const at = epoch
  return () => epoch === at
}

/** Whether a read of the person signed in (their memberships, their settings), started now, is still current: not once
 *  they signed out (every account forgotten, auth.resetAccountData). */
export function readSignedIn(): () => boolean {
  const at = everyGeneration
  return () => everyGeneration === at
}

/** One kind of read the store keeps the answer of, by what it is of (an account's details, its tags; the person's
 *  memberships), and of what changes it here (`changed`): reads of one thing overlap wherever syncs do — a reconnect's beside one still out (services/CloudSync) —
 *  and the older answering last must not undo the newer. Each read takes its place in the order requests start
 *  (requestStarted) and asks, where it writes, whether it may: yes while what it is of is still reached (readFor;
 *  readSignedIn for the person's own; null: anything's) and no read started after it has written — which a yes records.
 *  So an older answer coming first still lands, and stands until a newer one does: a newer read that fails, or is still
 *  out, takes nothing from it. Lists keep their own (models/lists), and items theirs (models/itemCache). */
export function newestReads(stillReached: ((key: string) => () => boolean) | null = readFor) {
  const written = new Map<string, number>()
  const read = (key: string): (() => boolean) => {
    const at = requestStarted()
    const reached = stillReached?.(key)
    return () => {
      if ((reached && !reached()) || at < (written.get(key) ?? -Infinity)) return false
      written.set(key, at)
      return true
    }
  }
  /** A change made here and now (an organization created, left): newer than every read sent before it, whose answer
   *  would undo it. */
  const changed = (key: string) => void written.set(key, requestStarted())
  return Object.assign(read, { changed })
}

/** How many forgettings so far, and who is told of the next: a view still shown reads its own again after one. */
export const forgettings = () => epoch
export function subscribeForgettings(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/* The order requests are made in: each answer — a response, or the error a request failed with — is stamped with when
   its request started (post, get: each attempt sent), so what it says of an account's lock is placed against what is known already
   (accounts.settleLocks): an answer to an older request never undoes what a newer one said. */
// Begun at the clock (microseconds), so stamps stored by a run before (the per-item caches, models/itemCache) stay older
// than this run's.
let requests = Date.now() * 1000
const started = new WeakMap<object, number>()

/** A request starting now: its place in the order. */
export const requestStarted = () => ++requests

/** Every request from now on placed after this stamp: one a run before stored (the clock since set back). */
export const requestsAfter = (stamp: number) => {
  if (stamp > requests) requests = stamp
}

/** An answer stamped with when its request started. */
export function startedAt<T>(answer: T, at: number): T {
  if (answer && typeof answer === 'object') started.set(answer as object, at)
  return answer
}

/** One attempt at a request, sent now: its answer, or the error it fails with, stamped with its start. Each attempt
 *  apart — one sent again (a stale session, a nonce asked for) is placed by when it was sent again. */
export function sentInOrder<T>(send: () => Promise<T>): Promise<T> {
  const at = requestStarted()
  return send().then(
    answer => startedAt(answer, at),
    error => {
      throw startedAt(error, at)
    }
  )
}

/** When an answer's request started: one not made by post or get is placed as made now. */
export const startOf = (answer: unknown): number =>
  (answer && typeof answer === 'object' ? started.get(answer) : undefined) ?? requestStarted()

/* The store's slices kept by account: each model's lookups by account id (a path in its state, '' for the state itself),
   or how it drops an account kept otherwise. Apart from those, what is this run's alone (`perRun`): the reads in flight
   (models/lists), never stored and always loaded empty — a read stored as the app closed mid-read would never end. */
type AccountKeyed = {
  lookups: string[]
  perRun?: string[]
  forget?: (slice: any, forgotten: Forgotten) => any
}

export const ACCOUNT_STATE: Record<string, AccountKeyed> = {
  accounts: { lookups: ['locks'] },
  applicationTypes: { lookups: ['account'] },
  // The devices of saved connections (CONNECTIONS_ACCOUNT) are kept by no account: which one reaches each is not kept, so
  // they go with any forgetting, and accounts.forget reads them again for what is reached now.
  devices: {
    lookups: [''],
    forget: slice => Object.fromEntries(Object.entries(slice).filter(([id]) => id !== CONNECTIONS_ACCOUNT)),
  },
  files: { lookups: ['ids', 'items'] },
  // Each jobs list's total is kept by its key: the account's, or a file's within it (`<account>/<file>`).
  jobs: {
    lookups: ['ids', 'items'],
    forget: (slice, forgotten) => ({
      ...slice,
      totals: Object.fromEntries(
        Object.entries(slice.totals || {}).filter(([key]) => !isForgotten(forgotten, key.split('/')[0]))
      ),
      fileIds: Object.fromEntries(
        Object.entries(slice.fileIds || {}).filter(([key]) => !isForgotten(forgotten, key.split('/')[0]))
      ),
    }),
  },
  // Every list's state (models/lists): it forgets by its own reducer; its reads, and the state of lists whose rows are
  // not stored, are this run's.
  lists: { lookups: [], perRun: ['reading', 'run', 'voids', 'accounts'] },
  networks: { lookups: ['ids', 'items'] },
  organization: { lookups: ['accounts'] },
  partnerStats: { lookups: [''] },
  products: { lookups: [''] },
  search: { lookups: ['results'] },
  sessions: {
    lookups: [],
    forget: (slice, forgotten) => ({
      ...slice,
      all: (slice.all || []).filter((session: any) => !isForgotten(forgotten, session.target?.accountId)),
    }),
  },
  tags: { lookups: ['all'] },
}

/** The action every slice ACCOUNT_STATE names listens to (forgetsAccounts), sent with forgetAccounts by accounts.forget. */
export const FORGET_ACCOUNTS = 'accountScope/forget'

const isLookup = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const without = (lookup: unknown, forgotten: Forgotten) =>
  isLookup(lookup) ? Object.fromEntries(Object.entries(lookup).filter(([id]) => !isForgotten(forgotten, id))) : lookup

/** A model's state without these accounts' data, as ACCOUNT_STATE says it is kept. */
export function forgetSlice<S>(model: string, slice: S, forgotten: Forgotten): S {
  const keyed = ACCOUNT_STATE[model]
  if (!keyed || !isLookup(slice)) return slice
  let next: any = slice
  for (const path of keyed.lookups)
    next = path ? { ...next, [path]: without(next[path], forgotten) } : without(next, forgotten)
  return keyed.forget ? keyed.forget(next, forgotten) : next
}

/** The action sent as accounts are let in (accounts.letIn), once their reads still out were voided (forgetAccounts): the
 *  lists' state (models/lists) lets go of them. */
export const LET_IN_ACCOUNTS = 'accountScope/letIn'

/** The reducers each model ACCOUNT_STATE names spreads into its own: so any store made of the models forgets. */
export const forgetsAccounts = (model: string) => ({
  [FORGET_ACCOUNTS]: (slice: any, forgotten: Forgotten) => forgetSlice(model, slice, forgotten),
})

/** The models with state of this run alone (ACCOUNT_STATE's perRun): none of it is stored. */
export const PER_RUN_MODELS = Object.keys(ACCOUNT_STATE).filter(model => ACCOUNT_STATE[model].perRun)

/** A model's state as stored, or as it loads from storage: without what is this run's alone — empty, also for state an
 *  older build stored without it. */
export function withoutPerRun<T>(state: T, model: string): T {
  const perRun = ACCOUNT_STATE[model]?.perRun
  if (!perRun || !isLookup(state)) return state
  return { ...state, ...Object.fromEntries(perRun.map(path => [path, {}])) }
}
