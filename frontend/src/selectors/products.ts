import { createSelector } from 'reselect'
import { State } from '../store'
import { selectActiveAccountId } from './accounts'
import { defaultState, IDeviceProduct, ProductsState } from '../models/products'
import { listState } from '../models/lists'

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
    return { ...getProductModelFn(products, activeAccountId), fetching: list.loading, initialized: list.loaded }
  }
)

export const getProducts = createSelector(
  [getProductsState, selectActiveAccountId],
  (products, activeAccountId): IDeviceProduct[] => getProductModelFn(products, activeAccountId).all || []
)

export const getHasProducts = createSelector([getProducts], products => products.length > 0)

export const getProductsFetching = createSelector([getProductModel], productModel => productModel.fetching)

export const getProductsInitialized = createSelector([getProductModel], productModel => productModel.initialized)

export const getProductsSelected = createSelector([getProductModel], productModel => productModel.selected)
