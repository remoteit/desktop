import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { List, Button, Collapse, Divider, Box } from '@mui/material'
import { State, Dispatch } from '../store'
import { useSelector, useDispatch } from 'react-redux'
import { useParams, useLocation } from 'react-router-dom'
import { useApplication } from '../hooks/useApplication'
import { isReverseProxy } from '../models/applicationTypes'
import { DeviceContext } from '../services/Context'
import { windowOpen } from '../services/browser'
import { ConnectionData } from './ConnectionData'
import { LicensingNotice } from './LicensingNotice'
import { ConnectionDetails } from './ConnectionDetails'
import { ConnectLinkSetting } from './ConnectLinkSetting'
import { ServiceAttributes } from './ServiceAttributes'
import { NetworksAccordion } from './NetworksAccordion'
import { EndpointsAccordion } from './EndpointsAccordion'
import { useDeviceSessions } from '../hooks/useDeviceSessions'
import { AccordionMenuItem } from './AccordionMenuItem'
import { ServiceKeySetting } from './ServiceKeySetting'
import { ServiceSubnetNameSetting } from './ServiceSubnetNameSetting'
import { ShowInServicesSetting } from './ShowInServicesSetting'
import { ServiceSchemeSuggestion } from './ServiceSchemeSuggestion'
import { ListItemLocation } from './ListItemLocation'
import { AutoLaunchToggle } from './AutoLaunchToggle'
import { ConnectionSurvey } from './ConnectionSurvey'
import { AutoCloseToggle } from './AutoCloseToggle'
import { AccessAccordion } from './AccessAccordion'
import { ConnectionMenu } from './ConnectionMenu'
import { GraphItem } from './GraphItem'
import { PortalUI } from './PortalUI'
import { Gutters } from './Gutters'
import { Notice } from './Notice'
import { Icon } from './Icon'
import { Diagram } from './Diagram'
import { ServiceConnectButton } from '../buttons/ServiceConnectButton'
import { formatPorts, isMultiPort } from '../services/multiPortServices'

