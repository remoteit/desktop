import structuredClone from '@ungap/structured-clone'
import { browserArg, BrowsersShown } from '../services/browserClients'
import i18n from '../i18n'
import { graphQLRegistration, graphQLRestoreDevice } from '../services/graphQLRequest'
import {
  graphQLDeleteDevice,
  graphQLDeleteDevices,
  graphQLUnShareDevice,
  graphQLRename,
  graphQLSetAttributes,
  graphQLClaimDevice,
  graphQLAddService,
  graphQLUpdateService,
  graphQLRemoveService,
  graphQLSetDeviceNotification,
  graphQLTransferDevice,
  graphQLTransferDevices,
  graphQLRemoveLink,
  graphQLSetLink,
} from '../services/graphQLMutation'
import {
  graphQLFetchDeviceCount,
  graphQLFetchDeviceList,
  graphQLFetchFullDevice,
  graphQLPreloadDevices,
  graphQLDeviceAdaptor,
} from '../services/graphQLDevice'
import {
  addVirtualDevice,
  convertJumpService,
  deleteSampleDevice,
  moveVirtualDevice,
  updateVirtualDevice,
} from '../services/graphQLVirtualDevices'
import { isSampleId } from '../services/virtualDevicesSample'
import { requestServiceSessionInfo } from '../services/deviceSessionInfo'
import { graphQLDecommissionDevices, graphQLDisableDevices, graphQLRestoreDevices } from '../services/deviceDisable'
import {
  graphQLKeepDuplicate,
  graphQLKeepDuplicates,
  graphQLMakeOriginal,
  requestDuplicateCopies,
} from '../services/deviceIdentity'
import { selectTimeSeries } from '../selectors/ui'
import { listTimeSeriesKey, timeSeriesLoading, timeSeriesWithStyle } from '../helpers/dateHelper'
import {
  getAllDevices,
  getDeviceModel,
  getDevices,
  selectDevice,
  selectById,
  selectActiveColumns,
  selectDeviceModelAttributes,
  deviceMatchesFilters,
} from '../selectors/devices'
import { selectActiveAccountId } from '../selectors/accounts'
import { selectLimit } from '../selectors/organizations'
import { Duration } from 'luxon'
import { AxiosResponse } from 'axios'
import { createModel } from '@rematch/core'
import { RootModel } from '.'
import { State, store } from '../store'
import { CONNECTIONS_ACCOUNT } from './accountScope'
import { inOrder } from '../helpers/inOrder'
import { accountReached, forgetsAccounts, readFor, readSince, startOf } from './accountScope'
import { detailKey, listState, readList, loadsNow } from './lists'
import {
  Cache,
  cacheComplete,
  cacheListed,
  cachePatch,
  cacheDrop,
  cacheOf,
  cacheRows,
  cacheItems,
  cacheWrite,
  cached,
  listAsRead,
  writtenNow,
} from './itemCache'
import { deviceNewer, deviceRows } from './deviceCache'
export { deviceNewer, deviceRows } from './deviceCache'

export type IDeviceState = {
  /** The list: its devices' ids, in its order — each device as the account's cache holds it (`items`). */
  ids: string[]
  /** The account's devices as read, by id, each with the stamp of the read that wrote it (models/itemCache): those of
   *  its list, and those read on their own (a device's page, a network's) beside it. */
  items: Cache<IDevice>
  accountId: string
  total: number
  results: number
  searched: boolean
  query: string
  appliedName: string
  filter: 'all' | 'active' | 'inactive'
  sort: string
  tag?: ITagFilter
  owner: 'all' | 'me' | 'others'
  platform?: number[]
  applicationTypes?: number[]
  // Browsers' remote.it clients in the list (services/browserClients): left out unless shown.
  browsers?: BrowsersShown
  size: number
  eventsUrl: string
  sortServiceOption: ISortServiceType
  customAttributes: string[]
}

/** A device list as views see it: its settings, and its state as a list (models/lists) — whether it is being read (a next
 *  page apart), was read, and the offset of the last page that answered. */
export type IDeviceModel = IDeviceState & {
  fetching: boolean
  fetchingMore: boolean
  initialized: boolean
  from: number
  /** Read, but let go of since (expired, let in): what it holds is not current until read again. */
  stale: boolean
}

// The rows read at once where a list is read again whole: graphql's cap on one page. A list loaded no further is read
// in one query — one consistent answer; only one loaded beyond it is read page by page.
export const REREAD_PAGE = 10000

export const defaultState: IDeviceState = {
  ids: [],
  items: {},
  accountId: '',
  total: 0,
  results: 0,
  searched: false,
  query: '',
  appliedName: '',
  filter: 'all',
  sort: 'state,name',
  tag: undefined,
  owner: 'all',
  platform: undefined,
  applicationTypes: undefined,
  browsers: 'hide',
  size: 50,
  eventsUrl: '',
  sortServiceOption: 'ATOZ',
  customAttributes: [],
}

type IDeviceAccountState = {
  [accountId: string]: IDeviceState
}

const settingsWrites = inOrder(() => store.getState().auth.user?.id)

const defaultAccountState: IDeviceAccountState = {
  default: { ...defaultState },
}

