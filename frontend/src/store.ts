import { numericVersion } from './helpers/versionHelper'
import { models, RootModel } from './models'
import { defaultChatState, IChatState } from './models/chat'
import { isChatPopout, popoutScopeId } from './services/chatPopout'
import {
  oidcCacheKey,
  oidcIsSupportTab,
  oidcShellHooks,
  oidcSubscribe,
  oidcTabAccountGone,
  oidcTabReady,
  oidcTabSubject,
} from './services/oidc'
import { createLogger, ReduxLoggerOptions } from 'redux-logger'
import { init, RematchDispatch, RematchRootState } from '@rematch/core'
import { createTransform, PersistConfig } from 'redux-persist'
import persistPlugin, { getPersistor } from '@rematch/persist'
import DateTransform from './helpers/DateTransform'
import { PERSISTED_MODELS } from './models/persistedModels'
import { ROW_KEYED_MODELS, withoutSecondaryRows } from './helpers/secondaryRows'
import immerPlugin from '@rematch/immer'
import { PER_RUN_MODELS, requestsAfter, withoutPerRun } from './models/accountScope'
import { newestStamp } from './models/itemCache'
import { listsReadFrom } from './models/lists'
import localForage from 'localforage'
import { accountCacheStorage, TAB_READY_MS } from './helpers/accountCache'
import { watchTabAccount } from './helpers/tabAccountWatch'

const loggerConfig: ReduxLoggerOptions = {
  predicate: () => !!(window as any).stateLogging,
}

// Persist only the durable chat fields — streaming/pendingConfirmation/error/
// health are runtime-only and must never survive a reload. ownerId IS durable: it is
// what syncIdentity compares against the signed-in user, so without it a reload resets
// ownerId to '' and the guard clears the transcript as if a different person had signed in.
const chatTransform = createTransform(
  (inbound: IChatState) => ({
    messages: inbound.messages,
    conversationId: inbound.conversationId,
    title: inbound.title,
    ownerId: inbound.ownerId,
  }),
  (outbound: Partial<IChatState>) => ({ ...defaultChatState, ...outbound }),
  { whitelist: ['chat'] }
)

// The chat popout is a SECOND full app instance on the same 'app' storage key. redux-persist
// with whitelist:[] does NOT disable writes — it still persists its _persist metadata (and an
// otherwise-empty state) to that shared key, clobbering the main window's cached accounts,
// devices, chat, etc. So the popout gets a storage adapter that reads/writes NOTHING: it adopts
// its transcript over the BroadcastChannel handoff and owns no durable state of its own.
const noopStorage = {
  getItem: () => Promise.resolve(null),
  setItem: () => Promise.resolve(),
  removeItem: () => Promise.resolve(),
}

// Another sign-in's rows, kept by a build with several sign-ins at once, are dropped as stored state loads
// (helpers/secondaryRows) — even when the stored state's owner is the person signing in now.
const secondaryRowsTransform = createTransform(
  (inbound: unknown) => inbound,
  (outbound: unknown, key) => withoutSecondaryRows(outbound, String(key)),
  { whitelist: ROW_KEYED_MODELS }
)

// What is this run's alone (models/accountScope's perRun: reads in flight) is never stored, and none is restored — not
// even one a build before this kept.
export const readsTransform = createTransform(
  (inbound: unknown, key) => withoutPerRun(inbound, String(key)),
  (outbound: unknown, key) => withoutPerRun(outbound, String(key)),
  { whitelist: PER_RUN_MODELS }
)

export const persistsState = !isChatPopout && !oidcIsSupportTab()

// One cache per account (helpers/accountCache): this tab's account's, asked for once the modules have loaded and — on a
// boot that completes a sign-in — once its account is known (oidcTabReady).
const accountStorage = accountCacheStorage(localForage, oidcCacheKey, oidcTabReady)

const persistConfig: PersistConfig<RootModel> = {
  key: 'app',
  version: numericVersion(),
  // The first read waits, on a boot that completes a sign-in, for its account (oidcTabReady, bounded at TAB_READY_MS):
  // restoring gives up only after that, so a slow exchange still restores the account's cache.
  timeout: TAB_READY_MS + 5000,
  // The popout and support tabs persist nothing (noopStorage), so neither can clobber a main window's cache.
  storage: persistsState ? accountStorage : noopStorage,
  whitelist: [...PERSISTED_MODELS],
  throttle: 1000,
  transforms: [DateTransform, chatTransform, secondaryRowsTransform, readsTransform],
}

export const store = init<RootModel>({
  models,
  plugins: [immerPlugin(), persistPlugin(persistConfig)],
  redux: {
    // @ts-ignore
    middlewares: [createLogger(loggerConfig)],
    // The popout persists nothing, so its account scope — the one the opening window handed it on
    // the URL — is its INITIAL state, exactly where a rehydrated main window's would come from.
    // Every org-scoped read (the chat's org above all) then resolves the same way in
    // both windows; accounts.parse still clears a scope the user is no member of.
    ...(isChatPopout && popoutScopeId
      ? { initialState: { accounts: { ...models.accounts.state, activeId: popoutScopeId } } }
      : {}),
  },
})

export const { dispatch } = store
// The lists' loader asks the store as it is when a read answers (models/lists).
listsReadFrom(() => store.getState())

export const persistor = getPersistor()
/* THIS TAB'S ACCOUNT GONE from the browser, or back (helpers/tabAccountWatch): heard once the tab's account is known —
   after the modules have loaded and, on a boot that completes a sign-in, once its exchange is in. */
setTimeout(() =>
  oidcTabReady().then(() =>
    watchTabAccount({
      subscribe: oidcSubscribe,
      gone: oidcTabAccountGone,
      bound: oidcTabSubject,
      onGone: () => void dispatch.auth.accountGone(),
      onBack: () => oidcShellHooks.reload(),
    })
  )
)
/** That account's cache — `key`, its cache key — written no more, and removed (two tabs of one account: signed out in
 *  one, the other would write it back). */
export const closeAccountCache = (key: string | null): Promise<void> =>
  persistsState ? accountStorage.close(key) : Promise.resolve()

/** Sign-out: this account's cache. */
export const purgePersisted = (): Promise<void> => persistor.purge()

// A device list an older build stored kept its own state: taken into the lists' state as the store is restored, before
// any page can read it as never read (models/lists migrate).
const stopMigrating = persistor.subscribe(() => {
  if (!persistor.getState().bootstrapped) return
  stopMigrating()
  void store.dispatch.lists?.migrate()
  // And the lists themselves, kept as plain rows by an older build: into the per-item caches (models/itemCache).
  for (const model of ['devices', 'jobs', 'products', 'files', 'networks'] as const)
    void (store.dispatch as any)[model]?.migrate?.()
  // Stamps a run before stored stay older than every request of this one, the clock set back meanwhile or not.
  const state = store.getState() as any
  const caches = [
    // Kept by account, each with its cache: devices, products.
    ...[state.devices, state.products].flatMap(slice => Object.values(slice || {}).map((model: any) => model?.items)),
    // Kept as caches by account: jobs, files, networks.
    ...[state.jobs, state.files, state.networks].flatMap(slice => Object.values(slice?.items || {})),
  ]
  const credentials = Object.values(state.products || {}).flatMap((model: any) =>
    Object.values(model?.credentialsAt || {})
  ) as number[]
  requestsAfter(Math.max(-Infinity, ...caches.map(cache => newestStamp(cache as any)), ...credentials))
})

export type Store = typeof store
export type Dispatch = RematchDispatch<RootModel>
export type State = RematchRootState<RootModel>
