import { createModel } from '@rematch/core'
import type { RootModel } from '.'
import type { State } from '../store'
import {
  accountReached,
  CONNECTIONS_ACCOUNT,
  EVERY_ACCOUNT,
  accountCache,
  FORGET_ACCOUNTS,
  Forgotten,
  LET_IN_ACCOUNTS,
  accountGeneration,
  forgettings,
  isForgotten,
} from './accountScope'

/* EVERY LIST'S STATE, AND THE ONE LOADER THAT KEEPS IT. Each account's lists (its devices, networks, products, partner
   stats, files, jobs, search results) and each detail read (a device, a service or a network read on its own, under
   whichever account lists it) have one state here: whether a read of it is out (and one of a next page), whether it was
   read, the offset of the last page that answered, and whether it needs reading again. Only readList changes it, and
   only three things undo it, here and nowhere else:

   - a read voided (its account forgotten or let in meanwhile, accountScope): it never says it is done — the state it
     counted into was reset as it was voided;
   - an account forgotten (FORGET_ACCOUNTS): its lists' state goes with it, so one reached again starts afresh;
   - an account let in (LET_IN_ACCOUNTS): its lists need reading again, keeping what they hold and how far they were
     paged, and nothing of them is loading.

   Every loader asks needsRead before it skips a read, so a list let go of is read again wherever it is next looked at.
   A detail read is of what is kept by no account (accountScope readSince): any forgetting voids it, and every one needs
   reading again then. */

export type ListName = 'devices' | 'detail' | 'networks' | 'products' | 'partnerStats' | 'files' | 'jobs' | 'search'

// Detail reads, voided by any forgetting (accountScope readSince): keyed `<accountId>/<id>`.
const ANY_FORGETTING: ListName[] = ['detail']

/** What is kept of a list across runs. */
export type ListEntry = { loaded: boolean; stale: boolean; from: number; reads?: number }
/** Its reads out, this run alone, counted under the generation they started in: one voided never counts down. */
type ListReads = { gen: string; reads: number; more: number }

export type ListsState = {
  /** The state of each list whose rows are stored (models/persistedModels): stored with them, so a list stored read is
   *  shown read, and one stored unread is read. */
  entries: { [list: string]: ILookup<ListEntry> }
  /** That of the rest, this run alone, as their rows are: a list's state must never say it was read where its rows were
   *  not kept — and a detail read's, one for every device ever opened, would only grow. */
  run: { [list: string]: ILookup<ListEntry> }
  reading: ILookup<ListReads>
  /** Each list's count of reads voided while out, this run alone: a view that started one reads again as it moves. */
  voids: ILookup<number>
  /** Each account's count of lettings go (forgotten, let in), and every one's (`*`), this run alone: a view whose read
   *  already ended — refused while its account was locked — reads again as its account's moves. */
  accounts: ILookup<number>
}

// The lists whose rows are kept this run alone, and their state with them.
const RUN_ONLY: ListName[] = ['detail', 'partnerStats', 'search']

export type ListKey = { list: ListName; key: string }

const defaultState: ListsState = { entries: {}, run: {}, reading: {}, voids: {}, accounts: {} }

// Where a list's entries are kept.
const where = (list: ListName): 'run' | 'entries' => (RUN_ONLY.includes(list) ? 'run' : 'entries')
const table = (state: Partial<ListsState> | undefined, list: ListName): ILookup<ListEntry> | undefined =>
  state?.[where(list)]?.[list]

const accountOf = (key: string) => key.split('/')[0]

/** A detail read's key: what is read (a device, a service, a network), under the account it is read for. */
export const detailKey = (accountId: string, id: string) => `${accountId}/${id}`
const readingKey = ({ list, key }: ListKey) => `${list} ${key}`

// Reads of a list superseded (a read replacing it, its rows replaced under it): each list's count of them.
const superseded = new Map<string, number>()

