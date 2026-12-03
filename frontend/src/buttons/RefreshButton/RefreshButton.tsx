import React from 'react'
import { useTranslation } from 'react-i18next'
import network from '../../services/Network'
import cloudController from '../../services/cloudController'
import cloudSync from '../../services/CloudSync'
import { emit } from '../../services/Controller'
import { Dispatch, State, store } from '../../store'
import { ListKey, detailKey, listState } from '../../models/lists'
import { jobDetailKey, jobsKey } from '../../models/jobs'
import { productKey } from '../../models/products'
import { VALID_JOB_ID_LENGTH, GUIDE_START_DATE, ADMIN_ADDONS_ROUTE, REGEX_SERVICE_ID } from '../../constants'
import { useParams, useRouteMatch } from 'react-router-dom'
import { selectDevice, selectDeviceModelAttributes, selectDeviceService } from '../../selectors/devices'
import { useDispatch, useSelector } from 'react-redux'
import { IconButton, ButtonProps } from '../IconButton'
import { GuideBubble } from '../../components/GuideBubble'
import { Typography } from '@mui/material'
import { selectActiveAccountId } from '../../selectors/accounts'
import { selectJob } from '../../selectors/scripting'
import { isRemoteUI } from '../../helpers/uiHelper'
import { selectNetwork, selectSharedNetwork } from '../../models/networks'

