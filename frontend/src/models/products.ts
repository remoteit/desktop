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
import { ReadAlone, detailKey, listGeneration, listState, needsRead, readList } from './lists'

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
  all: IDeviceProduct[]
  selected: string[]
}

export const defaultState: ProductsState = {
  all: [],
  selected: [],
}

type ProductsAccountState = {
  [accountId: string]: ProductsState
}

// The latest credential refresh asked for, per account and product: a response to an earlier one is superseded and
// dropped, so a read that started before a change cannot land after it and put the old credentials back.
const credentialRefreshes = new Map<string, number>()
// The products read on their own (fetchSingle), by account: kept through a list read that does not list them.
const readAlone = new ReadAlone()
// A product's credential fields as held.
const credentialsOf = (product: IDeviceProduct) =>
  Object.fromEntries(CREDENTIAL_FIELDS.map(field => [field, product[field]]))

// When each product's credentials were last read (a full read, or a credentials read): an older read never puts them back.
const credentialsAt = new Map<string, number>()
// When the credentials a product list carries (registration code, command) were last read by one.
const summaryAt = new Map<string, number>()
const SUMMARY_CREDENTIALS = ['registrationCode', 'registrationCommand']
// The products being read on their own now, by key: a page mounting shares the read out.
const singleReads = new Map<string, { gen: string; read: Promise<IDeviceProduct | null> }>()
let credentialRefreshCount = 0

const defaultAccountState: ProductsAccountState = {
  default: { ...defaultState },
}

/** An account's products as views see them: and their state as a list (models/lists) — the one source of whether they
 *  are being read and were read. */