/** The generation a read of this list starts in: its account's, or — a detail read — that of every forgetting; and the
 *  list's own, which a read replacing it moves on. */
export const listGeneration = ({ list, key }: ListKey): string =>
  `${ANY_FORGETTING.includes(list) ? `any.${forgettings()}` : accountGeneration(accountOf(key))}/${
    superseded.get(readingKey({ list, key })) || 0
  }`

/** A list's state as views see it. */
export type ListView = {
  loaded: boolean
  stale: boolean
  from: number
  loading: boolean
  loadingMore: boolean
  /** How many reads of it answered. */
  reads: number
  /** How many times it was let go of — its account let in, its rows replaced under it: a view showing it reads it again
   *  as this moves (a read replacing it moves nothing). */
  voids: number
}

export function listState(state: Pick<State, 'lists'>, list: ListName, key?: string): ListView {
  const entry = key ? table(state.lists, list)?.[key] : undefined
  const reads = key ? state.lists?.reading[readingKey({ list, key })] : undefined
  return {
    loaded: !!entry?.loaded,
    stale: !!entry?.stale,
    from: entry?.from ?? 0,
    reads: entry?.reads || 0,
    loading: (reads?.reads || 0) > 0,
    loadingMore: (reads?.more || 0) > 0,
    voids: key
      ? (state.lists?.voids?.[readingKey({ list, key })] || 0) +
        (state.lists?.accounts?.[accountOf(key)] || 0) +
        (ANY_FORGETTING.includes(list) ? state.lists?.accounts?.['*'] || 0 : 0)
      : 0,
  }
}

/** Whether a list must be read before it is shown: never read, or let go of since. */
export const needsRead = (state: Pick<State, 'lists'>, list: ListName, key: string) => {
  const { loaded, stale } = listState(state, list, key)
  return !loaded || stale
}

type Read<T> = (current: () => boolean) => Promise<T | undefined>
type Options<T> = {
  /** A read of a next page: counted apart (loadingMore). */
  more?: boolean
  /** The offset of the last page this read loaded, once it answered: kept only then. Default 0. */
  from?: number | ((result: T) => number)
  /** A read of part of the list (one item of it): counted while it is out, but it never says the list was read. */
  part?: boolean
  /** A read replacing the list: it voids every read of it still out, and, failed, the list is to be read again before
   *  it is paged further. */
  replaces?: boolean
}

type Dispatch = { lists: { started: (p: any) => unknown; ended: (p: any) => unknown; replaced: (p: any) => unknown } }

// The store as it is now, once one is made (store.ts): what a read asks as it answers.
let liveState: (() => any) | undefined
export const listsReadFrom = (getState: () => any) => {
  liveState = getState
}

// Whether the account a list is of is reached now — asked of the store as it is (the models' writes ask the same).
function reached({ key }: ListKey) {
  const state = liveState?.()
  return !state?.auth || accountReached(state, accountOf(key))
}

// Every read of a list still out voided: one replacing it is starting. What it holds stays.
function supersede(dispatch: Dispatch, target: ListKey) {
  const id = readingKey(target)
  superseded.set(id, (superseded.get(id) || 0) + 1)
  dispatch.lists.replaced([target])
}

/** THE loader: a read of a list, counted while it is out, its answer (undefined: none) kept by `read` only while
 *  `current()` says the read is still of the list as it is, and the list then marked read — at the offset it reached —
 *  or, failed, left as it was (its offset that of the last page that answered). A read voided changes nothing here. */
