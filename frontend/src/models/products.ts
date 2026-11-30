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
  ProductRegistrationService,
  ProductServiceInput,
} from '../services/graphQLDeviceProducts'
import { selectActiveAccountId } from '../selectors/accounts'
import { State } from '../store'

export interface IProductService {
  id: string
  name: string
  type: { id: number; name: string } | null
  host: string | null
  port: number | null
  enabled: boolean
}

export function productServiceInput(form: IService): ProductServiceInput {
  return {
    name: (form.name || '').trim(),
    type: String(form.typeID),
    host: form.host,
    port: form.port || 1,
    enabled: !!form.enabled,
  }
}

async function removeProductService(id: string) {
  const response = await graphQLRemoveDeviceProductService(id)
  return response !== 'ERROR' && !!response?.data?.data?.removeDeviceProductService
}

export interface IDeviceProductCode {
  code: string
  created: string
  revoked?: string | null
}

export interface IDeviceProduct {
  id: string
  name: string
  platform: { id: number; name: string | null } | null
  status: 'NEW' | 'LOCKED'
  registrationCode?: string
  registrationCommand?: string
  registrationCodes?: IDeviceProductCode[]
  tags?: string[]
  source?: string
  created: string
  updated: string
  services: IProductService[]
}

export type ProductsState = {
  initialized: boolean
  fetching: boolean
  all: IDeviceProduct[]
  selected: string[]
  replaced?: ILookup<string>
  updating?: string[]
}

export const defaultState: ProductsState = {
  initialized: false,
  fetching: false,
  all: [],
  selected: [],
}

// An edit gives a service a new id, so the old id, still named by earlier history entries, leads to its latest copy.
export function replacementOf(model: ProductsState, serviceId: string): string | undefined {
  let id = model.replaced?.[serviceId]
  while (id && model.replaced?.[id]) id = model.replaced[id]
  return id
}

type ProductsAccountState = {
  [accountId: string]: ProductsState
}

// The latest code refresh asked for, per account and product: a response to an earlier one is superseded and dropped,
// so a read that started before a rotation or revocation cannot land after it and put the old codes back.
const codeRefreshes = new Map<string, number>()
let codeRefreshCount = 0

// A product read in flight while one of its services is edited can carry the replaced service back into the store, where
// editing it again would add a duplicate; fetchSingle stores no read that an edit overlapped.
const serviceEdits = new Map<string, number>()
const markServiceEdit = (key: string) => serviceEdits.set(key, (serviceEdits.get(key) || 0) + 1)

const defaultAccountState: ProductsAccountState = {
  default: { ...defaultState },
}

// Helper to get product model for a specific account
export function getProductModel(state: State, accountId?: string): ProductsState {
  const activeAccountId = selectActiveAccountId(state)
  return state.products[accountId || activeAccountId] || state.products.default || defaultState
}