export default createModel<RootModel>()({
  state: { ...defaultAccountState },
  effects: dispatch => ({
    /** The list read, through the one loader (models/lists): its first page, a filter or a sort being new (default);
     *  the next page (`more`), after the last that answered; or every page it had loaded (`whole`: read again in place,
     *  page by page, each well under graphql's cap). Its offset moves only as a page answers. */
    async fetchList(
      { accountId, more: paging, whole: every }: { accountId: string; more?: boolean; whole?: boolean },
      state
    ) {
      const deviceModel = selectDeviceModelAttributes(state, accountId)
      // A list to be read again (let go of, or its settings changed and that read failed) is never paged further: every
      // page it had is read again instead, as its settings are now — nothing shown goes, nothing is skipped.
      const stale = listState(state, 'devices', accountId).stale
      const more = !!paging && !stale
      const whole = every || (!!paging && stale)
      const columns = selectActiveColumns(state, accountId)
      const { set, graphQLListProcessor } = dispatch.devices
      const { truncateMergeDevices, appendUniqueDevices } = dispatch.accounts
      const { query, owner, filter, searched, size } = deviceModel
      const { deviceTimeSeries, serviceTimeSeries } = selectTimeSeries(state)

      const options = (from: number, rows: number): gqlOptions => ({
        accountId,
        name: query,
        columns,
        deviceTimeSeries,
        serviceTimeSeries,
        size: rows,
        from,
        tag: deviceModel.tag,
        sort: deviceModel.sort,
        platform: deviceModel.platform,
        applicationTypes: deviceModel.applicationTypes,
        browser: browserArg(deviceModel.browsers),
        state: filter === 'all' ? undefined : filter,
        owner: owner === 'all' ? undefined : owner === 'me',
      })
      // The pages this read asks for: [offset, rows] each.
      const next = (Math.floor(deviceModel.from / size) + 1) * size
      const until = whole ? deviceModel.from + size : size
      const pages: [number, number][] = []
      if (more) pages.push([next, size])
      else for (let from = 0; from < until; from += REREAD_PAGE) pages.push([from, Math.min(REREAD_PAGE, until - from)])

      // The offset reached: that of the next page, or the stored one where every page it had was read again.
      const reached = more ? next : whole ? deviceModel.from : 0
      let readIds: string[] = []
      const read = await readList(
        dispatch,
        { list: 'devices', key: accountId },
        async current => {
          // Every page read before any is written: a read failing part way leaves the list as it was, rows and offset.
          let total = 0
          let since: number | undefined
          const raw: any[] = []
          // Each device's own page's stamp: a page sent after a read of it is newer than that read.
          const sentAt = new Map<string, number>()
          for (const [from, rows] of pages) {
            const gqlResponse = await graphQLFetchDeviceList(options(from, rows))
            if (!gqlResponse || gqlResponse === 'ERROR' || !current()) return undefined
            since ??= startOf(gqlResponse)
            const [gqlDevices, count] = graphQLMetadata(gqlResponse)
            total = count
            raw.push(...(gqlDevices || []))
            for (const device of gqlDevices || []) if (device?.id) sentAt.set(device.id, startOf(gqlResponse))
            if ((gqlDevices || []).length < rows) break
          }
          // Adapted once every page answered and the read is still current: the adaptor writes saved connections. A
          // device that moved across a page's edge between queries (beyond the cap only) is kept once.
          const once = [...new Map(raw.map(device => [device?.id, device])).values()]
          const read = await graphQLListProcessor({ ...options(0, once.length), current, gqlDevices: once })
          if (!read || !current()) return undefined
          // Stamped with when its first page was sent: each device as of then, newer reads of one standing.
          const at = since ?? writtenNow()
          readIds = read.devices.map(device => device.id)
          // Each device as of when its own page was sent (pages beyond the cap are sent after the first answers).
          const stamps = new Set(sentAt.values()).size > 1 ? Object.fromEntries(sentAt) : undefined
          if (more) await appendUniqueDevices({ devices: read.devices, accountId, at })
          else await truncateMergeDevices({ devices: read.devices, accountId, at, stamps })
          return current() ? total : undefined
        },
        { more, from: reached, replaces: !more }
      )
      // A failed read must not mark the account read: DevicesPage reads a read empty list as "no devices" and
      // redirects to /add. The list as it was stays, paged as far as the last page that answered.
      if (read === undefined) return false

      // Registrations a first page kept beside what it read, only where they match the filters and search it was read
      // by — before either count.
      if (!more) await dispatch.devices.keepMatching({ accountId, read: readIds, appliedName: query })
      if (searched) set({ results: read, accountId })
      // The total as read, and those registered since it was sent that the list keeps (models/itemCache listAsRead).
      else if (more) set({ total: read, accountId })
      else await dispatch.devices.totalAsListed({ accountId, total: read, read: readIds })
      dispatch.search.updateSearch()
      // Record the name the current list was actually filtered by (the live `query` can
      // be ahead of the results until re-submitted) so new devices match the same view.
      set({ appliedName: query, accountId })
      return true
    },

    async fetchIfEmpty(accountId: string, state) {
      // Never read, or let go of since (models/lists): every page it had, read again.
      if (loadsNow(state, 'devices', accountId)) {
        await dispatch.devices.fetchList({ accountId, whole: true })
        await dispatch.applicationTypes.fetch(accountId)
      }
    },

    async fetchDevices(
      {
        ids,
        hidden,
        accountId,
        current: still,
      }: { ids: string[]; hidden?: boolean; accountId: string; current?: () => boolean },
      state
    ) {
      const timeSeries = selectTimeSeries(state)
      // Its account's, and that of the read asking for them (a network's), still current.
      const ofAccount = readFor(accountId)
      const current = () => ofAccount() && (!still || still())
      const gqlResponse = await graphQLPreloadDevices({
        ids,
        accountId,
        columns: selectActiveColumns(state, accountId),
        ...timeSeries,
      })

      if (gqlResponse === 'ERROR' || !current()) return []

      const result = gqlResponse?.data?.data?.login?.account?.device
      const devices = graphQLDeviceAdaptor({ gqlDevices: result, accountId, hidden, ...timeSeries })
      if (devices.length && current()) {
        await dispatch.accounts.mergeDevices({ devices, accountId, at: startOf(gqlResponse) })
      }
    },

    async fetchSingleFull({
      id,
      hidden,
      redirect,
      thisDevice,
      newDevice,
      isService,
      accountId,
      silent,
      fresh,
    }: {
      id: string // service or device id
      hidden?: boolean
      redirect?: string
      thisDevice?: boolean
      newDevice?: boolean
      isService?: boolean
      accountId: string
      silent?: boolean
      /** An explicit Refresh: the read of it out now (stalled, perhaps) let go of, and this one counted instead. */
      fresh?: boolean
    }) {
      if (!id) return
      // The device as this sign-in reaches it, through whichever account: a detail read (models/lists), which any
      // forgetting voids — the view showing it reads it again. A silent one is counted nowhere. Overlapping reads of it
      // need no ordering here: each writes through the account's cache, newest read winning (models/itemCache).
      const read = (current: () => boolean) =>
        dispatch.devices.readFull({ id, hidden, redirect, thisDevice, newDevice, isService, accountId, current })
      if (silent) await read(readSince())
      else await readList(dispatch, { list: 'detail', key: detailKey(accountId, id) }, read, { replaces: fresh })
    },

    async readFull(
      {
        id,
        hidden,
        redirect,
        thisDevice,
        newDevice,
        isService,
        accountId,
        current,
      }: {
        id: string
        hidden?: boolean
        redirect?: string
        thisDevice?: boolean
        newDevice?: boolean
        isService?: boolean
        accountId: string
        current: () => boolean
      },
      state: State
    ): Promise<true | undefined> {
      const { serviceTimeSeries, deviceTimeSeries } = selectTimeSeries(state)
      const read = () => graphQLFetchFullDevice(id, accountId, serviceTimeSeries, deviceTimeSeries)
      const adapt = (answer: Awaited<ReturnType<typeof read>>): IDevice | undefined =>
        answer === 'ERROR'
          ? undefined
          : graphQLDeviceAdaptor({
              gqlDevices: answer?.data?.data?.login?.device,
              accountId,
              hidden,
              loaded: true,
              deviceTimeSeries,
              serviceTimeSeries,
            })[0]
      let gqlResponse = await read()
      if (!current()) return undefined
      // An answer older than what the cache holds of it (overlapping reads) is no news: not even adapted — adapting
      // writes saved connections.
      if (gqlResponse !== 'ERROR' && !deviceNewer(store.getState(), accountId, id, startOf(gqlResponse))) {
        // A device being registered is still listed and counted, as the newer read holds it (accounts.setDevice).
        const held = newDevice ? cached(store.getState().devices[accountId]?.items, id) : undefined
        if (
          held &&
          !held.unverified &&
          deviceMatchesFilters(held, selectDeviceModelAttributes(state, accountId), accountId)
        )
          await dispatch.accounts.setDevice({ id, device: held, accountId, prepend: true, at: startOf(gqlResponse) })
        return true
      }
      let result = adapt(gqlResponse)
      // Not found: asked again once access is read again (no account locked) before it is taken as gone — what only a
      // locked account reaches is left out of every answer (services/accessNeeds), one newly locked before any lock
      // says so; one found then is found.
      let gone = false
      if (!result && gqlResponse !== 'ERROR') {
        const confirmed = await dispatch.accounts.fetchAccess()
        // Voided meanwhile (an account let in, a read replacing it): it says nothing — no notice, no redirect.
        if (!current()) return undefined
        if (confirmed && !Object.keys(store.getState().accounts?.locks || {}).length) {
          const again = await read()
          if (!current()) return undefined
          // A newer read of it answered meanwhile: it stands — this one says nothing (no notice, no redirect, no removal).
          if (again !== 'ERROR' && !deviceNewer(store.getState(), accountId, id, startOf(again))) return true
          if (again !== 'ERROR') {
            gqlResponse = again
            result = adapt(again)
            // Gone only while no account is locked as it answers — one locked meanwhile leaves its devices out. The
            // cache removes it only where this read is newer than what it holds (models/itemCache).
            gone = !result && !Object.keys(store.getState().accounts?.locks || {}).length
          }
        }
      }

      if (result) {
        result.thisDevice = result.thisDevice || thisDevice

        // Only surface a newly-arrived device (NEW badge, count, prepend) when it matches
        // the active list filter — otherwise it shouldn't appear in the filtered view.
        let matchesFilter = true
        if (newDevice) {
          const model = selectDeviceModelAttributes(state, accountId)
          matchesFilter = deviceMatchesFilters(result, model, accountId)
          // Counted as it is added to the list (accounts.setDevice): once, whichever read of its registering lands first.
          if (matchesFilter) result.newDevice = true
        }

        console.log('FETCHED FULL DEVICE', { id, device: result, accountId, matchesFilter })
        await dispatch.accounts.setDevice({
          id: result.id,
          device: result,
          accountId,
          prepend: newDevice && matchesFilter,
          suppressAdd: newDevice && !matchesFilter,
          at: startOf(gqlResponse),
          read: true,
        })
      } else {
        if (gqlResponse !== 'ERROR' && !isService && state.ui.silent !== id)
          dispatch.ui.set({
            noticeMessage: isService
              ? i18n.t('notices:access.noService', {
                  id,
                  defaultValue: "You don't have access to that service. ({{id}})",
                })
              : i18n.t('notices:access.noDevice', {
                  id,
                  defaultValue: "You don't have access to that device. ({{id}})",
                }),
          })
        if (redirect) dispatch.ui.set({ redirect })
        // Gone as confirmed (above): out of this account's list alone — another account here that has it keeps it,
        // and its connections.
        if (gone) {
          const at = startOf(gqlResponse)
          if (isService) dispatch.connections.forgetIfGone({ id, at })
          else dispatch.devices.cleanupFor({ ids: [id], accountIds: [accountId], at })
        }
      }

      // A failed read keeps nothing fresh: what was read of it before is shown, and it is read again when let go of — as
      // is one not found and not confirmed gone (access, or the second read, not had).
      return gqlResponse === 'ERROR' || (!result && !gone) ? undefined : true
    },

    async fetchCount({ accountId, ...params }: Partial<IOrganizationRole> & { accountId: string }) {
      const options: gqlOptions = {
        size: 0,
        from: 0,
        owner: true,
        columns: [],
        accountId,
        tag: params.tag?.values.length ? params.tag : undefined,
      }

      if (params.access === 'NONE' || (params.access === 'TAG' && !options.tag)) return 0

      const result = await graphQLFetchDeviceCount(options)
      if (result === 'ERROR') return
      const count = result?.data?.data?.login?.account?.devices?.total || 0
      return count
    },

    async sortByState(accountId: string, state) {
      const deviceModel = getDeviceModel(state, accountId)
      const all = cacheRows(deviceModel.items, deviceModel.ids)

      const sortKeys = deviceModel.sort.split(',').map(k => {
        const direction = k.startsWith('-') ? -1 : 1
        const key = k.startsWith('-') ? k.slice(1) : k
        return { key, direction }
      })
      /* 
        Because some of the internal key names don't match the gql ones
        and we are accounting for stage changes, we can just sort if it's by state.
      */
      if (sortKeys[0].key !== 'state') return

      const result = all.sort((a, b) => {
        for (let { key, direction } of sortKeys) {
          let [keyA, keyB]: any = [a, b]
          key.split('.').forEach(subKey => {
            keyA = keyA?.[subKey]
            keyB = keyB?.[subKey]
          })

          const valueA = typeof keyA === 'string' ? keyA.toLowerCase() : keyA
          const valueB = typeof keyB === 'string' ? keyB.toLowerCase() : keyB

          if (valueA < valueB) return -1 * direction
          if (valueA > valueB) return 1 * direction
        }
        return 0
      })

      console.log('SORT DEVICES', { accountId, sortKeys })
      dispatch.devices.order({ accountId, ids: result.map(device => device.id) })
    },

    async expire(_: void, state) {
      const activeAccountId = selectActiveAccountId(state)
      const expired = Object.keys(state.devices).filter(
        accountId => !['default', 'connections', activeAccountId].includes(accountId)
      )
      console.log('EXPIRE DEVICES CACHE', expired)
      // Read again where each is next looked at (models/lists), kept as they are meanwhile.
      dispatch.lists.expire({ list: 'devices', keys: expired })
    },

    // Re-scopes against the plan's log limit here, so a caller doesn't reach
    // into billing state just to flip a chart between bars and a heat map.
    async setTimeSeriesStyle(
      { variant, style, accountId }: { variant: 'device' | 'service'; style: ITimeSeriesStyle; accountId: string },
      state
    ) {
      const options = selectTimeSeries(state)[`${variant}TimeSeries`]
      const logLimit = selectLimit(state, accountId, 'log-limit')
      await dispatch.devices.setTimeSeries({
        variant,
        accountId,
        options: timeSeriesWithStyle(options, style, Duration.fromISO(logLimit?.value)),
      })
    },

    async setTimeSeries(
      {
        variant,
        options,
        accountId,
      }: { variant: 'device' | 'service'; options: ITimeSeriesOptions; accountId: string },
      state
    ) {
      const previous = selectTimeSeries(state)[`${variant}TimeSeries`]
      const devices = getDevices(state, accountId)
      await dispatch.ui.setPersistent({ [`${variant}TimeSeries`]: options })

      // A style change over the same span resolves to the query the list already
      // ran; refetching would drop every device back to unloaded for nothing.
      if (listTimeSeriesKey(previous) !== listTimeSeriesKey(options))
        return await dispatch.devices.fetchList({ accountId })

      // Only the details view can then be short: hourly buckets fold down into
      // daily bars, but not the reverse. Each variant judges its own series —
      // a device's hourly heat map says nothing about its services'.
      const series =
        variant === 'service'
          ? devices.flatMap(device => device.services.map(service => service.timeSeries))
          : devices.map(device => device.timeSeries)
      if (series.some(timeSeries => timeSeriesLoading(timeSeries, options)))
        await dispatch.devices.clearLoaded(accountId)
    },

    async clearLoaded(accountId: string, state) {
      const loaded = cacheItems(getDeviceModel(state, accountId).items).filter(device => device.loaded)
      // As of now: to be read again in detail.
      await dispatch.devices.write({
        accountId,
        devices: loaded.map(device => ({ ...device, loaded: false })),
        at: writtenNow(),
      })
    },

    /** A page of a list, adapted only while the read is current — `current`, the loader's (models/lists): a read
     *  superseded or voided is never adapted, as the adaptor writes saved connections and attributes. */
    async graphQLListProcessor({
      current: still,
      gqlDevices: read,
      ...options
    }: gqlOptions & { current?: () => boolean; gqlDevices?: any[] }) {
      const ofAccount = readFor(options.accountId)
      const current = () => ofAccount() && (!still || still())
      let gqlDevices = read
      let total = read?.length ?? 0
      if (!gqlDevices) {
        const gqlResponse = await graphQLFetchDeviceList(options)
        if (!gqlResponse || gqlResponse === 'ERROR' || !current()) return
        ;[gqlDevices, total] = graphQLMetadata(gqlResponse)
      }
      if (!current()) return
      const devices = graphQLDeviceAdaptor({
        gqlDevices: gqlDevices || [],
        accountId: options.accountId,
        serviceLoaded: !!options.applicationTypes?.length,
        deviceTimeSeries: options.deviceTimeSeries,
        serviceTimeSeries: options.serviceTimeSeries,
      })
      return { devices, total }
    },

    async rename({ id, name }: { id: string; name: string }) {
      return await graphQLRename(id, name)
    },

    async addService({ deviceId, service }: { deviceId: string; service: IService }, state) {
      let device = await selectDevice(state, undefined, deviceId)
      device = structuredClone(device)
      if (!device) return
      device.services.push({ ...service, deviceID: deviceId })
      dispatch.accounts.setDevice({ id: deviceId, device, accountId: device.accountId })
    },

    async updateService({ id, set }: { id: string; set: Partial<IService> }, state) {
      let [_, device] = selectById(state, undefined, id)
      device = structuredClone(device)
      if (!device) return
      const index = device.services.findIndex((s: IService) => s.id === id)
      if (index === -1) return
      for (const key in set) device.services[index][key] = set[key]
      dispatch.accounts.setDevice({ id: device.id, device, accountId: device.accountId })
    },

    async removeService(id: string, state) {
      let [_, device] = selectById(state, undefined, id)
      device = structuredClone(device)
      if (!device) return
      device.services = device.services.filter((s: IService) => s.id !== id)
      dispatch.accounts.setDevice({ id: device.id, device, accountId: device.accountId })
    },

    async setAttributes(device: IDevice) {
      graphQLSetAttributes(device.attributes, device.id)
      dispatch.accounts.setDevice({ id: device.id, device, accountId: device.accountId })
    },

    async setNotificationDevice({ device, settings }: { device: IDevice; settings: IDevice['notificationSettings'] }) {
      settingsWrites(() => graphQLSetDeviceNotification(device.id, settings)).catch(error =>
        console.warn('DEVICE NOTIFICATION SAVE FAILED', error)
      )
      dispatch.accounts.setDevice({
        id: device.id,
        accountId: device.accountId,
        device: { ...device, notificationSettings: { ...device.notificationSettings, ...settings } },
      })
    },

    async setServiceAttributes(service: IService, state) {
      let [_, device] = selectById(state, undefined, service.deviceID)
      device = structuredClone(device)
      if (!device) return
      const index = device.services.findIndex((s: IService) => s.id === service.id)
      if (index === -1) return
      device.services[index].attributes = service.attributes
      graphQLSetAttributes(service.attributes, service.id)
      dispatch.accounts.setDevice({ id: device.id, device, accountId: device.accountId })
    },

    // `ports`, a multi-port service's list, only from the service form where the account has them
    // (services/multiPortServices): a caller changing the port alone leaves the rest of the list as it is.
    async cloudAddService({ form, deviceId, ports }: { form: IService; deviceId: string; ports?: string[] }, state) {
      if (!form.host || !form.port) return
      const accountId = selectDevice(state, undefined, deviceId)?.accountId
      const result = await graphQLAddService({
        deviceId,
        name: form.name,
        application: form.typeID,
        host: form.host,
        port: form.port,
        ...(ports && { ports }),
        enabled: !!form.enabled,
      })
      if (result !== 'ERROR') {
        const id = result?.data?.data?.addService?.id
        console.log('CLOUD ADD SERVICE', { id, form })
        if (id) {
          await graphQLSetAttributes(form.attributes, id)
          dispatch.devices.addService({ deviceId, service: { ...form, ports, id } })
          dispatch.ui.set({ redirect: `/devices/${deviceId}/${id}/connect` })
          // The form is not the service: read the device for its state — online already when its daemon took it up
          // before the service was here to be marked — and its name in device subnets.
          if (accountId) dispatch.devices.fetchSingleFull({ id: deviceId, hidden: true, silent: true, accountId })
          requestServiceSessionInfo(deviceId, id)
        }
        // ScreenView is an app now (remoteit.screenview, turned on in the device's Apps): adding a service never installs
        // anything on the device.
      }
    },

    async cloudUpdatePresenceAddress({ id, set }: { id: string; set: ILookup<any> }, state) {
      let device = structuredClone(selectDevice(state, undefined, id))
      if (!device) return
      for (const key in set) device[key] = set[key]
      dispatch.accounts.setDevice({ id: device.id, device, accountId: device.accountId })
      await graphQLUpdateService({ id, presenceAddress: set.presenceAddress })
    },

    async cloudUpdateService({ form, deviceId, ports }: { form: IService; deviceId: string; ports?: string[] }) {
      if (!form.host || !form.port) return
      dispatch.ui.set({ setupServiceBusy: form.id })
      const set: ICloudUpdateService = {
        id: form.id || deviceId,
        name: form.name,
        application: form.typeID,
        host: form.host,
        port: form.port,
        ...(ports && { ports }),
        enabled: !!form.enabled,
        presenceAddress: form.presenceAddress,
      }
      await graphQLUpdateService(set)
      dispatch.devices.updateService({ id: form.id, set })
      dispatch.ui.set({ setupServiceBusy: undefined })
    },

    async cloudRemoveService({ serviceId, deviceId }: { serviceId: string; deviceId: string }) {
      console.log('REMOVING SERVICE', serviceId, deviceId)
      dispatch.ui.set({
        setupServiceBusy: serviceId,
        setupDeletingService: serviceId,
        silent: serviceId,
        redirect: `/devices/${deviceId}/details`,
      })
      const result = await graphQLRemoveService(serviceId)

      if (result !== 'ERROR') {
        await dispatch.devices.cleanupService(serviceId)
        dispatch.ui.set({
          successMessage: i18n.t('notices:service.removed', { defaultValue: 'Service was successfully removed.' }),
        })
      }

      dispatch.ui.set({ setupServiceBusy: undefined, setupDeletingService: undefined })
    },

    async setLink({ serviceId, enabled }: { serviceId: string; enabled: boolean }) {
      if (!serviceId) return

      const result = await graphQLSetLink({ serviceId, enabled })

      if (result === 'ERROR' || 'reason' in result || !result?.data?.data?.setConnectLink?.code) {
        const reason = result !== 'ERROR' && 'reason' in result ? result.reason : ''
        dispatch.ui.set({
          errorMessage: reason || i18n.t('notices:service.updateError', { defaultValue: 'Could not update service.' }),
        })
        return
      }

      const data = result?.data?.data?.setConnectLink
      await dispatch.devices.updateService({
        id: serviceId,
        set: {
          link: {
            ...data,
            created: new Date(data.created),
          },
        },
      })
    },

    async removeLink(id: string, state) {
      const [_, device] = selectById(state, undefined, id)
      await dispatch.devices.updateService({ id, set: { link: undefined } })
      const result = await graphQLRemoveLink(id)

      if (result === 'ERROR') {
        dispatch.ui.set({
          errorMessage: i18n.t('notices:service.linkRemoveError', {
            defaultValue: 'An error occurred when trying to remove the service link.',
          }),
        })
        if (device) await dispatch.devices.fetchSingleFull({ id, isService: true, accountId: device.accountId })
      }
    },

    async claimDevice({ code, redirect, accountId }: { code: string; redirect?: boolean; accountId: string }) {
      dispatch.ui.set({ claiming: true })

      const result = await graphQLClaimDevice(code, accountId)

      if (result !== 'ERROR') {
        const device = result?.data?.data?.claimDevice
        if (device?.id) {
          // fixme should fetch single and in memory sort
          await dispatch.devices.fetchList({ accountId }) // fetch all so that the sorting is correct
          await dispatch.applicationTypes.fetch(accountId)
          dispatch.ui.set({
            redirect: redirect ? `/devices/${device.id}` : undefined,
            successMessage: i18n.t('notices:device.registered', {
              name: device.name,
              defaultValue: "'{{name}}' was successfully registered!",
            }),
          })
        } else {
          dispatch.ui.set({
            noticeMessage: i18n.t('notices:device.notFound', {
              code,
              defaultValue: 'Your device ({{code}}) could not be found.',
            }),
          })
        }
      }
      dispatch.ui.set({ claiming: false })
    },

    async createRegistration(
      {
        name,
        services,
        platform,
        tags,
        accountId,
        template,
        oneTimeUse,
        code,
      }: {
        name?: string
        services: IServiceRegistration[]
        platform?: number
        tags?: string[]
        accountId: string
        template?: string | boolean
        oneTimeUse?: boolean
        code?: string
      },
      state
    ) {
      if (platform === 65535) platform = undefined // Clear out the platform if it's the unknown type
      const result = await graphQLRegistration({ name, services, platform, tags, accountId, oneTimeUse, code })
      if (result !== 'ERROR') {
        let { registrationCommand, registrationCode } = result?.data?.data?.login?.account
        if (template && typeof template === 'string') registrationCommand = template.replace('[CODE]', registrationCode)
        console.log('CREATE REGISTRATION', registrationCode)
        if (state.ui.registrationCode !== registrationCode || state.ui.registrationCommand !== registrationCommand) {
          dispatch.ui.set({ registrationCommand, registrationCode })
        }
        return { registrationCode, registrationCommand }
      }
    },

    async getRestoreCommand({
      deviceId,
      accountId,
    }: {
      deviceId: string
      accountId: string
    }): Promise<{ restoreCommand?: string; restoreCode?: string }> {
      const result = await graphQLRestoreDevice({ id: deviceId, accountId })
      if (result !== 'ERROR') {
        // Never logged: a restore code re-keys the device for whoever holds it.
        let { restoreCommand, restoreCode } = result?.data?.data?.login?.account?.device?.[0]
        return { restoreCommand, restoreCode }
      }
      return {}
    },

    // keepHosted: for a gateway that hosts virtual devices, whether they stay (unhosted) or go with it.
    async destroy({ device, keepHosted }: { device: IDevice; keepHosted?: boolean }) {
      dispatch.ui.set({ destroying: true, silent: device.id })
      const hosted = device.hostedDevices?.map(h => h.id) || []
      const sample = isSampleId(device.id)
      const result = sample ? 'OK' : await graphQLDeleteDevice(device.id, device.hosts ? keepHosted ?? true : undefined)
      if (sample || hosted.some(isSampleId)) deleteSampleDevice(device.id, keepHosted ?? true)
      if (result !== 'ERROR') {
        await dispatch.devices.cleanup(keepHosted === false ? [device.id, ...hosted] : [device.id])
        if (keepHosted !== false && hosted.length)
          await dispatch.devices.fetchDevices({ ids: hosted, accountId: device.accountId })
        dispatch.ui.set({
          successMessage: i18n.t('notices:device.deleted', {
            name: device.name,
            defaultValue: '"{{name}}" was successfully deleted.',
          }),
        })
      }
      dispatch.ui.set({ destroying: false })
    },

    async destroySelected(deviceIds: string[], state) {
      if (!deviceIds.length) return

      // Check that delete is allowed for all devices
      for (const id of deviceIds) {
        const device = selectDevice(state, undefined, id)
        if (!device) {
          dispatch.ui.set({
            errorMessage: i18n.t('notices:device.idNotFound', {
              id,
              defaultValue: 'A device id could not be found. Deselect {{id}} and try again.',
            }),
          })
          return
        }
        if (device.shared) {
          dispatch.ui.set({
            errorMessage: i18n.t('notices:device.cannotDeleteShared', {
              name: device.name,
              defaultValue: 'You cannot delete a shared device. Deselect or leave "{{name}}" and try again.',
            }),
          })
          return
        }
        if (device.state !== 'inactive') {
          dispatch.ui.set({
            errorMessage: i18n.t('notices:device.cannotDeleteOnline', {
              name: device.name,
              defaultValue: 'You cannot delete an online device. Deselect "{{name}}" and try again.',
            }),
          })
          return
        }
        if (!device.permissions.includes('MANAGE')) {
          dispatch.ui.set({
            errorMessage: i18n.t('notices:device.noPermissionDelete', {
              name: device.name,
              defaultValue: 'You do not have permission to delete a device. Deselect "{{name}}" and try again.',
            }),
          })
          return
        }
      }

      dispatch.ui.set({ destroying: true })
      const result = await graphQLDeleteDevices(deviceIds)
      if (result !== 'ERROR') {
        await dispatch.ui.set({ selected: [] })
        await dispatch.devices.cleanup(deviceIds)
        dispatch.ui.set({
          successMessage: i18n.t('notices:device.deletedCount', {
            count: deviceIds.length,
            defaultValue_one: '{{count}} device was successfully deleted.',
            defaultValue_other: '{{count}} devices were successfully deleted.',
          }),
        })
      }
      dispatch.ui.set({ destroying: false })
    },

    /* Disable, restore, decommission (graphql-api docs/DEVICE-DISABLE.md, services/deviceDisable). A disabled device
       stays in the store marked, so its page can offer Restore, and is left out of the lists and their total as
       graphql leaves it out (selectVisibleDevices). */

    // keepHosted: what becomes of the virtual devices a gateway among them hosts — kept live and unhosted (graphql's
    // default), or disabled with it; asked only where one hosts some.
    async disable({ ids: deviceIds, keepHosted }: { ids: string[]; keepHosted?: boolean }, state) {
      if (!deviceIds.length) return false
      const userId = state.auth?.user?.id

      for (const id of deviceIds) {
        const device = selectDevice(state, undefined, id)
        if (!device) {
          dispatch.ui.set({
            errorMessage: i18n.t('notices:device.idNotFound', {
              id,
              defaultValue: 'A device id could not be found. Deselect {{id}} and try again.',
            }),
          })
          return false
        }
        if (!(userId && device.accountId === userId) && !device.permissions.includes('MANAGE')) {
          dispatch.ui.set({
            errorMessage: i18n.t('notices:device.noPermissionDisable', {
              name: device.name,
              defaultValue: 'You do not have permission to disable a device. Deselect "{{name}}" and try again.',
            }),
          })
          return false
        }
      }

      // The virtual devices these gateways host, as far as the store knows them, by the account each is read in:
      // disabled with them, or read again there.
      const hosted = new Map<string, string>()
      for (const accountId in state.devices)
        for (const device of deviceRows(state.devices[accountId], accountId)) {
          if (deviceIds.includes(device.id)) device.hostedDevices?.forEach(h => hosted.set(h.id, accountId))
          else if (device.hostedBy?.id && deviceIds.includes(device.hostedBy.id)) hosted.set(device.id, accountId)
        }
      deviceIds.forEach(id => hosted.delete(id))

      dispatch.ui.set({ destroying: true })
      const result = await graphQLDisableDevices(deviceIds, keepHosted)
      if (result !== 'ERROR') {
        const disabledAt = new Date()
        const by = state.auth?.user?.email
        const disabling = keepHosted === false ? [...deviceIds, ...hosted.keys()] : deviceIds
        for (const id of disabling) {
          await dispatch.connections.clearByDevice(id)
          await dispatch.networks.clearById(id)
        }
        for (const accountId in state.devices) {
          let listed = 0
          for (const device of deviceRows(state.devices[accountId], accountId)) {
            if (!disabling.includes(device.id) || device.disabled) continue
            await dispatch.accounts.setDevice({
              id: device.id,
              accountId,
              device: { ...device, disabled: true, disabledAt, disabledReason: 'person', disabledBy: by },
            })
            if (!device.hidden) listed++
          }
          if (listed)
            await dispatch.devices.set({ total: Math.max(0, state.devices[accountId].total - listed), accountId })
        }
        // Kept, a hosted device is unhosted now: it is read again.
        if (keepHosted !== false)
          for (const accountId of new Set(hosted.values())) {
            const ids = [...hosted].filter(([, account]) => account === accountId).map(([id]) => id)
            await dispatch.devices.fetchDevices({ ids, accountId })
          }
        dispatch.ui.set({
          selected: [],
          successMessage:
            deviceIds.length === 1
              ? i18n.t('notices:device.disabled', {
                  name: selectDevice(state, undefined, deviceIds[0])?.name,
                  defaultValue: '"{{name}}" was disabled. You can restore it at any time.',
                })
              : i18n.t('notices:device.disabledCount', {
                  count: deviceIds.length,
                  defaultValue_one: '{{count}} device was disabled. You can restore it at any time.',
                  defaultValue_other: '{{count}} devices were disabled. You can restore them at any time.',
                }),
        })
      }
      dispatch.ui.set({ destroying: false })
      return result !== 'ERROR'
    },

    // The list is read again: a restored device takes its place in it, and in its total, by graphql's sort.
    async restore({ ids: deviceIds, accountId }: { ids: string[]; accountId: string }, state) {
      if (!deviceIds.length) return false
      dispatch.ui.set({ destroying: true })
      const result = await graphQLRestoreDevices(deviceIds)
      if (result !== 'ERROR') {
        for (const id of deviceIds)
          for (const accountId in state.devices) {
            const device = deviceRows(state.devices[accountId], accountId).find(d => d.id === id)
            if (device?.disabled)
              await dispatch.accounts.setDevice({
                id,
                accountId,
                device: {
                  ...device,
                  disabled: false,
                  disabledAt: undefined,
                  disabledReason: undefined,
                  disabledBy: undefined,
                },
              })
          }
        await dispatch.devices.fetchList({ accountId })
        dispatch.ui.set({
          successMessage: i18n.t('notices:device.restoredCount', {
            count: deviceIds.length,
            defaultValue_one: '{{count}} device was restored.',
            defaultValue_other: '{{count}} devices were restored.',
          }),
        })
      }
      dispatch.ui.set({ destroying: false })
      return result !== 'ERROR'
    },

    // Called once the person has typed the confirmation (DecommissionDialog); graphql asks only for confirm: true.
    async decommission(deviceIds: string[]) {
      if (!deviceIds.length) return false
      dispatch.ui.set({ destroying: true })
      const result = await graphQLDecommissionDevices(deviceIds)
      if (result !== 'ERROR') {
        await dispatch.devices.cleanup(deviceIds)
        dispatch.ui.set({
          successMessage: i18n.t('notices:device.decommissionedCount', {
            count: deviceIds.length,
            defaultValue_one: '{{count}} device was decommissioned.',
            defaultValue_other: '{{count}} devices were decommissioned.',
          }),
        })
      }
      dispatch.ui.set({ destroying: false })
      return result !== 'ERROR'
    },

    /* Duplicates (graphql-api docs/PROXY-GROUPS.md §11, "Wave 3: device identity"; services/deviceIdentity): copies
       split off a device's identity, kept as new devices or one made the original. Each answers graphql's refusal for
       the page to show, or nothing; done, the devices are read again, and the account's copies with them. */

    // One copy kept from its original's setup (services, tags, product) or not; several, each from its original's.
    async keepDuplicates({
      ids,
      fromOriginal = true,
      accountId,
    }: {
      ids: string[]
      fromOriginal?: boolean
      accountId: string
    }): Promise<string | undefined> {
      if (!ids.length) return
      dispatch.ui.set({ destroying: true })
      const refused =
        ids.length === 1 ? await graphQLKeepDuplicate(ids[0], fromOriginal) : await graphQLKeepDuplicates(ids)
      if (refused === undefined) {
        if (ids.length === 1) await dispatch.devices.fetchSingleFull({ id: ids[0], accountId, silent: true })
        await dispatch.devices.fetchList({ accountId })
        await requestDuplicateCopies(accountId, true)
        dispatch.ui.set({
          successMessage: i18n.t('notices:device.duplicatesKept', {
            count: ids.length,
            defaultValue_one: 'The copy is now a device of its own.',
            defaultValue_other: '{{count}} copies are now devices of their own.',
          }),
        })
      }
      dispatch.ui.set({ destroying: false })
      return refused
    },

    // The two machines swap: the copy's becomes the original, the original's becomes the copy and stays disabled — at
    // once where both are online, else as each next signs in. Both devices are read again.
    async makeOriginal({
      id,
      originalId,
      accountId,
    }: {
      id: string
      originalId?: string
      accountId: string
    }): Promise<string | undefined> {
      dispatch.ui.set({ destroying: true })
      const refused = await graphQLMakeOriginal(id)
      if (refused === undefined) {
        await dispatch.devices.fetchSingleFull({ id, accountId, silent: true })
        if (originalId) await dispatch.devices.fetchSingleFull({ id: originalId, accountId, silent: true })
        await requestDuplicateCopies(accountId, true)
        dispatch.ui.set({
          successMessage: i18n.t(
            'notices:device.madeOriginal',
            'The machines swap identities: at once where both are online, otherwise as each next signs in.'
          ),
        })
      }
      dispatch.ui.set({ destroying: false })
      return refused
    },

    /* Virtual devices (graphql-api docs/VIRTUAL-DEVICES.md). Each reads anew what it changed: the device, and the
       gateways whose hosted devices changed with it. */

    async addVirtualDevice({
      gateway,
      ...input
    }: {
      gateway: IDevice
      name: string
      host: string
      platform?: number
      services?: IVirtualServiceInput[]
    }): Promise<string | undefined> {
      // In the gateway's account, as the device is made: another may be chosen while the request is out.
      const { accountId } = gateway
      const result = await addVirtualDevice(gateway, input)
      if (result === 'ERROR') return
      await dispatch.devices.fetchSingleFull({ id: result.id, newDevice: true, silent: true, accountId })
      await dispatch.devices.fetchSingleFull({ id: gateway.id, silent: true, accountId })
      dispatch.ui.set({
        successMessage: i18n.t('notices:device.virtualAdded', {
          name: input.name,
          defaultValue: '"{{name}}" was added as a virtual device.',
        }),
      })
      return result.id
    },

    async updateVirtualDevice({ device, set }: { device: IDevice; set: { host?: string; platform?: number } }) {
      // At once, as graphql will: services on the old address move with it.
      const host = set.host ?? device.host
      const { accountId } = device
      dispatch.accounts.setDevice({
        id: device.id,
        accountId,
        device: {
          ...device,
          host,
          targetPlatform: set.platform ?? device.targetPlatform,
          services: device.services.map(s => (s.host === device.host ? { ...s, host } : s)),
        },
      })
      const result = await updateVirtualDevice(device.id, set)
      await dispatch.devices.fetchSingleFull({ id: device.id, silent: true, accountId })
      return result !== 'ERROR'
    },

    async moveVirtualDevice({ device, gateway }: { device: IDevice; gateway: IDevice }) {
      const { accountId } = device
      const result = await moveVirtualDevice(device.id, gateway)
      if (result === 'ERROR') return false
      await dispatch.devices.fetchSingleFull({ id: device.id, silent: true, accountId })
      await dispatch.devices.fetchSingleFull({ id: gateway.id, silent: true, accountId: gateway.accountId })
      if (device.hostedBy?.id)
        await dispatch.devices.fetchSingleFull({ id: device.hostedBy.id, silent: true, accountId })
      dispatch.ui.set({
        successMessage: i18n.t('notices:device.virtualMoved', {
          name: device.name,
          gateway: gateway.name,
          defaultValue: '"{{name}}" is now hosted by {{gateway}}.',
        }),
      })
      return true
    },

    async convertJumpService({
      gateway,
      service,
      name,
      platform,
    }: {
      gateway: IDevice
      service: IService
      name: string
      platform?: number
    }): Promise<string | undefined> {
      const { accountId } = gateway
      const result = await convertJumpService(gateway, service, name, platform)
      if (result === 'ERROR') return
      await dispatch.devices.fetchSingleFull({ id: result.id, newDevice: true, silent: true, accountId })
      await dispatch.devices.fetchSingleFull({ id: gateway.id, silent: true, accountId })
      return result.id
    },

    async leave(device: IDevice, state) {
      const { auth } = state
      dispatch.ui.set({ destroying: true, silent: device.id })
      const result = await graphQLUnShareDevice({
        deviceId: device.id,
        email: [auth.user?.email || ''],
      })
      if (result !== 'ERROR') {
        // Only this person's own share ended: an organization here it is also shared with keeps it, and its connections.
        await dispatch.devices.cleanupFor({ ids: [device.id], accountIds: [auth.user?.id || ''] })
        dispatch.ui.set({
          successMessage: i18n.t('notices:device.removed', {
            name: device.name,
            defaultValue: '"{{name}}" was successfully removed.',
          }),
        })
      }
      dispatch.ui.set({ destroying: false })
    },

    async customAttributes({ attributes, accountId }: { attributes: Set<string>; accountId: string }, state) {
      const unique = new Set([...attributes, ...selectDeviceModelAttributes(state, accountId).customAttributes])
      dispatch.devices.set({ customAttributes: [...Array.from(unique)].sort(), accountId })
    },

    async transferDevice(data: ITransferProps) {
      if (data.email && data.device) {
        dispatch.ui.set({ transferring: true, silent: data.device.id })
        const result = await graphQLTransferDevice(data)
        if (result !== 'ERROR') {
          await dispatch.devices.cleanup([data.device.id])
          dispatch.ui.set({
            successMessage: i18n.t('notices:device.transferred', {
              name: data.device.name,
              email: data.email,
              defaultValue: '"{{name}}" was successfully transferred to {{email}}.',
            }),
          })
        }
        dispatch.ui.set({ transferring: false })
      }
    },

    async transferSelected(data: { deviceIds: string[]; email: string; accountId: string }, state): Promise<boolean> {
      const { deviceIds, email, accountId } = data
      if (!deviceIds.length || !email) return false

      // Pre-validate locally for friendlier messaging; the API re-checks each device's permission
      for (const id of deviceIds) {
        const device = selectDevice(state, undefined, id)
        if (!device) {
          dispatch.ui.set({
            errorMessage: i18n.t('notices:device.idNotFound', {
              id,
              defaultValue: 'A device id could not be found. Deselect {{id}} and try again.',
            }),
          })
          return false
        }
        if (device.shared) {
          dispatch.ui.set({
            errorMessage: i18n.t('notices:device.cannotTransferShared', {
              name: device.name,
              defaultValue: 'You cannot transfer a shared device. Deselect or leave "{{name}}" and try again.',
            }),
          })
          return false
        }
        if (!device.permissions.includes('MANAGE')) {
          dispatch.ui.set({
            errorMessage: i18n.t('notices:device.noPermissionTransfer', {
              name: device.name,
              defaultValue: 'You do not have permission to transfer a device. Deselect "{{name}}" and try again.',
            }),
          })
          return false
        }
      }

      dispatch.ui.set({ transferring: true })
      const result = await graphQLTransferDevices(deviceIds, email)
      const success = result !== 'ERROR'
      if (success) {
        await dispatch.ui.set({ selected: [] })
        await dispatch.devices.cleanup(deviceIds)
        dispatch.ui.set({
          successMessage: i18n.t('notices:device.transferredCount', {
            count: deviceIds.length,
            email,
            defaultValue_one: '{{count}} device was successfully transferred to {{email}}.',
            defaultValue_other: '{{count}} devices were successfully transferred to {{email}}.',
          }),
        })
      } else {
        // The transfer is not atomic server-side, so a failure may have still moved
        // some devices. Resync the list so any partial transfer is reflected locally.
        await dispatch.devices.fetchList({ accountId })
      }
      dispatch.ui.set({ transferring: false })
      return success
    },

    async cleanup(deviceIds: string[]) {
      for (const id of deviceIds) {
        await dispatch.connections.clearByDevice(id)
        await dispatch.networks.clearById(id)
        await dispatch.accounts.removeDevice(id)
      }
      await dispatch.connections.fetch()
    },

    /** A device gone from these accounts only (a share ended): out of their lists, and gone from here — connections,
     *  networks — only when no other account here still has it. */
    async cleanupFor({ ids, accountIds, at = writtenNow() }: { ids: string[]; accountIds: string[]; at?: number }) {
      for (const id of ids) {
        if (!(await dispatch.accounts.removeDeviceFrom({ id, accountIds, at }))) await dispatch.devices.cleanup([id])
      }
    },

    async cleanupService(serviceId: string) {
      await dispatch.devices.removeService(serviceId)
      await dispatch.connections.clear(serviceId)
      await dispatch.networks.clearById(serviceId)
    },

    async incrementTotal(accountId: string, state) {
      const total = selectDeviceModelAttributes(state, accountId).total + 1
      console.log('INCREMENT TOTAL', { total, accountId })
      await dispatch.devices.set({ total, accountId })
    },

    /** THE write of an account's devices (models/itemCache): each as a read stamped `at` found it, where no older than
     *  what is held — and its list as the read says (`list`): replaced by what it lists, added to at its end or top. To
     *  the account named, while it is reached (accountScope). */
    async write(
      params: {
        accountId: string
        devices: IDevice[]
        at: number
        list?: 'replace' | 'append' | 'prepend'
        /** A partial read (a list's page, a network's devices): the services it carries merged into those held. A
         *  device read whole, or changed here, is as it says. */
        merge?: boolean
        /** What a read of the server said (not a change made here): the saved connections follow it. */
        read?: boolean
        /** Each device's own stamp, where a read's pages were sent apart: `at` otherwise. */
        stamps?: ILookup<number>
      },
      state
    ) {
      if (!accountReached(state, params.accountId)) return
      const { read, ...write } = params
      dispatch.devices.cache(write)
      // The saved connections follow what the cache took of this read — never an older answer it refused: the stamp is
      // checked first (the cache), what it says adapted second.
      if (!read) return
      const taken: IDevice[] = await dispatch.devices.taken({
        accountId: params.accountId,
        devices: params.devices,
        at: params.at,
        stamps: params.stamps,
      })
      if (taken.length) await dispatch.connections.updateFromServices({ devices: taken, accountId: params.accountId })
    },

    /** Those of these devices the cache holds as written by the read stamped `at`. */
    async keepMatching(
      { accountId, read, appliedName }: { accountId: string; read: string[]; appliedName?: string },
      state
    ) {
      const model = state.devices[accountId]
      if (!model?.ids) return
      const listed = new Set(read)
      const ids = model.ids.filter(id => {
        const device = model.items?.[id]?.item
        return (
          listed.has(id) ||
          (device && deviceMatchesFilters(device, { ...model, appliedName: appliedName || '' }, accountId))
        )
      })
      if (ids.length !== model.ids.length) dispatch.devices.order({ accountId, ids })
    },

    /** A first page's total — never fewer than the list holds, registrations since it was sent kept in it. */
    async totalAsListed({ accountId, total }: { accountId: string; total: number; read: string[] }, state) {
      // At least as many as it lists: a registration the server counted already is never counted twice.
      const listed = (state.devices[accountId]?.ids || []).length
      await dispatch.devices.set({ total: Math.max(total, listed), accountId })
    },

    /** Those of these devices — as this read returned them, only the services it carried — that the cache took from the
     *  read stamped `at` (models/itemCache): what the saved connections follow. */
    async taken(
      {
        accountId,
        devices,
        at,
        stamps,
      }: { accountId: string; devices: IDevice[]; at: number; stamps?: ILookup<number> },
      state
    ): Promise<IDevice[]> {
      const items = state.devices[accountId]?.items || {}
      const stampOf = (id: string) => stamps?.[id] ?? at
      // As the cache holds each (presence patched since kept), with only the services this read carried.
      return devices
        .filter(device => items[device.id]?.item && items[device.id].at === stampOf(device.id))
        .map(device => {
          const held = items[device.id].item!
          const carried = new Set(device.services.map(service => service.id))
          return { ...held, services: held.services.filter(service => carried.has(service.id)) }
        })
    },

    /** Fields of a device changed on their own (its presence, an event), stamped `at`: kept over a read of the whole
     *  device sent before, which still lands (models/itemCache cachePatch). */
    async patch(params: { accountId: string; id: string; paths: ILookup<unknown>; at: number }, state) {
      if (!accountReached(state, params.accountId)) return
      dispatch.devices.patchItem(params)
    },

    /** These devices gone from the account, as a read stamped `at` says: out of its list, and of its cache where the read
     *  is no older than what is held. */
    async remove(params: { accountId: string; ids: string[]; at: number }, state) {
      if (!accountReached(state, params.accountId)) return
      dispatch.devices.uncache(params)
    },

    // An older build's stored lists, as the cache and its ids (models/itemCache): read as of before this run.
    async migrate(_: void, state) {
      for (const [accountId, model] of Object.entries(state.devices || {}) as [string, any][]) {
        if (!Array.isArray(model?.all) || model.items) continue
        const all: IDevice[] = model.all
        const ids = all.filter(d => accountId === CONNECTIONS_ACCOUNT || !d.hidden).map(d => d.id)
        const { all: _, ...rest } = model
        dispatch.devices.rootSet({ [accountId]: { ...rest, ids, items: cacheOf(all) } })
      }
    },

    // Every write of an account's device list and its view: to the account named, while it is reached (accountScope).
    async set(params: Partial<IDeviceState> & { accountId: string }, state) {
      const { accountId } = params
      if (!accountReached(state, accountId)) return
      const deviceState = { ...getDeviceModel(state, accountId) }

      Object.keys(params).forEach(key => {
        deviceState[key] = params[key]
      })

      await dispatch.devices.rootSet({ [accountId]: deviceState })
    },
  }),

  reducers: {
    ...forgetsAccounts('devices'),
    reset(state: IDeviceAccountState) {
      state = { ...defaultAccountState }
      return state
    },
    rootSet(state: IDeviceAccountState, params: IDeviceAccountState) {
      Object.keys(params).forEach(key => (state[key] = params[key]))
      return state
    },
    cache(
      state: IDeviceAccountState,
      {
        accountId,
        devices,
        at,
        list,
        merge,
        stamps,
      }: {
        accountId: string
        devices: IDevice[]
        at: number
        list?: 'replace' | 'append' | 'prepend'
        merge?: boolean
        stamps?: ILookup<number>
      }
    ) {
      const model = state[accountId] || { ...defaultState, accountId }
      let items = cacheWrite(
        model.items,
        devices,
        at,
        merge ? mergeDevice : undefined,
        undefined,
        device => stamps?.[device.id]
      )
      let ids = model.ids || []
      const read = devices.map(d => d.id)
      const readSet = new Set(read)
      if (list === 'replace') {
        // The devices of saved connections: their read is every one there is — one it leaves out is gone. An account's
        // list is filtered and paged: one it leaves out is only not shown — kept, read again before shown in detail.
        if (accountId === CONNECTIONS_ACCOUNT) items = cacheComplete(items, read, at)
        else {
          // Unloaded without a newer stamp: the list says nothing of its details, so a read of it whole still lands.
          items = { ...items }
          // Only one older than this list: a device read since is as that read found it.
          for (const d of cacheItems(items))
            if (!readSet.has(d.id) && items[d.id].at <= at && (d.loaded !== false || !d.unverified))
              // Only what orders reads of it and names it: not its services or series, never shown till read again.
              items[d.id] = {
                ...items[d.id],
                item: {
                  id: d.id,
                  accountId: d.accountId,
                  name: d.name,
                  services: [],
                  loaded: false,
                  unverified: true,
                } as unknown as IDevice,
              }
        }
        ids = listAsRead(items, ids, read, at)
      } else if (list === 'append') {
        const held = new Set(ids)
        ids = [...ids, ...read.filter(id => !held.has(id))]
      } else if (list === 'prepend') {
        ids = [...read.filter(id => !ids.includes(id)), ...ids]
        // Registered: a member of the list on its own, till a list read since leaves it out.
        items = cacheListed(items, read, at)
      }
      state[accountId] = { ...model, items, ids }
      return state
    },
    patchItem(
      state: IDeviceAccountState,
      { accountId, id, paths, at }: { accountId: string; id: string; paths: ILookup<unknown>; at: number }
    ) {
      const model = state[accountId]
      if (!model?.items?.[id]) return state
      state[accountId] = { ...model, items: cachePatch(model.items, id, paths, at) }
      return state
    },
    uncache(state: IDeviceAccountState, { accountId, ids, at }: { accountId: string; ids: string[]; at: number }) {
      const model = state[accountId]
      if (!model) return state
      const items = cacheDrop(model.items, ids, at)
      // Out of the list only where gone from the cache: a newer read of it stands.
      const gone = ids.filter(id => !items[id]?.item)
      state[accountId] = { ...model, items, ids: (model.ids || []).filter(id => !gone.includes(id)) }
      return state
    },
    /** The list's order, as sorted here: its ids, its devices as they are. */
    order(state: IDeviceAccountState, { accountId, ids }: { accountId: string; ids: string[] }) {
      if (state[accountId]) state[accountId] = { ...state[accountId], ids }
      return state
    },
    /** Devices out of every list but those of the accounts in `keep` (or of those `only`), in one write of the lists as they are now: the
     *  count of each goes down by those it counted — not a disabled device (graphql leaves it out), nor one held hidden
     *  (read for a network, not the list as it is filtered). */
    withoutDevices(
      state: IDeviceAccountState,
      { ids, keep = [], only }: { ids: string[]; keep?: string[]; only?: string[] }
    ) {
      // Gone (deleted, moved): out of the lists and caches, as of now.
      const at = writtenNow()
      for (const accountId of Object.keys(state)) {
        const model = state[accountId]
        if (keep.includes(accountId) || (only && !only.includes(accountId)) || !model?.items) continue
        const listed = cacheRows(
          model.items,
          (model.ids || []).filter(id => ids.includes(id))
        )
        if (!listed.length && !ids.some(id => model.items[id]?.item)) continue
        model.items = cacheDrop(
          model.items,
          ids.filter(id => model.items[id]?.item),
          at
        )
        model.ids = (model.ids || []).filter(id => !ids.includes(id))
        const counted = listed.filter(d => !d.disabled).length
        model.total = Math.max(0, (model.total || 0) - counted)
        // A list searched counts its matches apart (results), and they went too.
        if (model.results) model.results = Math.max(0, model.results - counted)
      }
      return state
    },
  },
})

function graphQLMetadata(gqlData: AxiosResponse) {
  const total = gqlData.data?.data?.login?.account?.devices?.total || 0
  const devices = gqlData.data?.data?.login?.account?.devices?.items || []
  const id = gqlData.data?.data?.login?.id
  return [devices, total, id]
}

export function mergeDevice(overwrite: IDevice, device: IDevice): IDevice {
  // A copy a list left out since carries nothing forward: its services are not known to be there.
  if (overwrite.unverified) return { ...overwrite, ...device, unverified: device.unverified }
  const serviceIds = new Set(device.services.map(s => s.id))
  return {
    ...overwrite,
    ...device,
    services: [...overwrite.services.filter(os => !serviceIds.has(os.id)), ...device.services],
    hidden: device.hidden && overwrite.hidden,
    // Read again: verified as this read found it.
    unverified: device.unverified,
  }
}

export function isOffline(instance?: IDevice | IService, connection?: IConnection) {
  const inactive = instance?.state !== 'active' && !connection?.connected
  return inactive
}

export function eachDevice(state: State, callback: (device: IDevice) => void) {
  getAllDevices(state).forEach(device => callback(device))
}
