import { State } from '../store'
import { defaultState, IDeviceModel, IDeviceState } from '../models/devices'
import { deviceRows } from '../models/deviceCache'
import { listState } from '../models/lists'
import { createSelector } from 'reselect'
import { selectActiveAccountId } from './accounts'
import { removeObject, removeObjectAttribute } from '../helpers/utilHelper'
import { getUserId, getDevicesState, getColumns, optionalId, optionalSecondParam, optionalThirdParam } from './state'
import { deviceAttributes, DeviceAttribute, deviceAttributesAll, serviceAttributesAll } from '../components/Attributes'
import { selectLimitsLookup } from './organizations'
import { Attribute } from '../components/Attribute'
import { selectVirtualDevices } from '../hooks/useVirtualDevices'
import { selectDeviceSessions } from '../hooks/useDeviceSessions'

export function getDeviceModelFn(devices: State['devices'], activeAccountId: string, accountId?: string) {
  return devices[accountId || activeAccountId] || devices.default
}

export function findById(devices: IDevice[], id?: string) {
  let service: IService | undefined
  const device = devices.find(
    d =>
      d.id === id ||
      d?.services?.find(s => {
        if (s.id === id) {
          service = s
          return true
        }
        return false
      })
  )
  return [service, device] as [IService | undefined, IDevice | undefined]
}

export function selectAllByIds(state: State, ids?: string[]) {
  return (
    ids?.reduce((result: [IService, IDevice | undefined][], serviceId: string) => {
      const [service, device] = selectById(state, undefined, serviceId)
      if (service) result.push([service, device])
      return result
    }, []) || []
  )
}

export const getDeviceModel = createSelector([getDevicesState, selectActiveAccountId], (devices, activeAccountId) =>
  getDeviceModelFn(devices, activeAccountId)
)

export const getDevices = createSelector(
  [getDevicesState, selectActiveAccountId],
  (devices, activeAccountId): IDevice[] => deviceRows(getDeviceModelFn(devices, activeAccountId), activeAccountId)
)

// A disabled device is left out as graphql leaves it out of the list: one read by id (its page, an event's refresh)
// lands in the store, and must not put it back in the list.
export const selectVisibleDevices = createSelector([getDevices], devices =>
  devices.filter((d: IDevice) => !d.hidden && !d.disabled)
)

export const selectOwnDevices = createSelector([getDevicesState, getUserId], (devices, userId) =>
  deviceRows(getDeviceModelFn(devices, userId), userId)
)

export const getAllDevices = createSelector(
  [getDevicesState],
  devices =>
    Object.keys(devices).reduce(
      (all: IDevice[], accountId) => all.concat(deviceRows(devices[accountId], accountId)),
      []
    ) || []
)

// The account's device list's state (models/lists), each value apart: a read of another list changes none of them.
const listOf = (state: State, accountId?: string) =>
  listState(state, 'devices', selectActiveAccountId(state, accountId))
const getListLoading = (state: State, accountId?: string) => listOf(state, accountId).loading
const getListLoadingMore = (state: State, accountId?: string) => listOf(state, accountId).loadingMore
const getListLoaded = (state: State, accountId?: string) => listOf(state, accountId).loaded
const getListFrom = (state: State, accountId?: string) => listOf(state, accountId).from
const getListStale = (state: State, accountId?: string) => listOf(state, accountId).stale

/** The account's device list as views see it: its settings, and its state as a list (models/lists) — the one source of
 *  whether it is being read, was read, and how far it is paged. */
export const selectDeviceModelAttributes = createSelector(
  [getDeviceModel, getListLoading, getListLoadingMore, getListLoaded, getListFrom, getListStale],
  (deviceModel, fetching, fetchingMore, initialized, from, stale): Omit<IDeviceModel, 'items'> => ({
    ...removeObjectAttribute(deviceModel, 'items'),
    fetching,
    fetchingMore,
    initialized,
    from,
    stale,
  })
)

export const selectById = createSelector([getDevices, getAllDevices, optionalId], (devices, allDevices, id) => {
  const result = findById(devices, id)
  return result[0] || result[1] ? result : findById(allDevices, id)
})

// The account's license features, and the test flags as more: what decides which attributes show.
export const selectAttributeFeatures = createSelector(
  // Each asked for as it is called: the organizations selectors may still be loading as this module is (an import cycle).
  [(state: State) => selectLimitsLookup(state), selectDeviceSessions, selectVirtualDevices],
  (limits, deviceSessions, virtualDevices) => ({
    ...limits,
    deviceSessions,
    virtualDevices,
  })
)

export const selectAllDeviceAttributes = createSelector([selectAttributeFeatures], limitsLookup =>
  deviceAttributesAll.filter(a => a.show(limitsLookup))
)

export const selectDeviceAttributes = createSelector(
  [selectAllDeviceAttributes, getColumns],
  (allDeviceAttributes, columns) => allDeviceAttributes.filter(a => columns.includes(a.id))
)

