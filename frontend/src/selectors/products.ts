import { createSelector } from 'reselect'
import { State } from '../store'
import { selectActiveAccountId } from './accounts'
import { defaultState, IDeviceProduct, ProductsState } from '../models/products'
import { listState } from '../models/lists'
import { cached, cacheRows } from '../models/itemCache'

const getProductsState = (state: State) => state.products

export function getProductModelFn(
  products: State['products'],
  activeAccountId: string,
  accountId?: string
): ProductsState {
  return products[accountId || activeAccountId] || products.default || defaultState
}

const getLists = (state: State) => state.lists

/** The account's products as views see them: and their state as a list (models/lists) — the one source of whether they
 *  are being read and were read. */
export const getProductModel = createSelector(
  [getProductsState, getLists, selectActiveAccountId],
  (products, lists, activeAccountId) => {
    const list = listState({ lists }, 'products', activeAccountId)
    const model = getProductModelFn(products, activeAccountId)
    return { ...model, all: cacheRows(model.items, model.ids), fetching: list.loading, initialized: list.loaded }
  }
)

export const getProducts = createSelector(
  [getProductsState, selectActiveAccountId],
  (products, activeAccountId): IDeviceProduct[] => {
    const model = getProductModelFn(products, activeAccountId)
    return cacheRows(model.items, model.ids)
  }
)

/** A product of the active account by its id, as its cache holds it: listed or not (a page shows the product it names). */
export const selectProductById = (state: State, productId?: string) =>
  productId ? cached(getProductModelFn(state.products, selectActiveAccountId(state)).items, productId) : undefined

export const getHasProducts = createSelector([getProducts], products => products.length > 0)

export const getProductsFetching = createSelector([getProductModel], productModel => productModel.fetching)

export const getProductsInitialized = createSelector([getProductModel], productModel => productModel.initialized)

export const getProductsSelected = createSelector([getProductModel], productModel => productModel.selected)