export async function readList<T>(
  dispatch: Dispatch,
  target: ListKey,
  read: Read<T>,
  { more = false, from = 0, part = false, replaces = false }: Options<T> = {}
): Promise<T | undefined> {
  // A read replacing the list voids every read of it still out: one older answering after never lands on it, nor moves
  // its offset.
  if (replaces) supersede(dispatch, target)
  const gen = listGeneration(target)
  const current = () => listGeneration(target) === gen
  dispatch.lists.started({ ...target, gen, more })
  let result: T | undefined
  try {
    result = await read(current)
  } finally {
    // Read only where its rows could land: its account still reached as it answers (accountScope) — one left meanwhile
    // takes no rows, and its list must not say it was read.
    const ok = !part && result !== undefined && current() && reached(target)
    const offset = ok ? (typeof from === 'function' ? from(result as T) : from) : undefined
    const failed = !ok && result === undefined && current()
    dispatch.lists.ended({ ...target, gen, more, ok, from: offset, failedStale: replaces && failed })
  }
  return current() ? result : undefined
}

// Accounts let go of — forgotten or let in — counted: each, and every one.
function letGoAccounts(state: ListsState, accountIds: string[]) {
  const counts = { ...state.accounts }
  for (const id of [...accountIds, '*']) counts[id] = (counts[id] || 0) + 1
  state.accounts = counts
}

// A list let go of (its account let in, its rows replaced under it): counted, so a view showing it reads it again.
const letGoOf = (state: ListsState, id: string) => {
  state.voids = { ...state.voids, [id]: (state.voids?.[id] || 0) + 1 }
}

// A read of a list out now, voided by a read replacing it: no longer counted.
function voidReads(state: ListsState, id: string) {
  delete state.reading[id]
}

// Every list's reading reset to the generation as it is now, and its entry let go of (stale), where `which` says.
function letGo(state: ListsState, which: (list: ListName, key: string) => boolean) {
  const letGone = new Set<string>()
  const stale = (list: ListName, entries: ILookup<ListEntry>) =>
    Object.fromEntries(
      Object.entries(entries).map(([key, entry]) => {
        if (!which(list, key)) return [key, entry]
        letGone.add(readingKey({ list, key }))
        return [key, { ...entry, stale: true }]
      })
    )
  for (const place of ['entries', 'run'] as const) {
    state[place] ||= {}
    for (const list of Object.keys(state[place]) as ListName[]) state[place][list] = stale(list, state[place][list])
  }
  for (const id of Object.keys(state.reading)) {
    const [list, key] = [id.slice(0, id.indexOf(' ')) as ListName, id.slice(id.indexOf(' ') + 1)]
    if (which(list, key)) {
      delete state.reading[id]
      letGone.add(id)
    }
  }
  letGone.forEach(id => letGoOf(state, id))
  return state
}