export const RefreshButton: React.FC<ButtonProps> = props => {
  const { t } = useTranslation()
  const dispatch = useDispatch<Dispatch>()
  const accountId = useSelector(selectActiveAccountId)
  const {
    deviceID,
    serviceID: routeServiceID,
    networkID,
    fileID,
    jobID,
    userId,
    partnerId,
  } = useParams<{
    deviceID?: string
    serviceID?: string
    networkID?: string
    fileID?: string
    jobID?: string
    userId?: string
    partnerId?: string
  }>()
  // A service id as the page takes one (DeviceContextWrapper): not a route's action segment (users, share).
  const serviceID = routeServiceID && REGEX_SERVICE_ID.test(routeServiceID) ? routeServiceID : undefined
  const device = useSelector((state: State) => selectDevice(state, undefined, deviceID))
  // The route's service, under the account that lists it.
  const serviceAccountId = useSelector(
    (state: State) => selectDeviceService(state, undefined, deviceID, serviceID)[1]?.accountId
  )
  // The route's network, as its page takes it (DeviceContextWrapper): named, or the shared one the service is in.
  const routeNetwork = useSelector((state: State) =>
    networkID ? selectNetwork(state, networkID) : selectSharedNetwork(state, serviceID)
  )
  // A refresh running: a click stops waiting on it. A list read stalled is no refresh — a click reads it again, and that
  // read replaces it (models/lists).
  // The device list a device page waits on (DeviceContextWrapper): read too where it was never read.
  const remoteUI = useSelector(isRemoteUI)
  const thisId = useSelector((state: State) => state.backend.thisId)
  const listRead = useSelector((state: State) => selectDeviceModelAttributes(state).initialized)
  const listFetching = useSelector((state: State) => selectDeviceModelAttributes(state).fetching)
  const fetching = useSelector((state: State) => (deviceID && state.logs.fetching) || state.ui.fetching)
  const connectionPage = useRouteMatch('/connections')
  const networkPage = useRouteMatch('/networks')
  const logsPage = useRouteMatch(['/logs', '/devices/:deviceID/logs'])
  const devicesPage = useRouteMatch('/devices')
  const addDevicePage = useRouteMatch(['/add', '/onboard'])
  const productsPage = useRouteMatch('/products')
  const accountPage = useRouteMatch('/account')
  const partnerStatsPage = useRouteMatch('/partner-stats')
  const adminUsersPage = useRouteMatch('/admin/users')
  const adminPartnersPage = useRouteMatch('/admin/partners')
  const adminEnterpriseLicensesPage = useRouteMatch('/admin/enterprise-licenses')
  const adminAddonLicensesPage = useRouteMatch<{ productId?: string }>(`${ADMIN_ADDONS_ROUTE}/:productId?`)
  const adminNoticesPage = useRouteMatch('/admin/notices')
  const scriptingPage = useRouteMatch(['/script', '/scripts', '/runs'])
  const runsPage = useRouteMatch<{ fileID?: string }>('/runs/:fileID?')
  const scriptPage = useRouteMatch('/script')
  // A product's page — not the add and select pages, whose segment is no product id (as ProductsRouter routes them).
  const productRoute = useRouteMatch<{ productId: string }>('/products/:productId')?.params.productId
  const productPageId = productRoute && !['add', 'select'].includes(productRoute) ? productRoute : undefined
  // A job's page: its job read too, beside the scripting pages' lists (whose routes match it too).
  const jobPage = useRouteMatch<{ jobID: string }>(['/runs/job/:jobID', '/script/:fileID/:jobID'])
  const pageJobID = jobPage?.params.jobID
  const pageJob = useSelector((state: State) => (pageJobID ? selectJob(state, undefined, pageJobID) : undefined))
  // The route's service read again, as the page reads it: into the cache like any read (models/itemCache).
  const serviceRead = () =>
    serviceID
      ? dispatch.devices.fetchSingleFull({
          id: serviceID,
          accountId: serviceAccountId || accountId,
          isService: true,
          hidden: true,
          fresh: true,
        })
      : undefined
  // A service route's cloud network, read afresh: the page waits on that read (DeviceContextWrapper).
  const networkRead = () =>
    serviceID && routeNetwork?.cloud ? dispatch.networks.fetchSingle({ network: routeNetwork, fresh: true }) : undefined
  // The route's own read, as its page makes it (DeviceContextWrapper): the device's — not in Remote UI on this device —
  // else the service's; read afresh, the one out let go of.
  // A Remote UI route with no service (its device's details) reads the device.
  const readsDevice = !!deviceID && (!(remoteUI && thisId) || !serviceID)
  const routeRead = () =>
    readsDevice
      ? dispatch.devices.fetchSingleFull({
          id: deviceID!,
          accountId: device?.accountId || accountId,
          hidden: true,
          fresh: true,
        })
      : serviceRead()
  // The account's device list where it blocks a route's page (DeviceContextWrapper waits on it): never read, or a read
  // of it out — read again whole, the one out let go of.
  const blockingList = () =>
    (deviceID || serviceID) && (!listRead || listFetching)
      ? dispatch.devices.fetchList({ accountId, whole: true })
      : undefined

  // The /admin section is deliberately English-only, so its titles below stay
  // untranslated - see the admin pages, none of which use useTranslation.
  let title = t('refreshButton.application', 'Refresh application')
  let methods: Methods = []

  // connection pages
  if (connectionPage) {
    title = t('refreshButton.connections', 'Refresh connections')
    // The route's shared cloud network too, read afresh — a service's page under it waits on that read — and the service.
    methods.push(() => Promise.all([dispatch.connections.fetch(), networkRead(), serviceRead(), blockingList()]))

    // network pages
  } else if (networkPage) {
    title = t('refreshButton.networks', 'Refresh networks')
    // The route's cloud network too, read afresh — a service's page under it waits on that read — and the service.
    methods.push(() =>
      Promise.all([dispatch.networks.fetchAll(accountId), networkRead(), serviceRead(), blockingList()])
    )

    // a job's page
  } else if (pageJobID && pageJobID.length >= VALID_JOB_ID_LENGTH) {
    title = t('refreshButton.script', 'Refresh script')
    // Its file named by the route, or by the job held; the account's files where neither names it.
    const scriptFileID = fileID || pageJob?.file?.id
    methods.push(() =>
      Promise.all([
        scriptFileID
          ? dispatch.files.fetchSingle({ fileId: scriptFileID, accountId, fresh: true })
          : dispatch.files.fetch(accountId),
        dispatch.jobs.fetchSingle({ jobId: pageJobID, accountId, fresh: true }),
        dispatch.jobs.fetch({ fileID: fileID || undefined, accountId }),
      ])
    )

    // scripting pages — not a script's own page (below), which a script route matches too
  } else if (scriptingPage && !(scriptPage && fileID)) {
    title = t('refreshButton.scripts', 'Refresh scripts')
    methods.push(() => dispatch.files.fetch(accountId))
    const runsFileID = runsPage?.params.fileID
    methods.push(async () => await dispatch.jobs.fetch({ fileID: runsFileID, accountId }))

    // script pages
  } else if (scriptPage) {
    title = t('refreshButton.script', 'Refresh script')
    if (fileID) methods.push(async () => await dispatch.files.fetchSingle({ fileId: fileID, accountId, fresh: true }))
    if (jobID && jobID.length >= VALID_JOB_ID_LENGTH)
      methods.push(async () => await dispatch.jobs.fetchSingle({ jobId: jobID, accountId, fresh: true }))
    // Its latest run (no run named): the script's runs read again as a list — a run deleted since goes.
    else if (fileID) methods.push(async () => await dispatch.jobs.fetch({ fileID, accountId }))

    // log pages
  } else if (logsPage) {
    title = device
      ? t('refreshButton.deviceLogs', { name: device.name, defaultValue: 'Refresh {{name}} logs' })
      : t('refreshButton.logs', 'Refresh logs')
    methods.push(async () => {
      // The route's device, held or not yet: its page reads it by its id (models/itemCache).
      const id = device?.id || deviceID
      if (id)
        await dispatch.devices.fetchSingleFull({
          id,
          accountId: device?.accountId || accountId,
          hidden: true,
          fresh: true,
        })
      await dispatch.logs.set({ after: undefined, maxDate: undefined })
      await dispatch.logs.fetch({ deviceId: id, accountId })
    })

    // device pages, and the add device pages and sub pages - those carry no
    // deviceID, so they take the list branch and a newly registered device shows
    // up without leaving the add flow
  } else if (devicesPage || addDevicePage) {
    title = device
      ? t('refreshButton.device', { name: device.name, defaultValue: 'Refresh {{name}}' })
      : t('refreshButton.devices', 'Refresh devices')
    methods.push(async () => {
      if (deviceID || serviceID) {
        await Promise.all([routeRead(), blockingList()])
      } else {
        await dispatch.devices.fetchList({ accountId })
      }
    })

    // products pages
  } else if (productsPage) {
    title = t('refreshButton.products', 'Refresh products')
    // A product's page too: it may be beyond the list's first page.
    methods.push(() =>
      Promise.all([
        dispatch.products.fetch(accountId),
        productPageId ? dispatch.products.fetchSingle({ id: productPageId, accountId, fresh: true }) : undefined,
      ])
    )

    // account section (any /account/* page) — refresh the connected apps the section owns
  } else if (accountPage) {
    title = t('refreshButton.account', 'Refresh account')
    methods.push(dispatch.agents.fetch)

    // partner stats pages
  } else if (partnerStatsPage) {
    title = t('refreshButton.partnerStats', 'Refresh partner stats')
    methods.push(() => dispatch.partnerStats.fetch(accountId))

    // admin users pages
  } else if (adminUsersPage) {
    title = userId ? 'Refresh user' : 'Refresh users'
    methods.push(async () => await dispatch.adminUsers.fetch(undefined))
    if (userId)
      methods.push(async () => {
        await dispatch.adminUsers.fetchUserDetail({ userId, force: true })
      })

    // admin partners pages
  } else if (adminPartnersPage) {
    title = partnerId ? 'Refresh partner' : 'Refresh partners'
    methods.push(async () => await dispatch.adminPartners.fetch())
    if (partnerId)
      methods.push(async () => {
        await dispatch.adminPartners.invalidatePartnerDetail(partnerId)
        await dispatch.adminPartners.fetchPartnerDetail(partnerId)
      })

    // admin enterprise licenses pages
  } else if (adminEnterpriseLicensesPage) {
    title = 'Refresh enterprise customers'
    methods.push(async () => await dispatch.adminEnterpriseLicenses.fetch())

    // admin add-on licenses page
  } else if (adminAddonLicensesPage) {
    title = 'Refresh add-on licenses'
    // One call: the catalogue, the selection re-checked against it, then the list
    methods.push(async () => await dispatch.adminAddonLicenses.refresh(adminAddonLicensesPage.params.productId))

    // admin notices pages
  } else if (adminNoticesPage) {
    title = 'Refresh notices'
    methods.push(async () => await dispatch.adminNotices.fetch())
  }

  // The reads a Refresh of this route starts (the lists' keys, models/lists).
  const routeReads = (): ListKey[] =>
    [
      (devicesPage || addDevicePage || deviceID || serviceID) && { list: 'devices', key: accountId },
      readsDevice && deviceID && { list: 'detail', key: detailKey(device?.accountId || accountId, deviceID) },
      serviceID && { list: 'detail', key: detailKey(serviceAccountId || accountId, serviceID) },
      routeNetwork?.cloud && { list: 'detail', key: detailKey(routeNetwork.accountId, routeNetwork.id) },
      (pageJobID || jobID) && { list: 'jobs', key: jobDetailKey(accountId, (pageJobID || jobID)!) },
      fileID && { list: 'files', key: detailKey(accountId, `file:${fileID}`) },
      // A script's own runs list, and the runs list a scripting page shows.
      fileID && { list: 'jobs', key: jobsKey(accountId, fileID) },
      scriptingPage && { list: 'jobs', key: jobsKey(accountId, runsPage?.params.fileID) },
      productPageId && { list: 'products', key: productKey(accountId, productPageId) },
    ].filter(Boolean) as ListKey[]

  const refresh = async () => {
    if (fetching) {
      await cloudSync.cancel()
      // Stopped: the reads it started that are still out let go of too — the page stops waiting on them, and their late
      // answers land nowhere (models/lists).
      const now = store.getState()
      for (const target of routeReads())
        if (listState(now, target.list, target.key).loading) {
          dispatch.lists.supersede(target)
          // A list's replacement stopped: what it holds is no longer the list as asked for — read again before paged.
          if (target.list !== 'detail') dispatch.lists.expire({ list: target.list, keys: [target.key] })
        }
      return
    }
    // At once, every one: a Refresh stopped has no read queued behind another to start later over a newer one's.
    await cloudSync.call(methods, true)
    await cloudSync.core(!methods.length)
    dispatch.devices.expire()
    cloudController.ping()
    network.connect()
    emit('refresh')
  }

  return (
    <GuideBubble
      highlight
      queueAfter="addDevice"
      guide="refresh"
      placement="bottom"
      startDate={GUIDE_START_DATE}
      added={GUIDE_START_DATE}
      instructions={
        <>
          <Typography variant="h3" gutterBottom>
            <b>{t('refreshButton.guideTitle', 'Refresh the application')}</b>
          </Typography>
          <Typography variant="body2" gutterBottom>
            {t(
              'refreshButton.guideBody',
              'Device state will update automatically while your system is on and the app is running.'
            )}
          </Typography>
        </>
      }
    >
      <IconButton
        {...props}
        fixedWidth
        icon="sync"
        placement="bottom"
        color={fetching ? 'gray' : props.color}
        title={title}
        spin={fetching}
        onClick={refresh}
      />
    </GuideBubble>
  )
}