export const Connect: React.FC<{ variant?: 'connection' | 'session' }> = ({ variant = 'connection' }) => {
  const { t } = useTranslation()
  const [detailsOpen, setDetailsOpen] = useState(false)
  const location = useLocation<{
    autoConnect?: boolean
    autoLaunch?: boolean
    autoCopy?: boolean
    autoFeedback?: boolean
  }>()
  const dispatch = useDispatch<Dispatch>()
  const { sessionID } = useParams<{ deviceID?: string; sessionID?: string }>()
  const { connection, device, service, instance, user } = React.useContext(DeviceContext)
  const connectThisDevice = useSelector((state: State) => state.ui.connectThisDevice)
  const session = useSelector((state: State) => state.sessions.all.find(s => s.id === sessionID))
  const accordion = useSelector((state: State) => state.ui.accordion)
  const reverseProxy = useSelector((state: State) => isReverseProxy(state, service?.typeID))
  const showDesktopNotice = useSelector((state: State) => state.ui.showDesktopNotice)

  const app = useApplication(service, connection)
  const deviceSessions = useDeviceSessions()

  useEffect(() => {
    if (!location.state) return
    if (location.state.autoConnect) dispatch.ui.set({ autoConnect: connection.id })
    if (location.state.autoLaunch) dispatch.ui.set({ autoLaunch: connection.id })
    if (location.state.autoCopy) dispatch.ui.set({ autoCopy: true })
  }, [location])

  if (!service || !instance) return null

  // The header says the service runs on this device instead (components/ServiceHeaderMenu).
  const onThisDevice = device?.thisDevice && instance.owner.id === user.id && !connectThisDevice

  return (
    <>
      {variant === 'connection' && !onThisDevice && <ServiceConnectButton />}
      <Gutters top={null} size="md" bottom={null}>
        <ConnectionDetails
          app={app}
          connection={connection}
          session={session}
          showTitle={variant === 'session' ? session?.user?.email : undefined}
          show={connection.enabled || !!connection.connectLink || variant === 'session'}
        >
          <ConnectionData
            connection={variant === 'connection' ? connection : undefined}
            service={service}
            session={session}
          />
        </ConnectionDetails>
      </Gutters>
      {isMultiPort(service) && (
        <Gutters size="md" bottom={null}>
          {/* A connection here maps one port (graphql-api docs/MULTI-PORT-SERVICES.md, "Clients: address mode only"). */}
          <Notice severity="info">
            {t('multiPort.firstPortOnly', 'This connection reaches port {{port}} only.', { port: service.port })}
            <em>
              {t('multiPort.accessReachesAll', 'When this computer reaches devices by name, every port ({{ports}}) is reached by address.', {
                ports: formatPorts(service.ports),
              })}
            </em>
          </Notice>
        </Gutters>
      )}
      {service.license === 'UNLICENSED' && <LicensingNotice instance={instance} />}
      <ServiceSchemeSuggestion device={device} service={service} />
      <ConnectionSurvey connection={connection} highlight={!!location.state?.autoFeedback} />
      <Gutters size="md" bottom={null}>
        {variant === 'connection' && (
          <AccordionMenuItem
            gutters
            subtitle={t('connect.connectionDetails', 'Connection details')}
            expanded={detailsOpen}
            onClick={() => setDetailsOpen(!detailsOpen)}
            action={<ConnectionMenu connection={connection} service={service} />}
          >
            <Box paddingX={2} paddingBottom={2}>
              <Diagram />
            </Box>
            <List disablePadding>
              <ListItemLocation
                icon="sliders"
                title={t('connect.connectionConfiguration', 'Connection configuration')}
                disabled={!!connection.connectLink}
                to="advanced"
                showDisabled
                dense
              >
                <Icon name="angle-right" inlineLeft fixedWidth />
              </ListItemLocation>
              <Divider variant="inset" sx={{ marginTop: 1, marginBottom: 1 }} />
              <Collapse in={!connection.connectLink && app.canLaunch}>
                <AutoLaunchToggle connection={connection} service={service} />
                <AutoCloseToggle app={app} />
              </Collapse>
              {reverseProxy ? (
                <ConnectLinkSetting
                  connection={connection}
                  permissions={instance.permissions}
                  reverseProxy={reverseProxy}
                  disabled={!reverseProxy}
                />
              ) : (
                <ServiceKeySetting connection={connection} service={service} permissions={instance.permissions} />
              )}
              {device?.permissions.includes('MANAGE') && <ShowInServicesSetting key={service.id} serviceId={service.id} />}
              <ServiceSubnetNameSetting key={`subnet-${service.id}`} device={device} service={service} />
              <PortalUI>
                {showDesktopNotice && (
                  <Notice
                    gutterTop
                    severity="info"
                    onClose={() => dispatch.ui.setPersistent({ showDesktopNotice: false })}
                  >
                    <strong>{t('connect.desktopAppTitle', 'Connect without a public address')}</strong>
                    <em>
                      {t(
                        'connect.desktopAppBody',
                        'The Remote.It app connects on demand, reaches devices by address and launches your apps.'
                      )}
                    </em>
                    <Button
                      size="small"
                      color="primary"
                      variant="contained"
                      sx={{ marginTop: 1, marginBottom: 1 }}
                      onClick={() => windowOpen('https://link.remote.it/download/desktop')}
                    >
                      {t('connect.downloadApp', 'Download the app')}
                    </Button>
                  </Notice>
                )}
              </PortalUI>
            </List>
          </AccordionMenuItem>
        )}
        <AccordionMenuItem gutters subtitle={t('connect.service', 'Service')} defaultExpanded>
          {device?.permissions.includes('MANAGE') && (
            <>
              <ListItemLocation
                icon="sliders"
                title={t('connect.serviceConfiguration', 'Service configuration')}
                to="edit"
                dense
              >
                <Icon name="angle-right" inlineLeft fixedWidth />
              </ListItemLocation>
              <Divider variant="inset" sx={{ marginTop: 1 }} />
            </>
          )}
          <GraphItem service={service} />
          <ServiceAttributes device={device} service={service} disablePadding />
        </AccordionMenuItem>
        <NetworksAccordion
          instance={instance}
          service={service}
          connection={connection}
          expanded={accordion.networks}
          onClick={() => dispatch.ui.accordion({ networks: !accordion.networks })}
        />
        {deviceSessions && device && service && <EndpointsAccordion device={device} service={service} />}
        <AccessAccordion
          expanded={accordion.access}
          onClick={() => dispatch.ui.accordion({ access: !accordion.access })}
        />
      </Gutters>
    </>
  )
}