export default createModel<RootModel>()({
  state: { ...defaultState },
  effects: dispatch => ({
    /** A device list an older build stored kept its own state (initialized, from): taken into the lists' state once,
     *  where it has none yet — so a list stored paged is read again as far as it was. */
    migrate(_: void, state) {
      for (const [key, slice] of Object.entries(state.devices || {}) as [string, any][]) {
        if (['default', CONNECTIONS_ACCOUNT].includes(key) || table(state.lists, 'devices')?.[key]) continue
        // Read, or read and expired since (rows kept, initialized cleared): its paging kept, and an expired one to be
        // read again — every page it had — before it is paged further.
        if (!slice?.initialized && !slice?.all?.length) continue
        const entry = { loaded: true, stale: !slice.initialized, from: slice.from || 0 }
        dispatch.lists.adopt({ list: 'devices', key, entry })
      }
    },
    /** Every read of this list still out voided: one replacing it is starting. What it holds stays. */
    supersede(target: ListKey) {
      supersede(dispatch, target)
    },
    /** The lists within an account's (a file's runs within its jobs), as they are now, start afresh: its rows were
     *  replaced under them. Every read of them still out voided. */
    dropWithin({ list, accountId }: { list: ListName; accountId: string }, state) {
      // Lists within it, not reads of one item of it (`<account>/<what>:<id>`), which no list read replaces.
      const within = (key: string) => key.startsWith(`${accountId}/`) && !key.includes(':')
      const reads = Object.keys(state.lists.reading)
        .filter(id => id.startsWith(`${list} `))
        .map(id => id.slice(list.length + 1))
      const keys = [...new Set([...Object.keys(table(state.lists, list) || {}), ...reads])].filter(within)
      for (const key of keys)
        superseded.set(readingKey({ list, key }), (superseded.get(readingKey({ list, key })) || 0) + 1)
      if (keys.length) dispatch.lists.drop({ list, keys })
    },
  }),
  reducers: {
    adopt(state: ListsState, { list, key, entry }: ListKey & { entry: ListEntry }) {
      const place = where(list)
      state[place] = { ...state[place], [list]: { ...state[place]?.[list], [key]: entry } }
      return state
    },
    /** These lists' reads out, voided by a read replacing them: none counted now. */
    replaced(state: ListsState, targets: ListKey[]) {
      for (const target of targets) voidReads(state, readingKey(target))
      return state
    },
    started(state: ListsState, { list, key, gen, more }: ListKey & { gen: string; more: boolean }) {
      const id = readingKey({ list, key })
      const reads = state.reading[id]?.gen === gen ? state.reading[id] : { gen, reads: 0, more: 0 }
      state.reading[id] = { gen, reads: reads.reads + 1, more: reads.more + (more ? 1 : 0) }
      return state
    },
    ended(
      state: ListsState,
      {
        list,
        key,
        gen,
        more,
        ok,
        from,
        failedStale,
      }: ListKey & { gen: string; more: boolean; ok: boolean; from?: number; failedStale?: boolean }
    ) {
      const id = readingKey({ list, key })
      const reads = state.reading[id]
      // Voided: what it counted into was reset as it was, and what it says is of nothing kept.
      if (reads?.gen !== gen) return state
      const left = { gen, reads: reads.reads - 1, more: reads.more - (more ? 1 : 0) }
      if (left.reads > 0) state.reading[id] = left
      else delete state.reading[id]
      // A next page moves the offset, but refreshes nothing before it: a list to be read again stays so.
      const before = table(state, list)?.[key]
      const read = {
        loaded: true,
        stale: more ? !!before?.stale : false,
        from: from ?? 0,
        // How many reads of it answered: a view revalidating what a read does not carry watches it.
        reads: (before?.reads || 0) + 1,
      }
      // A read replacing it that failed: the list shown is not what its settings ask — read again before it is paged.
      if (!ok && failedStale && table(state, list)?.[key])
        table(state, list)![key] = { ...table(state, list)![key], stale: true }
      const place = where(list)
      if (ok) state[place] = { ...state[place], [list]: { ...state[place]?.[list], [key]: read } }
      return state
    },
    /** These lists need reading again where they are next looked at (a cache expired), kept as they are. */
    expire(state: ListsState, { list, keys }: { list: ListName; keys: string[] }) {
      const entries = table(state, list)
      for (const key of keys) if (entries?.[key]) entries[key] = { ...entries[key], stale: true }
      return state
    },
    /** These lists start afresh — their rows were replaced by a read of another (a list within one): none read, from
     *  their first page. */
    drop(state: ListsState, { list, keys }: { list: ListName; keys: string[] }) {
      const entries = table(state, list)
      for (const key of keys) if (entries) delete entries[key]
      for (const key of keys) {
        delete state.reading[readingKey({ list, key })]
        letGoOf(state, readingKey({ list, key }))
      }
      return state
    },
    reset() {
      return { ...defaultState }
    },
    // An account forgotten: its lists' state goes, so one reached again starts afresh; every detail read was voided.
    [FORGET_ACCOUNTS](state: ListsState, forgotten: Forgotten) {
      const gone = (key: string) => accountOf(key) !== CONNECTIONS_ACCOUNT && isForgotten(forgotten, accountOf(key))
      const kept = (entries: ILookup<ListEntry> = {}) =>
        Object.fromEntries(Object.entries(entries).filter(([key]) => !gone(key)))
      for (const place of ['entries', 'run'] as const)
        for (const list of Object.keys(state[place] || {})) state[place][list] = kept(state[place][list])
      // Its reads out voided, and counted: a view showing one reads it again as it is reached again.
      for (const id of Object.keys(state.reading))
        if (gone(id.slice(id.indexOf(' ') + 1))) {
          delete state.reading[id]
          letGoOf(state, id)
        }
      letGoAccounts(state, forgotten === EVERY_ACCOUNT ? [] : forgotten)
      return letGo(state, list => ANY_FORGETTING.includes(list))
    },
    // Accounts let in: their lists need reading again, and every detail read was voided.
    [LET_IN_ACCOUNTS](state: ListsState, accountIds: string[]) {
      letGoAccounts(state, accountIds)
      return letGo(state, (list, key) => ANY_FORGETTING.includes(list) || accountIds.includes(accountOf(key)))
    },
  },
})

