import React, { useState, useContext, useEffect } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { useTranslation } from 'react-i18next'
import { Box, Collapse, List, Skeleton, Typography } from '@mui/material'
import { Dispatch, State } from '../store'
import { clearConnectionError } from '../helpers/connectionHelper'
import { ConnectRouteKind, chooseRoutes } from '../helpers/connectRoutes'
import { GUIDE_START_DATE } from '../constants'
import { ConnectionErrorMessage } from '../components/ConnectionErrorMessage'
import { DeviceContext } from '../services/Context'
import { GuideBubble } from '../components/GuideBubble'
import { DesktopUI } from '../components/DesktopUI'
import { Gutters } from '../components/Gutters'
import { LocalSubnetConnect } from '../components/LocalSubnetConnect'
import { opensTerminal } from '../helpers/sshHelper'
import { useLocalSignIn, useSubnetReach } from '../hooks/useLocalSubnetName'
import { LocalSignInNotice } from '../components/LocalSignInNotice'
import { BrowserGatewayConnect } from '../components/BrowserGatewayConnect'
import { WebAddressConnect, WebAddressUnchecked } from '../components/WebAddressConnect'
import { useWebAddress, useWebTarget } from '../hooks/useWebAddress'
import { useWaited } from '../hooks/useWaited'
import { WEB_ADDRESS_WAIT_MS } from '../services/webAddress'
import { AppTerminalOption } from '../components/AppTerminal'
import { useServiceApp } from '../hooks/useDeviceApps'
import { useApplication } from '../hooks/useApplication'
import { useDeviceSessionInfo } from '../hooks/useDeviceSessionInfo'
import { useDeviceSessions } from '../hooks/useDeviceSessions'
import { LocalPortConnect } from '../components/LocalPortConnect'
import { LocalPortsListed } from '../components/LocalPortsListed'
import { PublicAddressConnect, usesBackendConnection } from '../components/PublicAddressConnect'
import { ConnectRoute, ConnectRouteVariant } from '../components/ConnectRoute'
import { useLocalPort } from '../hooks/useLocalPort'
import { wantsHttps } from '../services/localPorts'
import { defaultHttpOnName } from '../services/graphQLDetectedScheme'
import { isReverseProxy } from '../models/applicationTypes'

