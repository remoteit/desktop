import { createModel } from '@rematch/core'
import { RootModel } from '.'
import {
  graphQLDeviceProducts,
  graphQLDeviceProduct,
  graphQLCreateDeviceProduct,
  graphQLDeleteDeviceProduct,
  graphQLAddDeviceProductService,
  graphQLRemoveDeviceProductService,
  graphQLTransferDeviceProduct,
  graphQLCreateDeviceProductFromRegistration,
  graphQLUpdateDeviceProduct,
  graphQLRotateDeviceProductCode,
  graphQLRevokeDeviceProductCode,
  graphQLCreateDeviceProductOneTimeCode,
  graphQLCreateDeviceProductJoinKey,
  graphQLRevokeDeviceProductJoinKey,
  graphQLSetDeviceProductLifecycle,
  ProductLifecycle,
  ProductRegistrationService,
  ProductServiceInput,
} from '../services/graphQLDeviceProducts'
import { registrationCodesToRetire } from '../helpers/productCredentials'
import { selectActiveAccountId } from '../selectors/accounts'
import { State } from '../store'
import { accountReached, forgetsAccounts, readFor, startOf } from './accountScope'
import { detailKey, listGeneration, listState, needsRead, readList } from './lists'
import {
  Cache,
  cacheComplete,
  cacheDrop,
  cacheOf,
  cacheRows,
  cacheWrite,
  cached,
  cacheListed,
  listAsRead,
  writtenNow,
} from './itemCache'

export interface IProductService {
  id: string
  name: string
  type: { id: number; name: string } | null
  host: string | null
  port: number | null
  enabled: boolean
}

// A reusable code (registrationCodes) or a one-time code (oneTimeCodes, which carry an expiry and a use).
export interface IDeviceProductCode {
  code: string
  created: string
  revoked?: string | null
  expires?: string | null
  used?: number
  lastUsed?: string | null
}

// A join key as the product lists it: never the key itself, which only its creation answers.
export interface IDeviceProductJoinKey {
  id: string
  name: string
  creator?: { id: string; email?: string | null } | null
  created: string
  expires?: string | null
  revoked?: string | null
  lastUsed?: string | null
  joins: number
  maxJoins?: number | null
  joinRate: number
  inForce: boolean
  unused: boolean
  suggestion?: string | null
}

export interface IDeviceProduct {
  id: string
  name: string
  platform: { id: number; name: string | null } | null
  status: 'NEW' | 'LOCKED'
  registrationCode?: string | null
  registrationCommand?: string | null
  registrationCodes?: IDeviceProductCode[]
  oneTimeCodes?: IDeviceProductCode[]
  joinKeys?: IDeviceProductJoinKey[]
  registrationWarning?: string | null
  lifecycle?: ProductLifecycle
  tags?: string[]
  source?: string
  created: string
  updated: string
  services: IProductService[]
}

// What only the single-product read carries: the product's credentials, and its lifecycle — whether its devices register
// again with a join key at every boot. Every credential change reads them again, together, so the command, the codes,
// the keys and the warning never disagree.
const pickCredentials = (product: IDeviceProduct) =>
  Object.fromEntries(CREDENTIAL_FIELDS.map(field => [field, product[field]])) as IProductCredentials

const CREDENTIAL_FIELDS = [
  'registrationCode',
  'registrationCommand',
  'registrationCodes',
  'oneTimeCodes',
  'joinKeys',
  'registrationWarning',
  'lifecycle',
] as const

/** A product's own read: within its account's products (models/lists). */
export const productKey = (accountId: string, id: string) => detailKey(accountId, `product:${id}`)

export type IProductCredentials = Pick<IDeviceProduct, (typeof CREDENTIAL_FIELDS)[number]>

export type IJoinKeyInput = {
  productId: string
  name: string
  expires?: string
  joinRate?: number
  maxJoins?: number
}