export function getProductModel(
  state: State,
  accountId?: string
): ProductsState & { fetching: boolean; initialized: boolean } {
  const id = accountId || selectActiveAccountId(state)
  const list = listState(state, 'products', id)
  return {
    ...(state.products[id] || state.products.default || defaultState),
    fetching: list.loading,
    initialized: list.loaded,
  }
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
          // Complete where it lists as many as there are: then it says which are gone.
          dispatch.products.replaceAll({
            accountId,
            products,
            complete: typeof total === 'number' && products.length >= total,
            since: startOf(response),
          })
          return true
        },
        { replaces: true }
      )
    },

    async fetchIfEmpty(accountId: string, state) {
      if (needsRead(state, 'products', accountId)) await dispatch.products.fetch(accountId)
    },

    /** A product read on its own. A page mounting shares a read of it out (`replace` unset); a refresh replaces it. */
    async fetchSingle({ id, accountId, replace }: { id: string; accountId: string; replace?: boolean }) {
      const key = productKey(accountId, id)
      // A refresh replaces the read out — superseded here, so the read it starts is the one shared after.
      if (replace) dispatch.lists.supersede({ list: 'products', key })
      // Shared only within its generation: one voided (its account forgotten or let in) is never waited on.
      const gen = listGeneration({ list: 'products', key })
      const out = singleReads.get(key)
      if (out && out.gen === gen && !replace) return out.read
      const read = dispatch.products.readSingle({ id, accountId })
      singleReads.set(key, { gen, read })
      try {
        return await read
      } finally {
        if (singleReads.get(key)?.read === read) singleReads.delete(key)
      }
    },

    async readSingle({ id, accountId }: { id: string; accountId: string }) {
      // A read of its own, apart from the list — reading the list again never voids it — and of its account: only that
      // account forgotten or let in voids it (models/lists).
      const product = await readList(
        dispatch,
        { list: 'products', key: productKey(accountId, id) },
        async current => {
          const response = await graphQLDeviceProduct(id, accountId)
          const product =
            response !== 'ERROR' ? response?.data?.data?.login?.account?.deviceProducts?.items?.[0] : undefined
          const started = startOf(response)
          // Written only where newer than what a list read since says of it.
          if (product && current() && readAlone.found(`${accountId}/${product.id}`, started)) {
            const credentialsKey = `${accountId}/${product.id}`
            const newer = started > (credentialsAt.get(credentialsKey) ?? -Infinity)
            if (newer) credentialsAt.set(credentialsKey, started)
            // Credentials read since (a rotation, a revocation) stay — as the store holds them when this is written.
            dispatch.products.storeRead({ accountId, product, keepCredentials: !newer })
          }
          // Asked for by its id and not found: it is gone (deleted, moved) — out of the list as held.
          if (response !== 'ERROR' && !product && current()) {
            if (readAlone.missing(`${accountId}/${id}`, started)) dispatch.products.dropProduct({ accountId, id })
          }
          return product ?? null
        },
        { part: true }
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
      const product = getProductModel(state, accountId).all.find(p => p.id === productId)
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
      const key = `${accountId}:${productId}`
      const request = ++credentialRefreshCount
      credentialRefreshes.set(key, request)
      const current = readFor(accountId)
      const response = await graphQLDeviceProduct(productId, accountId)
      // Voided (its account let in or forgotten meanwhile): no answer — nothing merged, nothing cleared.
      if (credentialRefreshes.get(key) !== request || !current()) return
      const fresh = response !== 'ERROR' ? response?.data?.data?.login?.account?.deviceProducts?.items?.[0] : undefined
      // Ordered with the reads that carry all of them (its full reads, and these): an older one never puts them back. A
      // list read carries two (its registration code and command): those, read by a list since, are the list's.
      const at = startOf(response)
      const productKey = `${accountId}/${productId}`
      if (fresh && at < (credentialsAt.get(productKey) ?? -Infinity)) return
      if (fresh) credentialsAt.set(productKey, at)
      const summarized = fresh && at < (summaryAt.get(productKey) ?? -Infinity)
      const fields = CREDENTIAL_FIELDS.filter(field => !summarized || !SUMMARY_CREDENTIALS.includes(field))
      dispatch.products.mergeCredentials({
        accountId,
        productId,
        credentials: Object.fromEntries(fields.map(field => [field, fresh?.[field]])) as IProductCredentials,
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
        selected: checked ? getProductModel(state, accountId).all.map(p => p.id) : [],
        accountId,
      })
    },

    clearSelection(accountId: string) {
      dispatch.products.set({ selected: [], accountId })
    },

    async addService({ productId, input, accountId }: { productId: string; input: ProductServiceInput; accountId: string }) {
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

    async removeService({ productId, serviceId, accountId }: { productId: string; serviceId: string; accountId: string }) {
      const response = await graphQLRemoveDeviceProductService(serviceId)
      if (response === 'ERROR') return false
      dispatch.products.removeProductService({ accountId, productId, serviceId })
      return true
    },

    async transferProduct({ productId, email, accountId }: { productId: string; email: string; accountId: string }, state) {
      const product = getProductModel(state, accountId).all.find(p => p.id === productId)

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

    // A product as read: into its account's list, made where it was not read yet, while the account is reached.
    async storeProduct({ accountId, product }: { accountId: string; product: IDeviceProduct }, state) {
      if (!accountReached(state, accountId)) return
      dispatch.products.putProduct({ accountId, product })
    },

    /** The account's products as the list read them — and those read on their own (fetchSingle) it does not list,
     *  kept: a product page's own read is never evicted by a list that does not reach it. */
    async replaceAll(
      {
        accountId,
        products,
        complete,
        since,
      }: { accountId: string; products: IDeviceProduct[]; complete: boolean; since: number },
      state
    ) {
      const held = state.products[accountId]?.all || []
      const key = (id: string) => `${accountId}/${id}`
      readAlone.seen(
        products.map(product => key(product.id)),
        since
      )
      if (complete)
        readAlone.completed(
          accountId,
          products.map(item => key(item.id)),
          since
        )
      if (complete)
        readAlone.omitted(
          held.filter(product => !products.some(listed => listed.id === product.id)).map(product => key(product.id)),
          since
        )
      // Each as the list sums it up, keeping what its own read found beyond that (join keys, warnings) — unless read on
      // its own since the list was asked for: found, as that read found it; gone, left out.
      const listed = products
        .filter(product => !readAlone.since(key(product.id), since)?.gone)
        .map(product => {
          const own = held.find(p => p.id === product.id)
          if (readAlone.since(key(product.id), since) && own) return own
          // Credentials it carries (registration code, command) only where none were read since it was asked for.
          const credentialsNewer = (credentialsAt.get(key(product.id)) ?? -Infinity) > since
          // Taken, the credentials it carries (registration code, command) are as of this read: an older credential read
          // never puts others back in those two.
          if (!credentialsNewer) summaryAt.set(key(product.id), since)
          return { ...own, ...product, ...(credentialsNewer && own ? credentialsOf(own) : {}) }
        })
      // One read on its own the list does not list stays — unless the list is every one, and it was not read since.
      const extra = held.filter(
        product =>
          readAlone.held(key(product.id)) &&
          !products.some(p => p.id === product.id) &&
          (!complete || !!readAlone.since(key(product.id), since))
      )
      dispatch.products.set({ all: [...listed, ...extra], accountId })
    },

    // A product read on its own, written — its credentials kept as held now where they were read since (`keepCredentials`).
    async storeRead(
      { accountId, product, keepCredentials }: { accountId: string; product: IDeviceProduct; keepCredentials: boolean },
      state
    ) {
      const held = state.products[accountId]?.all?.find(p => p.id === product.id)
      const kept = keepCredentials && held ? credentialsOf(held) : {}
      dispatch.products.storeProduct({ accountId, product: { ...product, ...kept } })
    },

    // A product gone: out of its account's list as it is now.
    async dropProduct({ accountId, id }: { accountId: string; id: string }, state) {
      const all = state.products[accountId]?.all
      if (all?.some(product => product.id === id))
        dispatch.products.set({ all: all.filter(product => product.id !== id), accountId })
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
    // Through storeProduct alone, which asks that the account is reached.
    putProduct(state: ProductsAccountState, { accountId, product }: { accountId: string; product: IDeviceProduct }) {
      const model = state[accountId] || defaultState
      const exists = model.all.some(p => p.id === product.id)
      const all = exists ? model.all.map(p => (p.id === product.id ? product : p)) : [...model.all, product]
      return { ...state, [accountId]: { ...model, all } }
    },
    // These change only an account's products already read: they never make its list.
    dropProducts(state: ProductsAccountState, { accountId, ids }: { accountId: string; ids: string[] }) {
      const model = state[accountId]
      if (!model) return state
      return {
        ...state,
        [accountId]: {
          ...model,
          all: model.all.filter(p => !ids.includes(p.id)),
          selected: model.selected.filter(id => !ids.includes(id)),
        },
      }
    },
    addProductService(
      state: ProductsAccountState,
      { accountId, productId, service }: { accountId: string; productId: string; service: IProductService }
    ) {
      const model = state[accountId]
      if (!model) return state
      const all = model.all.map(p => (p.id === productId ? { ...p, services: [...p.services, service] } : p))
      return { ...state, [accountId]: { ...model, all } }
    },
    removeProductService(
      state: ProductsAccountState,
      { accountId, productId, serviceId }: { accountId: string; productId: string; serviceId: string }
    ) {
      const model = state[accountId]
      if (!model) return state
      const all = model.all.map(p =>
        p.id === productId ? { ...p, services: p.services.filter(s => s.id !== serviceId) } : p
      )
      return { ...state, [accountId]: { ...model, all } }
    },
    mergeCredentials(
      state: ProductsAccountState,
      {
        accountId,
        productId,
        credentials,
      }: {
        accountId: string
        productId: string
        credentials: IProductCredentials
      }
    ) {
      const model = state[accountId]
      const product = model?.all.find(p => p.id === productId)
      // Nothing to change keeps every object as it is, so nothing that watches the product runs again.
      if (!product || CREDENTIAL_FIELDS.every(field => product[field] === credentials[field])) return state
      return {
        ...state,
        [accountId]: { ...model, all: model.all.map(p => (p.id === productId ? { ...p, ...credentials } : p)) },
      }
    },
  },
})