/** What reads of single items (a job, a product) found, by key and when they started: a list read started before one
 *  never undoes it — a copy of an item found since is not taken over it, and one found gone since is not put back. */
export class ReadAlone {
  private reads = new Map<string, { at: number; gone: boolean }>()
  constructor() {
    // An account forgotten: what was read of its items goes (keys `<account>/<id>`).
    accountCache(forgotten => {
      for (const map of [this.reads, this.listed] as Map<string, unknown>[])
        for (const key of [...map.keys()]) if (isForgotten(forgotten, accountOf(key))) map.delete(key)
    })
  }
  /** Whether what a read started at `at` found of the item would be news (found would take it), asked before acting on it. */
  newer(key: string, at: number): boolean {
    if (at < (this.reads.get(key)?.at ?? -Infinity) || at < (this.listed.get(key) ?? -Infinity)) return false
    const snapshot = this.complete.get(accountOf(key))
    return !(snapshot && at < snapshot.at && !snapshot.keys.has(key))
  }
  /** A read of the item on its own found it. Answers whether that is news: not where a newer read — of it, or a list
   *  listing it — answered already. */
  found(key: string, at: number): boolean {
    if (at < (this.reads.get(key)?.at ?? -Infinity) || at < (this.listed.get(key) ?? -Infinity)) return false
    const snapshot = this.complete.get(accountOf(key))
    if (snapshot && at < snapshot.at && !snapshot.keys.has(key)) return false
    this.reads.set(key, { at, gone: false })
    return true
  }
  // When a list read last listed each item: a read of it on its own started before, finding it gone, is outdated.
  private listed = new Map<string, number>()
  /** A list read started at `at` listed these items. */
  seen(keys: string[], at: number) {
    for (const key of keys) if (at > (this.listed.get(key) ?? -Infinity)) this.listed.set(key, at)
  }
  /** A complete list read started at `at` did not list these: gone then — an older read finding one never puts it back. */
  omitted(keys: string[], at: number) {
    for (const key of keys) this.missing(key, at)
  }
  // Each account's latest complete list: what it listed, and when it started — any item it left out was gone then,
  // held here or not.
  private complete = new Map<string, { at: number; keys: Set<string> }>()
  /** A complete list read of an account started at `at` listed exactly these. */
  completed(account: string, keys: string[], at: number) {
    if (at > (this.complete.get(account)?.at ?? -Infinity)) this.complete.set(account, { at, keys: new Set(keys) })
  }
  /** A read of the item on its own found it gone. Answers whether that is news: not where a newer read found it. */
  missing(key: string, at: number): boolean {
    if (at < (this.reads.get(key)?.at ?? -Infinity) || at < (this.listed.get(key) ?? -Infinity)) return false
    this.reads.set(key, { at, gone: true })
    return true
  }
  /** What a read of the item started after `since` found, if one did. */
  since(key: string, since: number) {
    const read = this.reads.get(key)
    return read && read.at > since ? read : undefined
  }
  /** Whether the item was last read on its own and found. */
  held(key: string) {
    return this.reads.get(key)?.gone === false
  }
}
