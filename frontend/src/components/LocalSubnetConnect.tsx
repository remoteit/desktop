import React, { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'
import { directConnection } from '@common/applications'
import useClipboard from '../hooks/useClipboard'
import { openServiceURL } from '../services/browser'
import { emit } from '../services/Controller'
import { LocalSubnetName, subnetAddress, subnetWebPort, subnetWebURL } from '../services/localSubnet'
import { useApplication } from '../hooks/useApplication'
import { saveLaunchTokens } from '../helpers/connectionHelper'
import { PromptModal } from './PromptModal'
import { Confirm } from './Confirm'
import { useDeviceSessions } from '../hooks/useDeviceSessions'
import { graphQLDetectedSchemes, redirectLoops } from '../services/graphQLDetectedScheme'
import { sshCommand } from '../helpers/sshHelper'
import { useSshAccount } from '../hooks/useSshAccount'
import { formatPorts, isMultiPort } from '../services/multiPortServices'
import { ConnectRoute, ConnectRouteVariant } from './ConnectRoute'
import { useLetIn } from '../hooks/useAccountLocked'

/* A service reached by its name on this machine: the device daemon here resolves it (services/localSubnet), so there
   is nothing to start — the name and port are the connection. Copy it into ssh, a browser, a database client, or
   launch it as its type would a connection — the same templates and launch methods, the name as the host and the
   service's own port. A web service uses HTTPS at the port for its name. The shared name's HTTPS entry can forward
   to HTTP on port 80 when port 443 has no service of its own. An SSH service is shown and copied as
   the command that reaches it: that of an app signing people in by certificate (byCertificate) logs in as the person's
   own account there (hooks/useSshAccount), and works as it is from a machine signed in on its remote.it device app,
   which gets a certificate for its own ssh (connectd remoteit-device ssh-config), and says so. A multi-port
   service is reached here on every port it lists, each by its own number (graphql-api docs/MULTI-PORT-SERVICES.md), so
   they are all shown; what is copied and launched is the first, as for a connection. A web service whose device passed
   its redirect to https:// on the same host back to the browser (services/graphQLDetectedScheme redirectLoops) would
   only loop on its name: Launch says so first, and the way out is its type, HTTPS on the port it redirects to. */
type Props = {
  local: LocalSubnetName
  // A service's own name's port (presence-server docs/subnet-service-names.md): its usual one, ssh's 22 — where it has
  // none, the service's own port.
  port?: number
  defaultHttp?: boolean
  service?: IService
  connection?: IConnection
  byCertificate?: boolean
  variant?: ConnectRouteVariant
}

export const LocalSubnetConnect: React.FC<Props> = ({
  local,
  port: namePort,
  defaultHttp,
  service,
  connection,
  byCertificate,
  variant = 'primary',
}) => {
  const { t } = useTranslation()
  const clipboard = useClipboard()
  const port = namePort || service?.port
  const ssh = service?.typeID === 28
  const login = useSshAccount(ssh ? service?.id : undefined, byCertificate)
  // The service's connection with the name in place of the proxy's address — and, for an app that signs people in by
  // certificate, the person's own account there as its username: what the terminal it opens logs in as, as the command
  // copied does. A launch otherwise takes a username answered at an earlier prompt, or asks; the certificate is for the
  // login ssh uses, so that one, not this account, would be refused. A username set on the connection itself stands.
  const here = useMemo<IConnection | undefined>(
    () =>
      connection && {
        ...directConnection(connection, local.name, port),
        ...(login && !connection.username ? { username: login } : {}),
      },
    [connection, local.name, port, login]
  )
  const app = useApplication(service, here)
  const [prompt, setPrompt] = useState(false)
  const [loopWarning, setLoopWarning] = useState(false)
  const [loopPort, setLoopPort] = useState<number>()
  const deviceSessions = useDeviceSessions()
  const web = app.web
  const webPort = subnetWebPort(port, defaultHttp)
  const letIn = useLetIn()

  useEffect(() => {
    setLoopPort(undefined)
  }, [web, webPort, deviceSessions, service?.deviceID, service?.id, service?.typeID, service?.port])

  // A loop known stays while read again for an account let in.
  useEffect(() => {
    if (!web || !deviceSessions || !service?.deviceID) return
    let current = true
    graphQLDetectedSchemes(service.deviceID).then(result => {
      if (!current || !result || typeof result !== 'object') return
      const detected = result[service.id]
      setLoopPort(detected && redirectLoops(detected, service, webPort) ? detected.port : undefined)
    })
    return () => {
      current = false
    }
  }, [web, webPort, deviceSessions, service?.deviceID, service?.id, service?.typeID, service?.port, letIn])
  const launchable = web || app.canLaunch
  const endpoint = web
    ? subnetWebURL(local.name, webPort)
    : ssh
    ? sshCommand(local.name, port, login)
    : subnetAddress(local.name, port)

  const launch = (tokens: ILookup<string> = {}) => {
    setPrompt(false)
    setLoopWarning(false)
    if (web) return openServiceURL(endpoint)
    saveLaunchTokens(service?.id, tokens)
    const command = app.preview(tokens)
    if (app.launchType === 'URL') openServiceURL(command)
    else emit('launch/app', Object.keys(tokens).length ? command : app.sshConfigString, app.launchType)
  }

  const copyOnly = !launchable || (ssh && !app.canLaunch)
  const label = copyOnly
    ? clipboard.copied
      ? t('connectRoute.copied', 'Copied')
      : ssh
      ? t('connectRoute.copySsh', 'Copy ssh command')
      : t('connectRoute.copyAddress', 'Copy address')
    : web
    ? t('connectRoute.openBrowser', 'Open in browser')
    : ssh
    ? t('connectRoute.openTerminal', 'Open terminal')
    : t('connectRoute.openApp', 'Open in {{app}}', { app: app.title })

  const run = () => {
    if (copyOnly) return clipboard.copy(endpoint)
    if (!web && app.prompt) return setPrompt(true)
    if (web && loopPort) return setLoopWarning(true)
    launch()
  }

  return (
    <ConnectRoute
      variant={variant}
      icon={copyOnly ? 'copy' : web ? 'globe' : ssh ? 'terminal' : 'launch'}
      label={label}
      how={t('localSubnetConnect.how', 'This computer reaches it by name. No connection to start.')}
      address={endpoint}
      onClick={run}
      details={
        <>
          {isMultiPort(service) && (
            <Typography variant="caption" color="textSecondary" component="div">
              {t('localSubnetConnect.allPorts', 'Ports: {{ports}}', { ports: formatPorts(service?.ports) })}
            </Typography>
          )}
          {local.address && (
            <Typography variant="caption" color="textSecondary" component="div">
              {t('localSubnetConnect.resolves', 'Resolves here to {{address}}', { address: local.address })}
            </Typography>
          )}
          {byCertificate && (
            <Typography variant="caption" color="textSecondary" component="div">
              {t('localSubnetConnect.certificateHint', 'Works from any computer signed in to the Remote.It app.')}
            </Typography>
          )}
        </>
      }
    >
      {loopPort && (
        <Confirm
          open={loopWarning}
          title={t('localSubnetConnect.loopTitle', 'This page would loop')}
          action={t('localSubnetConnect.openAnyway', 'Open anyway')}
          onConfirm={() => launch()}
          onDeny={() => setLoopWarning(false)}
        >
          {t(
            'localSubnetConnect.loop',
            'This service redirects to HTTPS, so its page would loop. Switch it to port {{port}} (HTTPS) in its configuration to open it.',
            { port: loopPort }
          )}
        </Confirm>
      )}
      {launchable && <PromptModal app={app} open={prompt} onClose={() => setPrompt(false)} onSubmit={launch} />}
    </ConnectRoute>
  )
}