export const selectDeviceColumns = createSelector([selectDeviceAttributes], deviceAttributes =>
  deviceAttributes.map(a => a.id)
)

export const selectAllActiveAttributes = createSelector(
  [selectAttributeFeatures, selectDeviceModelAttributes],
  (limitsLookup, deviceModelAttributes) =>
    (deviceModelAttributes.applicationTypes?.length ? serviceAttributesAll : deviceAttributesAll).filter(a =>
      a.show(limitsLookup)
    )
)

export const selectActiveAttributes = createSelector(
  [selectAllActiveAttributes, getColumns],
  (allActiveAttributes, columns) => allActiveAttributes.filter(a => columns.includes(a.id))
)

export const selectActiveColumns = createSelector([selectActiveAttributes], activeAttributes =>
  activeAttributes.map(a => a.id)
)

export const selectDevice = createSelector(
  [getAllDevices, getDevices, optionalSecondParam],
  (allDevices, devices, deviceId) => devices.find(d => d.id === deviceId) || allDevices.find(d => d.id === deviceId)
)

export const selectDeviceDetailAttributes = createSelector([selectDeviceModelAttributes], deviceModelAttributes =>
  deviceAttributes
    .filter(d => d.details)
    .concat(
      deviceModelAttributes.customAttributes.map(
        id =>
          new DeviceAttribute({
            id: `attribute-${id}`,
            label: id,
            value: ({ device }) => (device?.attributes[id] ? Attribute(device.attributes[id]) : undefined),
          })
      )
    )
)

// selectService params (accountId, deviceId, serviceId)
export const selectDeviceService = createSelector(
  [selectDevice, getDevices, getAllDevices, optionalThirdParam],
  (device, devices, allDevices, serviceId): [IService | undefined, IDevice | undefined] => {
    let service: IService | undefined

    if (device) {
      if (serviceId) service = device.services.find(s => s.id === serviceId)
    } else if (serviceId) {
      const result = findById(devices, serviceId)
      if (result[0] || result[1]) return result
      // Beyond the account's list: a copy read whole (loaded) before any other — a saved connection's copy is never so.
      const loaded = findById(
        allDevices.filter(d => d.loaded),
        serviceId
      )
      return loaded[0] || loaded[1] ? loaded : findById(allDevices, serviceId)
    }
    return [service, device]
  }
)

export const selectDeviceListAttributes = createSelector([selectActiveAttributes], activeAttributes => {
  const [required, attributes] = removeObject(activeAttributes, a => a.required === true)
  return { attributes, required: required || activeAttributes[0] }
})

export const selectIsFiltered = createSelector(
  [selectDeviceModelAttributes],
  deviceModelAttributes =>
    deviceModelAttributes.sort !== defaultState.sort ||
    deviceModelAttributes.filter !== defaultState.filter ||
    deviceModelAttributes.owner !== defaultState.owner ||
    deviceModelAttributes.platform !== defaultState.platform ||
    deviceModelAttributes.tag !== defaultState.tag
)

/*
  Determines whether a device belongs in the currently filtered device list.
  Mirrors the server-side filtering applied by graphQLFetchDeviceList so that a
  newly-arrived device can be shown or hidden to match the active filter.
*/
export function deviceMatchesFilters(
  device: IDevice,
  model: Pick<IDeviceState, 'filter' | 'owner' | 'platform' | 'tag' | 'appliedName' | 'applicationTypes'>,
  accountId: string
): boolean {
  // a disabled device is in no list
  if (device.disabled) return false
  // state (online/offline)
  if (model.filter !== 'all' && device.state !== model.filter) return false
  // owner (me / others) — ownership is relative to the active account, not the logged-in
  // user, matching the adaptor's `shared: accountId !== owner.id` (org accounts differ).
  if (model.owner === 'me' && device.owner?.id !== accountId) return false
  if (model.owner === 'others' && device.owner?.id === accountId) return false
  // platform
  if (model.platform?.length && !model.platform.includes(device.targetPlatform)) return false
  // tags (match ALL or ANY of the selected tag names)
  if (model.tag?.values.length) {
    const names = device.tags?.map(t => t.name) ?? []
    const has = (v: string) => names.includes(v)
    const matches = model.tag.operator === 'ALL' ? model.tag.values.every(has) : model.tag.values.some(has)
    if (!matches) return false
  }
  // service-type tab (applicationTypes): device must have a service of a selected type
  if (model.applicationTypes?.length && !device.services?.some(s => model.applicationTypes!.includes(s.typeID)))
    return false
  // search query — match the name actually applied to the current list (captured at fetch
  // time); the live `query` input can be ahead of the results until re-submitted.
  // Best-effort: device name only — the server search also matches service names.
  const query = model.appliedName?.trim().toLowerCase()
  if (query && !(device.name || '').toLowerCase().includes(query)) return false

  return true
}