export type ProductsState = {
  /** The list: its products' ids, in its order — each product as the account's cache holds it (`items`). */
  ids: string[]
  /** The account's products as read, by id, each with the stamp of the read that wrote it (models/itemCache). */
  items: Cache<IDeviceProduct>
  /** When each product's credentials were last read (a credential refresh, a read of it whole): their own freshness,
   *  apart from the rest of the product — a summary or a change carrying none of them never makes them older. */
  credentialsAt?: ILookup<number>
  selected: string[]
}

export const defaultState: ProductsState = {
  ids: [],
  items: {},
  selected: [],
}

type ProductsAccountState = {
  [accountId: string]: ProductsState
}

// The products being read on their own now, by key: a page mounting shares the read out.
const singleReads = new Map<string, { gen: string; read: Promise<IDeviceProduct | null> }>()

// A product read again: kept as held beyond what this read carries (a list's summary carries no join keys).
const mergeProduct = (held: IDeviceProduct, read: IDeviceProduct) => ({ ...held, ...read })

const defaultAccountState: ProductsAccountState = {
  default: { ...defaultState },
}

/** An account's products as views see them: its list's rows (`all`) as the cache holds each, and their state as a list
 *  (models/lists) — the one source of whether they are being read and were read. The same object while none of those
 *  changed, so views do not draw again. */
type ProductsView = ProductsState & { all: IDeviceProduct[]; fetching: boolean; initialized: boolean }
const views = new WeakMap<ProductsState, { fetching: boolean; initialized: boolean; view: ProductsView }>()
export function getProductModel(state: State, accountId?: string): ProductsView {
  const id = accountId || selectActiveAccountId(state)
  const list = listState(state, 'products', id)
  const slice = state.products[id] || state.products.default || defaultState
  const last = views.get(slice)
  if (last && last.fetching === list.loading && last.initialized === list.loaded) return last.view
  const view = { ...slice, all: cacheRows(slice.items, slice.ids), fetching: list.loading, initialized: list.loaded }
  views.set(slice, { fetching: list.loading, initialized: list.loaded, view })
  return view
}

