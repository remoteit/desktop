import React from 'react'
import { useTranslation } from 'react-i18next'
import network from '../../services/Network'
import cloudController from '../../services/cloudController'
import cloudSync from '../../services/CloudSync'
import { emit } from '../../services/Controller'
import { Dispatch, State } from '../../store'
import { VALID_JOB_ID_LENGTH, GUIDE_START_DATE, ADMIN_ADDONS_ROUTE, REGEX_SERVICE_ID } from '../../constants'
import { useParams, useRouteMatch } from 'react-router-dom'
import { selectDeviceModelAttributes, selectDevice, selectDeviceService } from '../../selectors/devices'
import { selectNetwork, selectSharedNetwork } from '../../models/networks'
import { shallowEqual, useDispatch, useSelector } from 'react-redux'
import { detailKey, listState } from '../../models/lists'
import { IconButton, ButtonProps } from '../IconButton'
import { GuideBubble } from '../../components/GuideBubble'
import { Typography } from '@mui/material'
import { selectActiveAccountId } from '../../selectors/accounts'
import { selectJob } from '../../selectors/scripting'
import { jobDetailKey } from '../../models/jobs'
import { isRemoteUI } from '../../helpers/uiHelper'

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
  const listRead = useSelector((state: State) => selectDeviceModelAttributes(state).initialized)
  const remoteUI = useSelector(isRemoteUI)
  const thisId = useSelector((state: State) => state.backend.thisId)
  const listFetching = useSelector((state: State) => selectDeviceModelAttributes(state).fetching)
  // A service route's own read, as the page makes it (DeviceContextWrapper): its cloud network's, or its device's under
  // the account that lists it.
  const routeDevice = useSelector((state: State) => selectDeviceService(state, undefined, deviceID, serviceID)[1])
  const routeNetwork = useSelector((state: State) =>
    networkID ? selectNetwork(state, networkID) : selectSharedNetwork(state, serviceID)
  )
  const networkRead = useSelector(
    (state: State) =>
      routeNetwork?.cloud ? listState(state, 'detail', detailKey(routeNetwork.accountId, routeNetwork.id)) : undefined,
    shallowEqual
  )
  const serviceRead = useSelector(
    (state: State) =>
      serviceID
        ? listState(state, 'detail', detailKey(routeDevice?.accountId || selectActiveAccountId(state), serviceID))
        : undefined,
    shallowEqual
  )
  // The device list a route's own read waits on (DeviceContextWrapper), where never read or being read: read again whole.
  const blockingList = () =>
    !listRead || listFetching ? dispatch.devices.fetchList({ accountId, whole: true }) : undefined
  const routeRead = async () => {
    if (!serviceID) return
    // As the page reads it: the service where its read is out; else the network while it is not loaded — or while its
    // read is out, or let go of — then the service.
    const network =
      routeNetwork?.cloud &&
      !(deviceID && !(remoteUI && thisId)) &&
      !serviceRead?.loading &&
      (!routeNetwork.loaded || networkRead?.loading || networkRead?.stale)
    if (network && routeNetwork) return dispatch.networks.fetchSingle({ network: routeNetwork })
    await dispatch.devices.fetchSingleFull({
      id: serviceID,
      accountId: routeDevice?.accountId || accountId,
      isService: true,
      hidden: true,
    })
  }
  const fetching = useSelector(
    (state: State) =>
      selectDeviceModelAttributes(state).fetching || (deviceID && state.logs.fetching) || state.ui.fetching
  )
  const connectionPage = useRouteMatch('/connections')
  const networkPage = useRouteMatch('/networks')
  const logsPage = useRouteMatch(['/logs', '/devices/:deviceID/logs'])
  const devicesPage = useRouteMatch('/devices')
  const addDevicePage = useRouteMatch(['/add', '/onboard'])
  const productsPage = useRouteMatch('/products')
  // A product's page — not the add and select pages, whose segment is no product id (as ProductsRouter routes them).
  const productRoute = useRouteMatch<{ productId: string }>('/products/:productId')?.params.productId
  const productPageId = productRoute && !['add', 'select'].includes(productRoute) ? productRoute : undefined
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
  // A job's page: its job read outright, before the scripting pages' lists (whose routes match it too).
  const jobPage = useRouteMatch<{ jobID: string }>(['/runs/job/:jobID', '/script/:fileID/:jobID'])
  const pageJobID = jobPage?.params.jobID
  const pageJob = useSelector((state: State) => (pageJobID ? selectJob(state, undefined, pageJobID) : undefined))

  // The /admin section is deliberately English-only, so its titles below stay
  // untranslated - see the admin pages, none of which use useTranslation.
  let title = t('refreshButton.application', 'Refresh application')
  // The refresh this button began last: its steps ask it whether they still go on.
  const owner = React.useRef<() => boolean>(() => true)
  let methods: Methods = []
  // Whether this page's reads go through the one loader (models/lists), each replacing the one before.
  const replacesReads = !!(
    connectionPage ||
    networkPage ||
    scriptingPage ||
    scriptPage ||
    logsPage ||
    devicesPage ||
    addDevicePage ||
    productsPage ||
    partnerStatsPage
  )

  // connection pages
  if (connectionPage) {
    title = t('refreshButton.connections', 'Refresh connections')
    // The route's service too, at once beside the list: the page waits on its own read, replaced here.
    methods.push(() => Promise.all([dispatch.connections.fetch(), routeRead(), serviceID ? blockingList() : undefined]))

    // network pages
  } else if (networkPage) {
    title = t('refreshButton.networks', 'Refresh networks')
    // The route's network or service too, at once beside the list: the page waits on its own read, replaced here.
    methods.push(() =>
      Promise.all([dispatch.networks.fetchAll(accountId), routeRead(), serviceID ? blockingList() : undefined])
    )

    // a job's page
  } else if (pageJobID && pageJobID.length >= VALID_JOB_ID_LENGTH) {
    title = t('refreshButton.script', 'Refresh script')
    // At once: the job the page waits on is never held behind the script's read — its file named by the route, or by
    // the job held; the account's files where neither names it.
    const scriptFileID = fileID || pageJob?.file?.id
    // The page's own read of its script's runs, out, let go of too: the job read outright answers for it.
    if (scriptFileID)
      methods.push(async () => dispatch.lists.supersede({ list: 'jobs', key: jobDetailKey(accountId, scriptFileID) }))
    methods.push(() =>
      Promise.all([
        scriptFileID
          ? dispatch.files.fetchSingle({ fileId: scriptFileID, accountId })
          : dispatch.files.fetch(accountId),
        dispatch.jobs.fetchSingle({ jobId: pageJobID, accountId, replace: true }),
        // The runs list shown beside it, read again too, never holding the job up.
        dispatch.jobs.fetch({ fileID: fileID || undefined, accountId }),
      ])
    )

    // scripting pages
  } else if (scriptingPage) {
    title = t('refreshButton.scripts', 'Refresh scripts')
    methods.push(() => dispatch.files.fetch(accountId))
    const runsFileID = runsPage?.params.fileID
    methods.push(async () => await dispatch.jobs.fetch({ fileID: runsFileID, accountId }))

    // script pages
  } else if (scriptPage) {
    title = t('refreshButton.script', 'Refresh script')
    if (fileID) methods.push(async () => await dispatch.files.fetchSingle({ fileId: fileID, accountId }))
    if (jobID && jobID.length >= VALID_JOB_ID_LENGTH)
      methods.push(async () => await dispatch.jobs.fetchSingle({ jobId: jobID, accountId, replace: true }))
    else if (fileID) methods.push(async () => await dispatch.jobs.fetchByFileIds({ fileIds: [fileID], accountId }))

    // log pages
  } else if (logsPage) {
    title = device
      ? t('refreshButton.deviceLogs', { name: device.name, defaultValue: 'Refresh {{name}} logs' })
      : t('refreshButton.logs', 'Refresh logs')
    methods.push(async () => {
      // A step of the refresh started last only: one replaced while its device was read goes no further.
      const own = owner.current
      // The route's device, read before its row is held: the same detail read the page waits on, replaced.
      const id = device?.id || deviceID
      if (id) await dispatch.devices.fetchSingleFull({ id, accountId: device?.accountId || accountId, hidden: true })
      if (!own()) return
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
      // The device of the route, read before its row is: the same detail read the page waits on, replaced.
      // In Remote UI on this device, the page reads the service, not the device (DeviceContextWrapper).
      if (deviceID && remoteUI && thisId && serviceID) {
        await Promise.all([routeRead(), blockingList()])
      } else if (device || deviceID) {
        // The list too where it was never read, or is being read (stalled, perhaps): the page waits on it, and a device
        // not found resolves only by it — its read out replaced by one of every page it had.
        // Both at once: the device's own read is never held behind a stalled list.
        await Promise.all([
          !listRead || listFetching ? dispatch.devices.fetchList({ accountId, whole: true }) : undefined,
          dispatch.devices.fetchSingleFull({
            id: device?.id || deviceID!,
            accountId: device?.accountId || accountId,
            // As the page reads it: out of the list until the list's own read has it.
            hidden: true,
          }),
        ])
      } else {
        await dispatch.devices.fetchList({ accountId })
      }
    })

    // products pages
  } else if (productsPage) {
    title = t('refreshButton.products', 'Refresh products')
    // A product's page: its own read replaced too, beside the list — it may be beyond the list's first page.
    methods.push(() =>
      Promise.all([
        dispatch.products.fetch(accountId),
        productPageId ? dispatch.products.fetchSingle({ id: productPageId, accountId, replace: true }) : undefined,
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

  const refresh = async () => {
    // Clicked while reading: read again now. Each read replacing a list lets go of the one before it, through the one
    // loader (models/lists) — no answer of it lands — so a stalled refresh is retried. The refresh it replaces starts
    // nothing more: none of its later steps, nor the end that would clear the newer one's spinner.
    // Clicked while a refresh runs, on a page whose reads let go of those they replace: read again; elsewhere, only
    // stopped waiting — an older answer there could land over the newer.
    if (cloudSync.refreshing()) {
      await cloudSync.cancel()
      // Stopped: the refresh running goes no further, and the next click starts anew.
      if (!replacesReads) return cloudSync.stop()
    }
    // Kept by the sync itself, so a refresh begun from a button mounted since replaces this one too.
    const own = cloudSync.begin()
    owner.current = own
    try {
      await run(own)
    } finally {
      cloudSync.end(own)
    }
  }

  const run = async (own: () => boolean) => {
    await dispatch.ui.set({ fetching: true })
    await cloudSync.call(
      methods.map(method => async () => own() ? method() : undefined),
      false,
      false
    )
    if (!own()) return
    await cloudSync.core(false, false, own)
    // Only the refresh still wanted ends the spinner, and goes on.
    if (!own()) return
    await dispatch.ui.set({ fetching: false })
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
