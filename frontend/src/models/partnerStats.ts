import { createModel } from '@rematch/core'
import { RootModel } from '.'
import { accountReached, forgetsAccounts } from './accountScope'
import { listState, needsRead, readList } from './lists'
import { graphQLPartnerEntities } from '../services/graphQLRequest'
import { selectActiveAccountId } from '../selectors/accounts'
import { State } from '../store'

export interface IPartnerEntityUser {
  id: string
  email: string
  deviceCount: number
  online: number
  active: number
  activated: number
  updated?: Date
}

export interface IPartnerEntity {
  id: string
  name: string
  parent?: {
    id: string
    name: string
    deviceCount: number
    online: number
    active: number
    activated: number
  } | null
  deviceCount: number
  online: number
  active: number
  activated: number
  updated?: Date
  admins?: IPartnerEntityUser[]
  registrants?: IPartnerEntityUser[]
  children?: IPartnerEntity[]
}

export type PartnerStatsState = {
  all: IPartnerEntity[]
  flattened: IPartnerEntity[] // All partners including children
}

export const defaultState: PartnerStatsState = {
  all: [],
  flattened: [],
}

type PartnerStatsAccountState = {
  [accountId: string]: PartnerStatsState
}

const defaultAccountState: PartnerStatsAccountState = {
  default: { ...defaultState },
}

/** An account's partner stats as views see them: and their state as a list (models/lists) — the one source of whether
 *  they are being read and were read. The same object while none of those changed, so views do not draw again. */
const seen = new WeakMap<PartnerStatsState, { fetching: boolean; initialized: boolean; view: any }>()
export function getPartnerStats(
  state: State,
  accountId?: string
): PartnerStatsState & { fetching: boolean; initialized: boolean } {
  const id = accountId || selectActiveAccountId(state)
  const list = listState(state, 'partnerStats', id)
  const slice = state.partnerStats[id] || state.partnerStats.default || defaultState
  // Kept by the slice itself: one forgotten goes with it.
  const last = seen.get(slice)
  if (last && last.fetching === list.loading && last.initialized === list.loaded) return last.view
  const view = { ...slice, fetching: list.loading, initialized: list.loaded }
  seen.set(slice, { fetching: list.loading, initialized: list.loaded, view })
  return view
}

export function getHasPartner(state: State, accountId?: string): boolean {
  const ps = getPartnerStats(state, accountId)
  return ps.initialized && ps.all.length > 0
}

// Helper to flatten partner entities (including children)
function flattenPartners(entities: IPartnerEntity[]): IPartnerEntity[] {
  const allPartners: IPartnerEntity[] = []
  const addedIds = new Set<string>()

  entities.forEach((entity: IPartnerEntity) => {
    if (!addedIds.has(entity.id)) {
      allPartners.push(entity)
      addedIds.add(entity.id)
    }

    // Add children if they exist and haven't been added
    if (entity.children) {
      entity.children.forEach((child: IPartnerEntity) => {
        if (!addedIds.has(child.id)) {
          // Add parent reference to child
          const childWithParent = {
            ...child,
            parent: {
              id: entity.id,
              name: entity.name,
              deviceCount: entity.deviceCount,
              online: entity.online,
              active: entity.active,
              activated: entity.activated,
            }
          }
          allPartners.push(childWithParent)
          addedIds.add(child.id)
        }

        // Add grandchildren
        if (child.children) {
          child.children.forEach((grandchild: IPartnerEntity) => {
            if (!addedIds.has(grandchild.id)) {
              // Add parent reference to grandchild
              const grandchildWithParent = {
                ...grandchild,
                parent: {
                  id: child.id,
                  name: child.name,
                  deviceCount: child.deviceCount,
                  online: child.online,
                  active: child.active,
                  activated: child.activated,
                }
              }
              allPartners.push(grandchildWithParent)
              addedIds.add(grandchild.id)
            }
          })
        }
      })
    }
  })

  return allPartners
}

export default createModel<RootModel>()({
  state: { ...defaultAccountState },
  effects: dispatch => ({
    async fetch(accountId: string) {
      await readList(dispatch, { list: 'partnerStats', key: accountId }, async current => {
        const response = await graphQLPartnerEntities(accountId)
        if (response === 'ERROR' || !current()) return undefined
        const entities = response?.data?.data?.login?.account?.partnerEntities || []
        const flattened = flattenPartners(entities)
        dispatch.partnerStats.set({ all: entities, flattened, accountId })
        return true
      }, { replaces: true })
    },

    async fetchIfEmpty(accountId: string, state) {
      if (needsRead(state, 'partnerStats', accountId)) await dispatch.partnerStats.fetch(accountId)
    },

    // An account's partner stats: to that account, while it is reached (accountScope).
    async set(params: Partial<PartnerStatsState> & { accountId: string }, state) {
      const { accountId, ...values } = params
      if (!accountReached(state, accountId)) return
      await dispatch.partnerStats.rootSet({
        [accountId]: { ...(state.partnerStats[accountId] || defaultState), ...values },
      })
    },
  }),
  reducers: {
    ...forgetsAccounts('partnerStats'),
    reset(state: PartnerStatsAccountState) {
      state = { ...defaultAccountState }
      return state
    },
    rootSet(state: PartnerStatsAccountState, params: PartnerStatsAccountState) {
      Object.keys(params).forEach(key => (state[key] = params[key]))
      return state
    },
  },
})