export default createModel<RootModel>()({
  state: { ...defaultAccountState },
  effects: dispatch => ({
    async fetch(accountId: string) {
      await readList(
        dispatch,
        { list: 'products', key: accountId },
        async current => {
          const response = await graphQLDeviceProducts({ accountId })
          if (response === 'ERROR' || !current()) return undefined
          const products = response?.data?.data?.login?.account?.deviceProducts?.items || []
          const total = response?.data?.data?.login?.account?.deviceProducts?.total
          console.log('LOADED PRODUCTS', products)
          // Complete where it lists as many as there are: then it says which are gone. Each as of when this read was
          // sent: a newer read of one stands (models/itemCache).
          const complete = typeof total === 'number' && products.length >= total
          dispatch.products.write({ accountId, products, at: startOf(response), list: 'replace', complete })
          return true
        },
        { replaces: true }
      )
    },

    async fetchIfEmpty(accountId: string, state) {
      if (needsRead(state, 'products', accountId)) await dispatch.products.fetch(accountId)
    },

    /** A product read on its own. A page mounting shares a read of it out. Reads of it overlapping need no ordering:
     *  each writes through the cache, the newest winning (models/itemCache). */
    async fetchSingle({ id, accountId, fresh }: { id: string; accountId: string; fresh?: boolean }) {
      const key = productKey(accountId, id)
      // Shared only within its generation: one voided (its account forgotten or let in) is never waited on. An explicit
      // Refresh (`fresh`) reads at once, never behind a read out (stalled, perhaps): the one out is let go of, and the
      // cache keeps whichever answer is newer (models/itemCache). The pages mounting after share the fresh one.
      const out = singleReads.get(key)
      if (out && out.gen === listGeneration({ list: 'products', key }) && !fresh) return out.read
      const read = dispatch.products.readSingle({ id, accountId, fresh })
      singleReads.set(key, { gen: listGeneration({ list: 'products', key }), read })
      try {
        return await read
      } finally {
        if (singleReads.get(key)?.read === read) singleReads.delete(key)
      }
    },

    async readSingle({ id, accountId, fresh }: { id: string; accountId: string; fresh?: boolean }) {
      // A read of its own, apart from the list — reading the list again never voids it — and of its account: only that
      // account forgotten or let in voids it (models/lists).
      const product = await readList(
        dispatch,
        { list: 'products', key: productKey(accountId, id) },
        async current => {
          const response = await graphQLDeviceProduct(id, accountId)
          if (response === 'ERROR' || !current()) return undefined
          const product = response?.data?.data?.login?.account?.deviceProducts?.items?.[0]
          // Found: into the cache. Asked for by its id and not found: gone. Either only where this read is newer than
          // what the cache holds of it.
          dispatch.products.write({
            accountId,
            products: product ? [product] : [],
            at: startOf(response),
            drop: product ? [] : [id],
          })
          return product ?? null
        },
        { part: true, replaces: fresh }
      )
      return product || null
    },

    // Each answer below changes the account's products as they are when it comes (the reducers), never a copy read
    // before the request: products read meanwhile stay.
    async create(input: { name: string; platform: string; accountId: string }) {
      const response = await graphQLCreateDeviceProduct(input)
      const product = response !== 'ERROR' ? response?.data?.data?.createDeviceProduct : undefined
      if (!product) return null
      dispatch.products.storeProduct({ accountId: input.accountId, product })
      return product
    },

    // The legacy portal keeps two codes in use. A product with join keys keeps its earlier reusable codes
    // until an admin explicitly revokes them.
    async rotateCode(
      { productId, revokePrevious, accountId }: { productId: string; revokePrevious?: boolean; accountId: string },
      state
    ) {
      const product = cached(state.products[accountId]?.items, productId)
      const retired = product ? registrationCodesToRetire(product, revokePrevious) : []
      const response = await graphQLRotateDeviceProductCode(productId)
      if (response === 'ERROR' || !response?.data?.data?.rotateDeviceProductCode) return false
      let revoked = true
      for (const { code } of retired) {
        const result = await graphQLRevokeDeviceProductCode(productId, code)
        if (result === 'ERROR' || !result?.data?.data?.revokeDeviceProductCode) revoked = false
      }
      await dispatch.products.refreshCredentials({ productId, accountId })
      return revoked
    },

    // A reusable code or a one-time code: graphql revokes either.
    async revokeCode({ productId, code, accountId }: { productId: string; code: string; accountId: string }) {
      const response = await graphQLRevokeDeviceProductCode(productId, code)
      if (response === 'ERROR' || !response?.data?.data?.revokeDeviceProductCode) return false
      await dispatch.products.refreshCredentials({ productId, accountId })
      return true
    },

    // "Add one device": a code that registers one device within 24 hours. One-time codes stay readable in the product's
    // list, so the new one is also answered for the dialog that shows it.
    async createOneTimeCode({
      productId,
      accountId,
    }: {
      productId: string
      accountId: string
    }): Promise<IDeviceProductCode | undefined> {
      const response = await graphQLCreateDeviceProductOneTimeCode(productId)
      const code: IDeviceProductCode | undefined =
        response === 'ERROR' ? undefined : response?.data?.data?.createDeviceProductOneTimeCode
      if (!code) return undefined
      await dispatch.products.refreshCredentials({ productId, accountId })
      return code
    },

    // The key itself is answered to the caller alone, the dialog that shows it once: it goes into no action, no state
    // and no log. What the store keeps of the new key comes from the product's list, which never carries it.
    async createJoinKey({
      accountId,
      ...input
    }: IJoinKeyInput & { accountId: string }): Promise<{ key?: string; reason?: string }> {
      const response = await graphQLCreateDeviceProductJoinKey(input)
      if (response === 'ERROR') return {}
      if ('reason' in response) return { reason: response.reason }
      const key: string | undefined = response?.data?.data?.createDeviceProductJoinKey?.key
      if (!key) return {}
      await dispatch.products.refreshCredentials({ productId: input.productId, accountId })
      return { key }
    },

    async revokeJoinKey({ productId, id, accountId }: { productId: string; id: string; accountId: string }) {
      const response = await graphQLRevokeDeviceProductJoinKey(productId, id)
      if (response === 'ERROR' || !response?.data?.data?.revokeDeviceProductJoinKey) return false
      await dispatch.products.refreshCredentials({ productId, accountId })
      return true
    },

    // Persistent or ephemeral: refused, in graphql's words, while one of its devices runs a daemon that cannot keep its
    // identity in memory. Read again as a credential change is.
    async setLifecycle({
      productId,
      lifecycle,
      accountId,
    }: {
      productId: string
      lifecycle: ProductLifecycle
      accountId: string
    }): Promise<{ reason?: string }> {
      const response = await graphQLSetDeviceProductLifecycle(productId, lifecycle)
      if (response === 'ERROR') return { reason: '' }
      if ('reason' in response) return { reason: response.reason }
      await dispatch.products.refreshCredentials({ productId, accountId })
      return {}
    },

    // A product's credentials as graphql has them after one changed, in the account the change was made in. Only the
    // credential fields are merged, into the store as it is when the read returns (mergeCredentials), so a change made
    // meanwhile is kept. When the read fails they are cleared rather than left stale (a revoked code must not stay on
    // screen as the one to register with); the settings page reads them again.
    async refreshCredentials({ productId, accountId }: { productId: string; accountId: string }) {
      const current = readFor(accountId)
      const sent = writtenNow()
      const response = await graphQLDeviceProduct(productId, accountId)
      // Voided (its account let in or forgotten meanwhile): no answer — nothing merged, nothing cleared.
      if (!current()) return
      const fresh = response !== 'ERROR' ? response?.data?.data?.login?.account?.deviceProducts?.items?.[0] : undefined
      // Through the cache like any read of it (models/itemCache): an older one, answering after, changes nothing.
      dispatch.products.mergeCredentials({
        accountId,
        productId,
        credentials: Object.fromEntries(CREDENTIAL_FIELDS.map(field => [field, fresh?.[field]])) as IProductCredentials,
        at: response === 'ERROR' ? sent : startOf(response),
      })
    },

    async delete({ id, accountId }: { id: string; accountId: string }) {
      const response = await graphQLDeleteDeviceProduct(id)
      if (response === 'ERROR') return false
      dispatch.products.dropProducts({ accountId, ids: [id] })
      return true
    },

    async deleteSelected(accountId: string, state) {
      const { selected } = getProductModel(state, accountId)
      if (!selected.length) return

      const results = await Promise.all(selected.map(id => graphQLDeleteDeviceProduct(id)))

      const successIds = selected.filter((_id, i) => results[i] !== 'ERROR')
      dispatch.products.dropProducts({ accountId, ids: successIds })
      dispatch.products.set({ selected: [], accountId })
    },

    select({ id, accountId }: { id: string; accountId: string }, state) {
      const { selected } = getProductModel(state, accountId)
      if (selected.includes(id)) {
        dispatch.products.set({ selected: selected.filter(s => s !== id), accountId })
      } else {
        dispatch.products.set({ selected: [...selected, id], accountId })
      }
    },

    selectAll({ checked, accountId }: { checked: boolean; accountId: string }, state) {
      dispatch.products.set({
        selected: checked ? getProductModel(state, accountId).ids : [],
        accountId,
      })
    },

    clearSelection(accountId: string) {
      dispatch.products.set({ selected: [], accountId })
    },

    async addService({
      productId,
      input,
      accountId,
    }: {
      productId: string
      input: ProductServiceInput
      accountId: string
    }) {
      const response = await graphQLAddDeviceProductService(productId, input)
      if (response === 'ERROR') return null
      const service: IProductService | undefined = response?.data?.data?.addDeviceProductService
      if (service) dispatch.products.addProductService({ accountId, productId, service })
      return service
    },

    async createFromRegistration(input: {
      platform: number
      tags?: string[]
      services: ProductRegistrationService[]
      accountId: string
    }) {
      const response = await graphQLCreateDeviceProductFromRegistration(input)
      const product = response !== 'ERROR' ? response?.data?.data?.createDeviceProductFromRegistration : undefined
      if (!product) return null
      dispatch.products.storeProduct({ accountId: input.accountId, product })
      return product
    },

    async updateProduct({
      id,
      input,
      accountId,
    }: {
      id: string
      input: { name?: string; platform?: number; tags?: string[] }
      accountId: string
    }) {
      const response = await graphQLUpdateDeviceProduct(id, input)
      if (response === 'ERROR') return null
      const product = response?.data?.data?.updateDeviceProduct
      if (product) dispatch.products.storeProduct({ accountId, product })
      return product
    },

    async removeService({
      productId,
      serviceId,
      accountId,
    }: {
      productId: string
      serviceId: string
      accountId: string
    }) {
      const response = await graphQLRemoveDeviceProductService(serviceId)
      if (response === 'ERROR') return false
      dispatch.products.removeProductService({ accountId, productId, serviceId })
      return true
    },

    async transferProduct(
      { productId, email, accountId }: { productId: string; email: string; accountId: string },
      state
    ) {
      const product = cached(state.products[accountId]?.items, productId)

      if (!product) return false

      dispatch.ui.set({ transferring: true })
      const response = await graphQLTransferDeviceProduct(productId, email)

      if (response !== 'ERROR') {
        dispatch.products.dropProducts({ accountId, ids: [productId] })
        dispatch.ui.set({
          successMessage: `"${product.name}" was successfully transferred to ${email}.`,
        })
        dispatch.ui.set({ transferring: false })
        return true
      }

      dispatch.ui.set({ transferring: false })
      return false
    },

    // A product as a change here answers it: into its account's cache and list, as of now.
    async storeProduct({ accountId, product }: { accountId: string; product: IDeviceProduct }) {
      await dispatch.products.write({ accountId, products: [product], at: writtenNow(), list: 'add' })
    },

    /** THE write of an account's products (models/itemCache): each as a read stamped `at` found it, where no older than
     *  what is held — merged into it; those it says are gone (`drop`) removed likewise; its list replaced by what the
     *  read lists, or added to. To the account named, while it is reached (accountScope). */
    async write(
      params: {
        accountId: string
        products: IDeviceProduct[]
        at: number
        list?: 'replace' | 'add'
        drop?: string[]
        complete?: boolean
      },
      state
    ) {
      if (!accountReached(state, params.accountId)) return
      dispatch.products.cache(params)
    },

    // An older build's stored lists, as the cache and its ids (models/itemCache): read as of before this run.
    async migrate(_: void, state) {
      for (const [accountId, model] of Object.entries(state.products || {}) as [string, any][]) {
        if (!Array.isArray(model?.all) || model.items) continue
        const { all, ...rest } = model
        dispatch.products.rootSet({
          [accountId]: { ...rest, ids: all.map((p: IDeviceProduct) => p.id), items: cacheOf(all) },
        })
      }
    },

    // An account's products and their view: to that account, while it is reached (accountScope).
    async set(params: Partial<ProductsState> & { accountId: string }, state) {
      const { accountId, ...values } = params
      if (!accountReached(state, accountId)) return
      await dispatch.products.rootSet({ [accountId]: { ...(state.products[accountId] || defaultState), ...values } })
    },
  }),
  reducers: {
    ...forgetsAccounts('products'),
    reset(state: ProductsAccountState) {
      state = { ...defaultAccountState }
      return state
    },
    rootSet(state: ProductsAccountState, params: ProductsAccountState) {
      Object.keys(params).forEach(key => (state[key] = params[key]))
      return state
    },
    cache(
      state: ProductsAccountState,
      {
        accountId,
        products,
        at,
        list,
        drop = [],
        complete,
      }: {
        accountId: string
        products: IDeviceProduct[]
        at: number
        list?: 'replace' | 'add'
        drop?: string[]
        complete?: boolean
      }
    ) {
      const model = state[accountId] || defaultState
      const read = products.map(p => p.id)
      const credentialsAt = { ...model.credentialsAt }
      let items = cacheDrop(cacheWrite(model.items, products, at, mergeProduct), drop, at)
      // Credentials newer than this read stay as they were read; one carrying them all is their newest read.
      for (const product of products) {
        const entry = items[product.id]
        if (entry?.at !== at || !entry.item) continue
        const held = cached(model.items, product.id)
        if ((credentialsAt[product.id] ?? -Infinity) > at && held)
          items = { ...items, [product.id]: { ...entry, item: { ...entry.item, ...pickCredentials(held) } } }
        else if (CREDENTIAL_FIELDS.every(field => field in product)) credentialsAt[product.id] = at
      }
      // Every product there is: those it leaves out gone (models/itemCache).
      if (complete) items = cacheComplete(items, read, at)
      // Read or made on its own: a member of the list till a list read since leaves it out.
      if (list === 'add') items = cacheListed(items, read, at)
      const ids =
        list === 'replace'
          ? listAsRead(items, model.ids, read, at)
          : list === 'add'
          ? [...model.ids, ...read.filter(id => !model.ids.includes(id))]
          : model.ids
      // Shown only while held: one gone (by this read or a newer) is out.
      const shown = ids.filter(id => items[id]?.item)
      return {
        ...state,
        [accountId]: {
          ...model,
          items,
          ids: shown,
          credentialsAt,
          selected: model.selected.filter(id => shown.includes(id)),
        },
      }
    },
    // Deleted or moved here: gone as of now.
    dropProducts(state: ProductsAccountState, { accountId, ids }: { accountId: string; ids: string[] }) {
      const model = state[accountId]
      if (!model) return state
      return {
        ...state,
        [accountId]: {
          ...model,
          items: cacheDrop(model.items, ids, writtenNow()),
          ids: model.ids.filter(id => !ids.includes(id)),
          selected: model.selected.filter(id => !ids.includes(id)),
        },
      }
    },
    // These change only an account's products already read, as of now: they never make its list.
    addProductService(
      state: ProductsAccountState,
      { accountId, productId, service }: { accountId: string; productId: string; service: IProductService }
    ) {
      const model = state[accountId]
      const product = cached(model?.items, productId)
      if (!product) return state
      const changed = { ...product, services: [...product.services, service] }
      return { ...state, [accountId]: { ...model, items: cacheWrite(model.items, [changed], writtenNow()) } }
    },
    removeProductService(
      state: ProductsAccountState,
      { accountId, productId, serviceId }: { accountId: string; productId: string; serviceId: string }
    ) {
      const model = state[accountId]
      const product = cached(model?.items, productId)
      if (!product) return state
      const changed = { ...product, services: product.services.filter(s => s.id !== serviceId) }
      return { ...state, [accountId]: { ...model, items: cacheWrite(model.items, [changed], writtenNow()) } }
    },
    /** A product's credentials as a read stamped `at` found them: merged where it is no older than what is held. */
    mergeCredentials(
      state: ProductsAccountState,
      {
        accountId,
        productId,
        credentials,
        at,
      }: {
        accountId: string
        productId: string
        credentials: IProductCredentials
        at: number
      }
    ) {
      const model = state[accountId]
      const product = cached(model?.items, productId)
      // Their own freshness (credentialsAt): a newer read of them stands — whatever else was written of the product since.
      if (!product || at < (model.credentialsAt?.[productId] ?? -Infinity)) return state
      const credentialsAt = { ...model.credentialsAt, [productId]: at }
      // Nothing to change keeps every object as it is, so nothing that watches the product runs again.
      if (CREDENTIAL_FIELDS.every(field => product[field] === credentials[field]))
        return model.credentialsAt?.[productId] === at ? state : { ...state, [accountId]: { ...model, credentialsAt } }
      // The product keeps its own stamp: no read of the rest of it is refused for these.
      const entry = model.items[productId]
      return {
        ...state,
        [accountId]: {
          ...model,
          credentialsAt,
          items: { ...model.items, [productId]: { ...entry, item: { ...product, ...credentials } } },
        },
      }
    },
  },
})