export default createModel<RootModel>()({
  state: { ...defaultAccountState },
  effects: dispatch => ({
    async fetch(_: void, state) {
      const accountId = selectActiveAccountId(state)
      dispatch.products.set({ fetching: true, accountId })
      const response = await graphQLDeviceProducts({ accountId })
      if (response !== 'ERROR') {
        const products = response?.data?.data?.login?.account?.deviceProducts?.items || []
        console.log('LOADED PRODUCTS', products)
        dispatch.products.set({ all: products, initialized: true, accountId })
      }
      dispatch.products.set({ fetching: false, accountId })
    },

    async fetchIfEmpty(_: void, state) {
      const accountId = selectActiveAccountId(state)
      const productModel = getProductModel(state, accountId)
      // Only fetch if not initialized for this account
      if (!productModel.initialized) {
        await dispatch.products.fetch()
      }
    },

    async fetchSingle(params: string | { id: string; accountId?: string }, state) {
      const { id, accountId: owner } = typeof params === 'string' ? { id: params, accountId: undefined } : params
      const accountId = owner || selectActiveAccountId(state)
      const key = `${accountId}:${id}`
      const edits = serviceEdits.get(key)
      dispatch.products.set({ fetching: true, accountId })
      const response = await graphQLDeviceProduct(id, accountId)
      if (response !== 'ERROR') {
        const items = response?.data?.data?.login?.account?.deviceProducts?.items || []
        const product = items[0]
        if (product) {
          if (serviceEdits.get(key) === edits) dispatch.products.putProduct({ accountId, product })
          dispatch.products.set({ fetching: false, accountId })
          return product
        }
      }
      dispatch.products.set({ fetching: false, accountId })
      return null
    },

    async create(input: { name: string; platform: string }, state) {
      const accountId = selectActiveAccountId(state)
      const response = await graphQLCreateDeviceProduct({ ...input, accountId })
      if (response !== 'ERROR') {
        const newProduct = response?.data?.data?.createDeviceProduct
        if (newProduct) {
          const productModel = getProductModel(state, accountId)
          dispatch.products.set({
            all: [...productModel.all, newProduct],
            accountId,
          })
          return newProduct
        }
      }
      return null
    },

    // graphql keeps every code until it is revoked, so the app's limit of two in use is applied here: a replacement revokes
    // any code older than the one it replaces, and that one too with revokePrevious.
    async rotateCode({ productId, revokePrevious }: { productId: string; revokePrevious?: boolean }, state) {
      const accountId = selectActiveAccountId(state)
      const product = getProductModel(state, accountId).all.find(p => p.id === productId)
      const retired = (product?.registrationCodes || []).filter(code => !code.revoked).slice(revokePrevious ? 0 : 1)
      const response = await graphQLRotateDeviceProductCode(productId)
      if (response === 'ERROR' || !response?.data?.data?.rotateDeviceProductCode) return false
      let revoked = true
      for (const { code } of retired) {
        const result = await graphQLRevokeDeviceProductCode(productId, code)
        if (result === 'ERROR' || !result?.data?.data?.revokeDeviceProductCode) revoked = false
      }
      await dispatch.products.refreshCodes({ productId, accountId })
      return revoked
    },

    async revokeCode({ productId, code }: { productId: string; code: string }, state) {
      const accountId = selectActiveAccountId(state)
      const response = await graphQLRevokeDeviceProductCode(productId, code)
      if (response === 'ERROR' || !response?.data?.data?.revokeDeviceProductCode) return false
      await dispatch.products.refreshCodes({ productId, accountId })
      return true
    },

    // A product's codes as graphql has them after a code changed, in the account the change was made in: the active
    // account can change while the mutation runs. Only the code fields are merged, into the store as it is when the read
    // returns (mergeCodes), so a change made meanwhile is kept. When the read fails they are cleared rather than left
    // stale (a revoked code must not stay on screen as the one to register with); the settings page reads them again.
    async refreshCodes({ productId, accountId }: { productId: string; accountId: string }) {
      const key = `${accountId}:${productId}`
      const request = ++codeRefreshCount
      codeRefreshes.set(key, request)
      const response = await graphQLDeviceProduct(productId, accountId)
      if (codeRefreshes.get(key) !== request) return
      const fresh = response !== 'ERROR' ? response?.data?.data?.login?.account?.deviceProducts?.items?.[0] : undefined
      dispatch.products.mergeCodes({
        accountId,
        productId,
        codes: {
          registrationCode: fresh?.registrationCode,
          registrationCommand: fresh?.registrationCommand,
          registrationCodes: fresh?.registrationCodes,
        },
      })
    },

    async delete(id: string, state) {
      const accountId = selectActiveAccountId(state)
      const response = await graphQLDeleteDeviceProduct(id)
      if (response === 'ERROR') return false
      const productModel = getProductModel(state, accountId)
      dispatch.products.set({
        all: productModel.all.filter(p => p.id !== id),
        selected: productModel.selected.filter(s => s !== id),
        accountId,
      })
      return true
    },

    async deleteSelected(_: void, state) {
      const accountId = selectActiveAccountId(state)
      const productModel = getProductModel(state, accountId)
      const { selected, all } = productModel
      if (!selected.length) return

      const results = await Promise.all(
        selected.map(id => graphQLDeleteDeviceProduct(id))
      )

      const successIds = selected.filter((_id, i) => results[i] !== 'ERROR')

      dispatch.products.set({
        all: all.filter(p => !successIds.includes(p.id)),
        selected: [],
        accountId,
      })
    },

    select(id: string, state) {
      const accountId = selectActiveAccountId(state)
      const productModel = getProductModel(state, accountId)
      const { selected } = productModel
      if (selected.includes(id)) {
        dispatch.products.set({ selected: selected.filter(s => s !== id), accountId })
      } else {
        dispatch.products.set({ selected: [...selected, id], accountId })
      }
    },

    selectAll(checked: boolean, state) {
      const accountId = selectActiveAccountId(state)
      const productModel = getProductModel(state, accountId)
      dispatch.products.set({
        selected: checked ? productModel.all.map(p => p.id) : [],
        accountId,
      })
    },

    clearSelection(_: void, state) {
      const accountId = selectActiveAccountId(state)
      dispatch.products.set({ selected: [], accountId })
    },

    async addService(
      { productId, input }: { productId: string; input: ProductServiceInput },
      state
    ) {
      const accountId = selectActiveAccountId(state)
      const response = await graphQLAddDeviceProductService(productId, input)
      if (response !== 'ERROR') {
        const newService = response?.data?.data?.addDeviceProductService
        if (newService) dispatch.products.insertService({ accountId, productId, service: newService })
        return newService
      }
      return null
    },

    async createFromRegistration(
      input: {
        platform: number
        tags?: string[]
        services: ProductRegistrationService[]
      },
      state
    ) {
      const accountId = selectActiveAccountId(state)
      const response = await graphQLCreateDeviceProductFromRegistration({ ...input, accountId })
      if (response !== 'ERROR') {
        const newProduct = response?.data?.data?.createDeviceProductFromRegistration
        if (newProduct) {
          const productModel = getProductModel(state, accountId)
          dispatch.products.set({
            all: [...productModel.all, newProduct],
            accountId,
          })
          return newProduct
        }
      }
      return null
    },

    async updateProduct(
      { id, input }: { id: string; input: { name?: string; platform?: number; tags?: string[] } },
      state
    ) {
      const accountId = selectActiveAccountId(state)
      const response = await graphQLUpdateDeviceProduct(id, input)
      if (response !== 'ERROR') {
        const updatedProduct = response?.data?.data?.updateDeviceProduct
        if (updatedProduct) {
          const productModel = getProductModel(state, accountId)
          dispatch.products.set({
            all: productModel.all.map(p => (p.id === id ? updatedProduct : p)),
            accountId,
          })
        }
        return updatedProduct
      }
      return null
    },

    // graphql has no edit for a product's service, so the changed one is added before the old one is removed. A removal
    // that seems to fail may still have gone through, so the added one is only taken back out while the old one remains.
    async updateService(
      { productId, serviceId, input }: { productId: string; serviceId: string; input: ProductServiceInput },
      state
    ) {
      const accountId = selectActiveAccountId(state)
      if (getProductModel(state, accountId).updating?.includes(serviceId)) return null
      const key = `${accountId}:${productId}`
      dispatch.products.setUpdating({ accountId, serviceId, updating: true })
      markServiceEdit(key)
      try {
        const added = await graphQLAddDeviceProductService(productId, input)
        const service: IProductService | undefined =
          added === 'ERROR' ? undefined : added?.data?.data?.addDeviceProductService
        if (!service) return null
        if (await removeProductService(serviceId)) {
          dispatch.products.replaceService({ accountId, productId, serviceId, service })
          return service
        }
        const product: IDeviceProduct | null = await dispatch.products.fetchSingle({ id: productId, accountId })
        if (!product) {
          dispatch.products.insertService({ accountId, productId, service })
          return null
        }
        if (!product.services.some(s => s.id === serviceId)) {
          dispatch.products.replaceService({ accountId, productId, serviceId, service })
          return service
        }
        await dispatch.products.removeService({ productId, serviceId: service.id, accountId })
        return null
      } finally {
        markServiceEdit(key)
        dispatch.products.setUpdating({ accountId, serviceId, updating: false })
      }
    },

    async removeService(
      { productId, serviceId, accountId: owner }: { productId: string; serviceId: string; accountId?: string },
      state
    ) {
      const accountId = owner || selectActiveAccountId(state)
      if (getProductModel(state, accountId).updating?.includes(serviceId)) return false
      if (await removeProductService(serviceId)) {
        dispatch.products.dropService({ accountId, productId, serviceId })
        return true
      }
      return false
    },

    async transferProduct({ productId, email }: { productId: string; email: string }, state) {
      const accountId = selectActiveAccountId(state)
      const productModel = getProductModel(state, accountId)
      const product = productModel.all.find(p => p.id === productId)

      if (!product) return false

      dispatch.ui.set({ transferring: true })
      const response = await graphQLTransferDeviceProduct(productId, email)

      if (response !== 'ERROR') {
        // Remove product from local state
        dispatch.products.set({
          all: productModel.all.filter(p => p.id !== productId),
          selected: productModel.selected.filter(s => s !== productId),
          accountId,
        })
        dispatch.ui.set({
          successMessage: `"${product.name}" was successfully transferred to ${email}.`,
        })
        dispatch.ui.set({ transferring: false })
        return true
      }

      dispatch.ui.set({ transferring: false })
      return false
    },

    // Set effect that updates state for a specific account
    async set(params: Partial<ProductsState> & { accountId?: string }, state) {
      const accountId = params.accountId || selectActiveAccountId(state)
      const productState = { ...getProductModel(state, accountId) }

      Object.keys(params).forEach(key => {
        if (key !== 'accountId') {
          productState[key] = params[key]
        }
      })

      await dispatch.products.rootSet({ [accountId]: productState })
    },
  }),
  reducers: {
    reset(state: ProductsAccountState) {
      state = { ...defaultAccountState }
      return state
    },
    rootSet(state: ProductsAccountState, params: ProductsAccountState) {
      Object.keys(params).forEach(key => (state[key] = params[key]))
      return state
    },
    setUpdating(
      state: ProductsAccountState,
      { accountId, serviceId, updating }: { accountId: string; serviceId: string; updating: boolean }
    ) {
      const model = state[accountId]
      if (!model) return state
      const others = (model.updating || []).filter(id => id !== serviceId)
      return { ...state, [accountId]: { ...model, updating: updating ? [...others, serviceId] : others } }
    },
    putProduct(state: ProductsAccountState, { accountId, product }: { accountId: string; product: IDeviceProduct }) {
      const model = state[accountId]
      if (!model) return state
      const exists = model.all.some(p => p.id === product.id)
      return {
        ...state,
        [accountId]: {
          ...model,
          all: exists ? model.all.map(p => (p.id === product.id ? product : p)) : [...model.all, product],
        },
      }
    },
    insertService(
      state: ProductsAccountState,
      { accountId, productId, service }: { accountId: string; productId: string; service: IProductService }
    ) {
      const model = state[accountId]
      if (!model) return state
      return {
        ...state,
        [accountId]: {
          ...model,
          all: model.all.map(p =>
            p.id === productId ? { ...p, services: [...p.services.filter(s => s.id !== service.id), service] } : p
          ),
        },
      }
    },
    dropService(
      state: ProductsAccountState,
      { accountId, productId, serviceId }: { accountId: string; productId: string; serviceId: string }
    ) {
      const model = state[accountId]
      if (!model) return state
      return {
        ...state,
        [accountId]: {
          ...model,
          all: model.all.map(p =>
            p.id === productId ? { ...p, services: p.services.filter(s => s.id !== serviceId) } : p
          ),
        },
      }
    },
    replaceService(
      state: ProductsAccountState,
      {
        accountId,
        productId,
        serviceId,
        service,
      }: { accountId: string; productId: string; serviceId: string; service: IProductService }
    ) {
      const model = state[accountId]
      if (!model) return state
      return {
        ...state,
        [accountId]: {
          ...model,
          replaced: { ...model.replaced, [serviceId]: service.id },
          all: model.all.map(p => {
            if (p.id !== productId) return p
            const services = p.services.filter(s => s.id !== service.id)
            return {
              ...p,
              services: services.some(s => s.id === serviceId)
                ? services.map(s => (s.id === serviceId ? service : s))
                : [...services, service],
            }
          }),
        },
      }
    },
    mergeCodes(
      state: ProductsAccountState,
      {
        accountId,
        productId,
        codes,
      }: {
        accountId: string
        productId: string
        codes: Pick<IDeviceProduct, 'registrationCode' | 'registrationCommand' | 'registrationCodes'>
      }
    ) {
      const model = state[accountId]
      const product = model?.all.find(p => p.id === productId)
      // Nothing to change keeps every object as it is, so nothing that watches the product runs again.
      if (!product || (Object.keys(codes) as (keyof typeof codes)[]).every(key => product[key] === codes[key])) return state
      return {
        ...state,
        [accountId]: { ...model, all: model.all.map(p => (p.id === productId ? { ...p, ...codes } : p)) },
      }
    },
  },
})
