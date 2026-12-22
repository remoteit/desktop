import React, { useEffect, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch, useSelector } from 'react-redux'
import { Dispatch, State } from '../store'
import browser, { openServiceURL } from '../services/browser'
import { Endpoint, graphQLCreateEndpoint, graphQLServiceEndpoints } from '../services/graphQLProxy'
import { UNSUPPORTED } from '../services/graphQLDaemon'
import { ComboButton } from '../buttons/ComboButton'
import { ErrorButton } from '../buttons/ErrorButton'
import { ConnectRoute, ConnectRouteVariant } from './ConnectRoute'

type Props = {
  variant: ConnectRouteVariant
  device?: IDevice
  service: IService
  connection: IConnection
  permissions?: IPermission[]
  reverseProxy: boolean // a web service: its connection's address is open to anyone with it
  signedInAddresses: boolean // the API makes public addresses that ask visitors to sign in
  showError?: boolean
  onToggleError?: () => void
}

// The person's own: a temporary web address that asks everyone to sign in, made once and opened again after that.
export const signedInAddress = (endpoints: Endpoint[]) =>
  endpoints.find(endpoint => endpoint.kind === 'https' && endpoint.access === 'signed-in' && !endpoint.webAddress)

// Each service's signed-in address being found or made, while it is. Kept beside the page, which is remounted for each
// service (buttons/ServiceConnectButton): gone to another and back, a second click while one is out would make a
// second address and open a second tab.
const opening = new Map<string, Promise<string | undefined | typeof UNSUPPORTED>>()
const watching = new Set<() => void>()
const changed = () => watching.forEach(watch => watch())
const watch = (listener: () => void) => {
  watching.add(listener)
  return () => {
    watching.delete(listener)
  }
}

const findOrMake = async (deviceId: string, serviceId: string) => {
  const listed = await graphQLServiceEndpoints(deviceId, serviceId)
  if (listed === UNSUPPORTED) return UNSUPPORTED
  const url = Array.isArray(listed) ? signedInAddress(listed)?.url : undefined
  if (url) return url
  const created = await graphQLCreateEndpoint(serviceId, { kind: 'https', access: 'signed-in', lifetime: 'temporary' })
  return created === 'ERROR' ? undefined : (created?.data?.data?.createEndpoint?.url as string | undefined)
}

const openSignedInAddress = (deviceId: string, serviceId: string) => {
  const out = findOrMake(deviceId, serviceId).finally(() => {
    opening.delete(serviceId)
    changed()
  })
  opening.set(serviceId, out)
  changed()
  return out
}

export const usesBackendConnection = (connection: IConnection) => browser.hasBackend && !connection.public

/** Connecting through a public address. A web service from a browser opens at a public address that asks visitors to
 *  sign in. Otherwise the connection's own address, which anyone with it can open while it is on for a web service:
 *  asked about first, as it is wherever it is started (components/PublicAddressConfirm), and only then made. */
export const PublicAddressConnect: React.FC<Props> = ({
  variant,
  device,
  service,
  connection,
  permissions,
  reverseProxy,
  signedInAddresses,
  showError,
  onToggleError,
}) => {
  const { t } = useTranslation()
  const dispatch = useDispatch<Dispatch>()
  const busy = useSyncExternalStore(watch, () => opening.has(service.id))
  const [failed, setFailed] = useState(false)
  const [address, setAddress] = useState<string>()
  const [unsupported, setUnsupported] = useState(false)
  const label = t('publicConnect.label', 'Connect through a public address')
  // Shown and copied only while the person may connect to the service: one made before access was lost is not theirs.
  const mayConnect = !!permissions?.includes('CONNECT')

  const viaSignedIn =
    reverseProxy && signedInAddresses && !unsupported && !browser.hasBackend && !!device && !connection.enabled

  // A connection asked for on arrival at the page is Connect's to take up (buttons/ConnectButton). There is no Connect
  // for an address that asks visitors to sign in, where no tab opens without a click, nor for a peer-to-peer service
  // in a browser (buttons/ComboButton): the page shows what there is, and the request is not left to connect on a
  // later visit.
  const arrived = useSelector((state: State) => state.ui.autoConnect === service.id)
  const noConnect = viaSignedIn || (service.attributes.route === 'p2p' && !browser.hasBackend)
  useEffect(() => {
    if (noConnect && arrived) dispatch.ui.set({ autoConnect: undefined })
  }, [noConnect, arrived])

  // What was found or made: shown here, the tab asked for given it. A page come back to while it is out is told it too.
  const took = (url: string | undefined | typeof UNSUPPORTED) => {
    if (url === UNSUPPORTED) setUnsupported(true)
    else if (!url) setFailed(true)
    else setAddress(url)
  }
  useEffect(() => {
    let shown = true
    opening.get(service.id)?.then(url => shown && took(url))
    return () => {
      shown = false
    }
  }, [])

  const openSignedIn = async () => {
    if (!device || opening.has(service.id)) return
    setFailed(false)
    // Reserved on the click: the popup blocker allows no tab opened after the requests.
    const tab = browser.isNative ? null : window.open('', '_blank')
    const url = await openSignedInAddress(device.id, service.id)
    took(url)
    if (url === UNSUPPORTED || !url) tab?.close()
    else if (tab) {
      tab.opener = null
      tab.location.href = url
    } else openServiceURL(url)
  }

  if (viaSignedIn)
    return (
      <ConnectRoute
        variant={variant}
        icon="globe"
        label={variant === 'primary' ? t('connectRoute.openBrowser', 'Open in browser') : label}
        how={
          variant === 'primary'
            ? t('publicConnect.signedInHow', 'Through a public address. Visitors sign in with Remote.It.')
            : t('publicConnect.signedInLine', 'Opens in a new tab. Visitors sign in with Remote.It.')
        }
        address={mayConnect ? address : undefined}
        onClick={openSignedIn}
        loading={busy}
        disabled={!mayConnect}
        error={failed && t('publicConnect.failed', "Couldn't create a public address. Try again.")}
      />
    )

  const isPublic = !usesBackendConnection(connection)
  const how = !isPublic
    ? t('publicConnect.desktopHow', 'Starts a connection from this computer.')
    : reverseProxy
    ? t('publicConnect.openLine', 'Anyone with the address can open it while it is on.')
    : t('publicConnect.latchLine', 'Only the first device to connect can use it.')

  return (
    <ConnectRoute
      variant={variant}
      icon={isPublic ? 'cloud' : 'laptop'}
      label={isPublic ? label : t('publicConnect.desktopLabel', 'Connect from this computer')}
      how={
        variant === 'primary' && isPublic ? `${t('publicConnect.through', 'Through a public address.')} ${how}` : how
      }
      button={
        <>
          {variant === 'primary' && onToggleError && (
            <ErrorButton connection={connection} onClick={onToggleError} visible={!!showError} />
          )}
          <ComboButton
            size={variant === 'primary' ? 'large' : 'small'}
            iconType="solid"
            service={service}
            connection={connection}
            permissions={permissions}
            fullWidth={variant === 'primary'}
            arrival
          />
        </>
      }
    />
  )
}
