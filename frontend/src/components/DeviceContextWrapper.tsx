import React, { useEffect, useRef } from 'react'
import { selectDeviceService } from '../selectors/devices'
import { DeviceContext } from '../services/Context'
import { selectNetwork } from '../models/networks'
import { REGEX_FIRST_PATH, REGEX_SERVICE_ID } from '../constants'
import { useLocation, useParams } from 'react-router-dom'
import { shallowEqual, useDispatch, useSelector } from 'react-redux'
import { ListView, detailKey, listState } from '../models/lists'
import { State, Dispatch } from '../store'
import { selectSharedNetwork } from '../models/networks'
import { selectConnection } from '../selectors/connections'
import { selectDeviceModelAttributes } from '../selectors/devices'
import { isRemoteUI } from '../helpers/uiHelper'
import { selectActiveAccountId } from '../selectors/accounts'

export const DeviceContextWrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  let { deviceID, serviceID, networkID } = useParams<{ deviceID?: string; serviceID?: string; networkID?: string }>()
  if (!deviceID || !REGEX_SERVICE_ID.test(deviceID)) deviceID = undefined
  if (!serviceID || !REGEX_SERVICE_ID.test(serviceID)) serviceID = undefined

  const [service, device] = useSelector((state: State) => selectDeviceService(state, undefined, deviceID, serviceID))
  const user = useSelector((state: State) => state.user)
  const network = useSelector((state: State) =>
    networkID ? selectNetwork(state, networkID) : selectSharedNetwork(state, serviceID)
  )
  const connection = useSelector((state: State) => selectConnection(state, service))
  const connections = useSelector((state: State) => state.connections.all).filter(c => c.deviceID === deviceID)
  const remoteUI = useSelector(isRemoteUI)
  const thisId = useSelector((state: State) => state.backend.thisId)
  const { fetching, initialized } = useSelector(selectDeviceModelAttributes)

  const dispatch = useDispatch<Dispatch>()

  const activeAccountId = useSelector(selectActiveAccountId)
  const location = useLocation()
  const instance: IInstance | undefined = network || device
  // Read in the account it is listed in, else the one in use. Each read this page makes — the device's or service's,
  // and a cloud network's — has its own detail state (models/lists): out now, or let go of (voided by a forgetting or a
  // let-in, under whichever account) and so read again here.
  const accountId = device?.accountId || activeAccountId
  // What this route reads, as the effect below reads it: the device — but not in Remote UI on this device — else the
  // service, or its cloud network.
  const readsDevice = !!deviceID && !(remoteUI && thisId)
  const ownId = readsDevice ? deviceID : serviceID
  const own = useSelector(
    (state: State) => (ownId ? listState(state, 'detail', detailKey(accountId, ownId)) : undefined),
    shallowEqual
  )
  // A cloud network's read only where this route reads it: a service's page under it, not a device's.
  const readsNetwork = !readsDevice && !!serviceID && !!network?.cloud
  const ofNetwork = useSelector(
    (state: State) =>
      readsNetwork && network ? listState(state, 'detail', detailKey(network.accountId, network.id)) : undefined,
    shallowEqual
  )

  const waiting = fetching || !initialized || !!own?.loading || !!ofNetwork?.loading
  // Ready as what this route reads is: a device route never waits on a network it does not read, nor a service route on
  // one that is no cloud network (the built-in one a link to a network gone falls back to).
  const ready = readsDevice ? device?.loaded : readsNetwork ? instance?.loaded && device?.loaded : device?.loaded
  // Each read let go of is read again once: one failing stays stale, read again when next let go of — never in a loop.
  const tried = useRef(new Set<string>())
  // Let go of: stale — or, never read fresh this run (shown from storage), a read of it voided while out.
  const letGo = (read?: ListView) => !!read && (read.stale || (read.voids > 0 && !read.loaded))
  const ownTry = letGo(own) ? `own ${accountId}/${ownId} ${own!.voids}` : ''
  const networkTry = letGo(ofNetwork) ? `network ${network?.accountId}/${network?.id} ${ofNetwork!.voids}` : ''
  const ownStale = !!ownTry && !tried.current.has(ownTry)
  const networkStale = !!networkTry && !tried.current.has(networkTry)

  useEffect(() => {
    if ((ready && !ownStale && !networkStale) || waiting) return

    // Away from the page only where nothing of it could be shown: one read again in the background stays.
    const initial = !ready
    if (readsDevice && deviceID) {
      console.log('LOADING DEVICE DATA', deviceID)
      const redirect = initial ? '/devices' : undefined
      if (ownStale) tried.current.add(ownTry)
      dispatch.devices.fetchSingleFull({ id: deviceID, hidden: true, redirect, accountId })
    } else if (serviceID) {
      const redirect = initial ? location.pathname.match(REGEX_FIRST_PATH)?.[0] : undefined
      // Once each time: a read of it answering nothing (a miss not confirmed) is read again when let go of, or by Refresh —
      // never in a loop.
      const firstTry = `network-first ${network?.accountId}/${network?.id} ${ofNetwork?.voids || 0}`
      if (network && network.cloud && (!network.loaded || networkStale)) {
        if (!networkStale && tried.current.has(firstTry)) return
        if (networkStale) tried.current.add(networkTry)
        else tried.current.add(firstTry)
        console.log('LOADING NETWORK DATA', network, redirect)
        dispatch.networks.fetchSingle({ network, redirect })
      } else {
        console.log('LOADING SERVICE DATA', serviceID, redirect)
        if (ownStale) tried.current.add(ownTry)
        dispatch.devices.fetchSingleFull({ id: serviceID, hidden: true, redirect, isService: true, accountId })
      }
    }
  }, [deviceID, serviceID, waiting, thisId, instance?.loaded, device?.loaded, ready, ownStale, networkStale])

  return (
    <DeviceContext.Provider value={{ user, service, device, network, instance, connection, connections, waiting }}>
      {children}
    </DeviceContext.Provider>
  )
}
