import { cacheRows } from '../models/itemCache'
import { createSelector } from 'reselect'
import { State } from '../store'
import { getLocalStorage } from '../services/browser'
import { NOTICE_VERSION_ID } from '../models/backend'

const EMPTY_CONNECTION_DEFAULTS = {}

export const optionalParam = (_: State, first?: any) => first
export const optionalSecondParam = (_: State, _first?: string, second?: any) => second
export const optionalThirdParam = (_: State, _first?: string, _second?: any, third?: any) => third

export const getUser = (state: State) => state.user
export const getUserAdmin = (state: State) => state.auth.user?.admin || false
export const getUserId = (state: State) => state.auth.user?.id || ''
export const getMemberships = (state: State) => state.accounts.membership
export const optionalAccountId = (_: State, accountId?: string) => accountId
export const optionalCustomerId = (_: State, _accountId?: string, customerId?: string) => customerId
export const getActiveId = (state: State) => state.accounts.activeId
export const getPlans = (state: State) => state.plans.plans
export const getPlansTests = (state: State) => state.plans.tests
export const getLimitsOverride = (state: State) => state.ui.limitsOverride
export const getOrganizations = (state: State) => state.organization.accounts
export const getTestLimits = (state: State) => (state.plans.tests.limit ? state.plans.tests.limits : undefined)

export const getDevicesState = (state: State) => state.devices
export const getColumns = (state: State) => state.ui.columns
export const optionalId = (_: State, _accountId?: string, id?: string) => id
export const optionalDeviceId = (_: State, _accountId?: string, deviceId?: string) => deviceId

export const getSessions = (state: State) => state.sessions.all
export const getConnections = (state: State) => state.connections.all
export const optionalService = (_: State, service?: IService) => service

export const getConnectionDefaults = (state: State) =>
  state.user.attributes?.connectionDefaults || EMPTY_CONNECTION_DEFAULTS
// What a launch asked for and was given, per service (helpers/connectionHelper saveLaunchTokens).
export const getLaunchTokens = (state: State): ILookup<ILookup<string>> =>
  state.user.attributes?.launch || EMPTY_CONNECTION_DEFAULTS
export const getApplicationTypes = (state: State) => state.applicationTypes
export const getAllApplicationTypes = (state: State) => state.applicationTypes.all
export const getEnvironment = (state: State) => state.backend.environment
export const getApplicationService = (_: State, service?: IService) => service
export const getApplicationConnection = (_: State, _service?: IService, connection?: IConnection) => connection

// Each account's networks list, as the cache holds each network (models/itemCache).
export const getAllNetworks = createSelector(
  [(state: State) => state.networks],
  networks =>
    Object.fromEntries(
      Object.entries(networks.ids || {}).map(([accountId, ids]) => [
        accountId,
        cacheRows(networks.items?.[accountId], ids),
      ])
    ) as ILookup<INetwork[]>
)
export const getTags = (state: State) => state.tags.all
export const getDefaultSelected = (state: State) => state.ui.defaultSelection
export const getThemeDark = (state: State) => state.ui.themeDark
export const getDeviceTimeSeries = (state: State) => state.ui.deviceTimeSeries
export const getServiceTimeSeries = (state: State) => state.ui.serviceTimeSeries
export const getUpdateStatus = (state: State) => state.backend.updateStatus
export const getPreferences = (state: State) => state.backend.preferences
export const getAnnouncements = (state: State) => state.announcements.all
export const getNotifiedVersion = (state: State) => getLocalStorage(state, NOTICE_VERSION_ID)
// Each account's rows, made again only where its own list or cache changed: an update of another account's leaves
// them the same arrays, so nothing that watches them runs again.
function rowsByAccount<T>() {
  const made = new WeakMap<string[], { items: unknown; rows: T[] }>()
  return (slice: { ids?: ILookup<string[]>; items?: ILookup<any> }) =>
    Object.fromEntries(
      Object.entries(slice.ids || {}).map(([accountId, ids]) => {
        const items = slice.items?.[accountId]
        const last = made.get(ids)
        if (last && last.items === items) return [accountId, last.rows]
        const rows = cacheRows<T>(items, ids)
        made.set(ids, { items, rows })
        return [accountId, rows]
      })
    ) as ILookup<T[]>
}
// Each account's files list, as the cache holds each file (models/itemCache).
export const getFiles = createSelector([(state: State) => state.files], rowsByAccount<IFile>())
// Each account's runs list, as the cache holds each run (models/itemCache).
export const getJobs = createSelector([(state: State) => state.jobs], rowsByAccount<IJob>())
/** Each account's cache of runs: a run shown on its own page by its id, listed or not. */
export const getJobItems = (state: State) => state.jobs.items
/** Each file's own runs list (models/jobs fileIds). */
export const getFileJobIds = (state: State) => state.jobs.fileIds