export const ServiceConnectButton: React.FC = () => {
  const { t } = useTranslation()
  const { device, service, connection, instance } = useContext(DeviceContext)
  const dispatch = useDispatch<Dispatch>()
  const autoConnect = useSelector((state: State) => state.ui.autoConnect)
  const [showError, setShowError] = useState<boolean>(true)
  const reverseProxy = useSelector((state: State) => isReverseProxy(state, service?.typeID))
  const deviceSessions = useDeviceSessions()
  const info = useDeviceSessionInfo(deviceSessions ? device?.id : undefined)
  const publicDisabled = !!service && info?.publicProxy?.[service.id] === false
  const reach = useSubnetReach(device?.id, service?.id)
  const local = reach.local
  // A service's own name's port goes with that name alone: the one this machine answered may be its device's (a daemon
  // without service names, through the portal's probe), reached at the service's own port.
  const namePort = local && local.name !== reach.name ? undefined : reach.port
  const defaultHttp = defaultHttpOnName(service, device)
  const web = useApplication(service, connection).web
  const ssh = service?.typeID === 28
  const serving = useServiceApp(device, service)
  const byCertificate = opensTerminal(serving.app, serving.appService)
  const named = reach.checked && !!reach.name
  const localPort = useLocalPort(service?.id, device?.id)
  const [portAsked, setPortAsked] = useState(false)
  useEffect(() => {
    if (localPort.local && !localPort.local.open && !localPort.busy) setPortAsked(false)
  }, [localPort.local?.open, localPort.busy])
  const portChosen = localPort.offered && (portAsked || !!localPort.local?.open)
  // A web service is opened at its web address where the new proxies are enabled (services/webAddress): what leads where
  // no agent here reaches it, and what the proxy is where one does. Whether one does is waited on before it leads, but not
  // for good; where it could not be checked, that is said in place of a public address.
  const webTarget = useWebTarget(service, connection)
  const checked = useWebAddress(webTarget)
  const webAddress = !publicDisabled && checked === true
  const noName = !reach.name && (info?.subnetName === null || (!!service && info?.services?.[service.id] === null))
  const unanswered = useWaited(webAddress && !reach.checked, WEB_ADDRESS_WAIT_MS)

  const routes = chooseRoutes({
    address: !!local,
    terminal: named && ssh,
    localPort: localPort.offered,
    localPortChosen: portChosen,
    publicDisabled,
    backendConnection: usesBackendConnection(connection),
    publicActive: !!connection.enabled || !!connection.connecting,
    web: webAddress ? 'address' : checked === 'UNCHECKED' ? 'unchecked' : checked === undefined ? 'pending' : undefined,
  })
  // The app's own terminal while it runs is the terminal route; otherwise what the app is doing, and turning it on.
  const appOption = byCertificate && (!named || serving.app?.state !== 'running')
  const checking =
    routes.primary === 'checking' ||
    (!reach.checked && (!!reach.name || webAddress) && !unanswered && !connection.enabled && !portChosen)
  // Nothing connects from here then: what was asked for on arrival at the page is what it shows, and a Connect among the
  // other ways does not take it up meanwhile.
  const arrived = !!autoConnect && autoConnect === service?.id
  const noConnect = !checking && routes.primary !== 'public'
  const others = arrived && noConnect ? routes.others.filter(kind => kind !== 'public') : routes.others
  const byAddress = routes.primary === 'address' || routes.primary === 'terminal'
  // remote.it is on this machine but does not act for this person (services/localSubnet localSignIn): signing in there
  // is offered, the other routes working meanwhile.
  const signIn = useLocalSignIn(!local && named && !portChosen)
  const noAgent = named && !local && !ssh && !signIn && !portChosen && routes.primary !== 'webAddress'
  const throughProxy = !checking && routes.primary === 'webAddress'
  const usePort = () => {
    setPortAsked(true)
    // A web service asks for https the first time (graphql serves it where it can); after that, as the person left it.
    localPort.open(undefined, wantsHttps(!!web, localPort.local) || undefined)
  }

  // The address works here, so the public route is not in use: an error an earlier attempt left on the connection —
  // saved with it, so back on every reload, and red on the service — is stale, and cleared.
  // A web address's own, where that is what leads, is cleared by one that opens.
  const clearError = () => {
    if (connection?.error) clearConnectionError(connection)
  }
  useEffect(() => {
    if (byAddress && !connection.enabled) clearError()
  }, [byAddress, connection?.error])
  useEffect(() => {
    if (arrived && noConnect) dispatch.ui.set({ autoConnect: undefined })
  }, [arrived, noConnect])

  if (!service) return null
  const offline = service.state !== 'active' && !!device?.name

  const route = (kind: ConnectRouteKind, variant: ConnectRouteVariant) => {
    switch (kind) {
      case 'address':
        return (
          <LocalSubnetConnect
            key={kind}
            variant={variant}
            local={local!}
            port={namePort}
            defaultHttp={defaultHttp}
            service={service}
            connection={connection}
            byCertificate={byCertificate}
          />
        )
      case 'webAddress':
        return <WebAddressConnect key={kind} variant={variant} service={service} onOpened={clearError} />
      case 'webUnchecked':
        return <WebAddressUnchecked key={kind} variant={variant} target={webTarget} />
      case 'terminal':
        return (
          <BrowserGatewayConnect
            key={kind}
            variant={variant}
            name={reach.name!}
            port={reach.port || service.port || 22}
            title={service.name}
            service={service.id}
            byCertificate={byCertificate}
          />
        )
      case 'localPort':
        return variant === 'primary' && portChosen ? (
          <LocalPortConnect key={kind} state={localPort} service={service} connection={connection} />
        ) : (
          <ConnectRoute
            key={kind}
            variant={variant}
            icon="laptop-code"
            label={
              variant === 'primary'
                ? t('localPortConnect.connect', 'Connect')
                : t('localPortConnect.optionLabel', 'Connect on a local port')
            }
            how={t('localPortConnect.optionHow', 'Opens a port on this computer that connects when used.')}
            onClick={usePort}
            loading={localPort.busy}
          />
        )
      case 'public':
        return (
          // Its own for each service: an address opened for one is not shown, or copied, for the next gone to, whose
          // page is this same one (routers/ServiceRouter).
          <PublicAddressConnect
            key={`${kind} ${service.id}`}
            variant={variant}
            device={device}
            service={service}
            connection={connection}
            permissions={instance?.permissions}
            reverseProxy={reverseProxy}
            signedInAddresses={deviceSessions}
            showError={showError}
            onToggleError={() => setShowError(!showError)}
          />
        )
    }
  }

  return (
    <Collapse in={!connection.connectLink} timeout={800}>
      <Gutters top="md" bottom="sm" size="md">
        {signIn && !local && !portChosen && (
          <Box sx={{ marginBottom: 2 }}>
            <LocalSignInNotice signIn={signIn} />
          </Box>
        )}
        <GuideBubble
          guide="connectButton"
          enterDelay={400}
          hide={connection.connectLink}
          startDate={GUIDE_START_DATE}
          added={GUIDE_START_DATE}
          queueAfter={device ? 'availableServices' : 'addNetwork'}
          instructions={
            <>
              <Typography variant="h3" gutterBottom>
                <b>{t('serviceConnectButton.guideConnect', 'Connect to this service')}</b>
              </Typography>
              <DesktopUI hide>
                <Typography variant="body2" gutterBottom>
                  {t('serviceConnectButton.guideBodyRoute', 'The big button picks the best way from where you are.')}
                </Typography>
              </DesktopUI>
              <DesktopUI>
                <Typography variant="body2" gutterBottom>
                  {t(
                    'serviceConnectButton.guideBodyOnDemand',
                    'Connect starts listening for this service. It connects when used and disconnects when idle.'
                  )}
                </Typography>
              </DesktopUI>
            </>
          }
        >
          <Box
            data-testid="connect-primary"
            data-route={checking ? 'checking' : routes.primary}
            sx={{ bgcolor: 'primaryHighlight.main', borderRadius: 2, paddingX: { xs: 2, sm: 2.5 }, paddingY: 2 }}
          >
            {publicDisabled && routes.primary === 'checking' && (reach.checked || noName) ? (
              <Typography variant="body2">{t('endpoints.directOnly', 'Public proxy is off. Use the Remote.It app to connect directly.')}</Typography>
            ) : checking ? (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 2.5 }}>
                <Skeleton variant="rounded" width={220} height={48} />
                <Typography variant="body2" color="textSecondary">
                  {t('serviceConnectButton.checking', 'Finding the best way to connect…')}
                </Typography>
              </Box>
            ) : (
              routes.primary !== 'checking' && route(routes.primary, 'primary')
            )}
          </Box>
        </GuideBubble>
        {noAgent && (
          <Typography
            variant="caption"
            color="textSecondary"
            component="p"
            sx={{ paddingX: { xs: 2, sm: 2.5 }, marginTop: 1 }}
            data-testid="connect-no-agent"
          >
            {t(
              'serviceConnectButton.noAgent',
              'If this computer has the Remote.It app and reaches devices by name, you can open this service directly, with no public address.'
            )}
          </Typography>
        )}
        {throughProxy && (
          <Typography
            variant="caption"
            color="textSecondary"
            component="p"
            sx={{ paddingX: { xs: 2, sm: 2.5 }, marginTop: 1 }}
            data-testid="connect-web-proxy"
          >
            {t(
              'webAddress.caption',
              'Goes through Remote.It’s proxy, which can read the traffic. Use the Remote.It app for an end-to-end connection.'
            )}
          </Typography>
        )}
        {offline && (
          <Typography
            variant="caption"
            color="textSecondary"
            component="p"
            sx={{ paddingX: { xs: 2, sm: 2.5 }, marginTop: 1 }}
          >
            {t(
              'serviceConnectButton.offline',
              '{{device}} is offline. Connecting works again once it is back online.',
              {
                device: device?.name,
              }
            )}
          </Typography>
        )}
        <ConnectionErrorMessage connection={connection} visible={showError} />
        {!checking && (others.length > 0 || appOption) && (
          <Box sx={{ marginTop: 2.5 }} data-testid="connect-more">
            <Typography variant="subtitle2" component="h3" sx={{ paddingLeft: { xs: 2, sm: 2.5 }, marginBottom: 0.5 }}>
              {t('serviceConnectButton.moreWays', 'More ways to connect')}
            </Typography>
            <List dense disablePadding>
              {others.map(kind => route(kind, 'option'))}
            </List>
            {appOption && <AppTerminalOption device={device} service={service} serving={serving} />}
          </Box>
        )}
        {localPort.offered && localPort.others.length > 0 && <LocalPortsListed ports={localPort.others} />}
      </Gutters>
    </Collapse>
  )
}
