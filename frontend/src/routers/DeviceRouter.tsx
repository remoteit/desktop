import React from 'react'
import { State } from '../store'
import { ScanPage } from '../pages/ScanPage'
import { DeviceDiscoverPage } from '../pages/DeviceDiscoverPage'
import { DeviceContext } from '../services/Context'
import { ServiceRouter } from './ServiceRouter'
import { Switch, Route, Redirect, useParams } from 'react-router-dom'
import { ServiceAddPage } from '../pages/ServiceAddPage'
import { DeviceDetailPage } from '../pages/DeviceDetailPage'
import { DeviceUsersPage } from '../pages/DeviceUsersPage'
import { LoadingMessage } from '../components/LoadingMessage'
import { DeviceEditPage } from '../pages/DeviceEditPage'
import { DeviceLocationPage } from '../pages/DeviceLocationPage'
import { DeviceServicesPage } from '../pages/DeviceServicesPage'
import { DeviceActivityPage } from '../pages/DeviceActivityPage'
import { useDeviceCarries } from '../hooks/useDeviceCarries'
import { LEGACY_PAGES, LegacyPage, legacyTarget } from '../helpers/deviceTabs'
import { useDeviceSessions } from '../hooks/useDeviceSessions'
import { DynamicPanel } from '../components/DynamicPanel'
import { DevicePage } from '../pages/DevicePage'
import { SharePage } from '../pages/SharePage'
import { Panel } from '../components/Panel'
import { useSelector } from 'react-redux'
import { DeviceTransferPage } from '../pages/DeviceTransferPage'
import { DeviceAppCatalogPage } from '../pages/DeviceAppCatalogPage'
import { DeviceAppPage } from '../pages/DeviceAppPage'
import { DeviceAppsPage } from '../pages/DeviceAppsPage'

// Old addresses, the Exit tab's with its section.
export const LEGACY_PATH = `/devices/:deviceID/:page(${LEGACY_PAGES.join('|')})/:section?`

export const DeviceRouter: React.FC<{ layout: ILayout }> = ({ layout }) => {
  const { deviceID } = useParams<{ deviceID?: string; serviceID?: string; networkID?: string }>()
  // Waiting as the context says: the list, and this route's own detail read (DeviceContextWrapper).
  const { device, waiting } = React.useContext(DeviceContext)
  const defaultServiceLookup = useSelector((state: State) => state.ui.defaultService)
  const deviceSessions = useDeviceSessions()

  const defaultService = () => {
    const lookupResult = defaultServiceLookup[deviceID || '']
    const validLookup = lookupResult === null || device?.services.find(s => s.id === lookupResult)
    const serviceId = validLookup ? lookupResult : device?.services?.[0]?.id
    const redirect = device?.state === 'active' && serviceId ? `${serviceId}/connect` : 'overview'
    return { pathname: `/devices/${deviceID}/${redirect}`, state: { isRedirect: true } }
  }

  if (waiting && !device)
    return (
      <Panel layout={layout}>
        <LoadingMessage message="Loading device..." />
      </Panel>
    )

  return (
    <DynamicPanel
      primary={<DevicePage />}
      root="/devices/:deviceID"
      secondary={
        <Switch>
          <Route path="/devices/:deviceID/add/scan">
            <ScanPage />
          </Route>
          {deviceSessions && (
            <Route path="/devices/:deviceID/add/discover">
              <DeviceDiscoverPage />
            </Route>
          )}
          <Route path="/devices/:deviceID/add">
            <ServiceAddPage device={device} />
          </Route>
          <Route path={['/devices/:deviceID/users/:userID', '/devices/:deviceID/share']}>
            <SharePage />
          </Route>
          <Route path="/devices/:deviceID/transfer">
            <DeviceTransferPage device={device} />
          </Route>
          <Route path="/devices/:deviceID/overview">
            <DeviceDetailPage />
          </Route>
          <Route path="/devices/:deviceID/services">
            <DeviceServicesPage />
          </Route>
          <Route path="/devices/:deviceID/sharing">
            <DeviceUsersPage device={device} />
          </Route>
          <Route path="/devices/:deviceID/settings/:section?">
            <DeviceEditPage />
          </Route>
          <Route path="/devices/:deviceID/activity/:section?">
            <DeviceActivityPage />
          </Route>
          {deviceSessions && !device?.virtual ? (
            <Route path="/devices/:deviceID/location/:section?">
              <DeviceLocationPage />
            </Route>
          ) : (
            <Route path="/devices/:deviceID/location">
              <Redirect to={`/devices/${deviceID}/overview`} />
            </Route>
          )}
          <Route path={LEGACY_PATH}>
            <LegacyRedirect />
          </Route>
          {/* An app id always holds a dot, so add never reads as one; both before a service's routes. */}
          <Route path="/devices/:deviceID/apps/add">
            <DeviceAppCatalogPage />
          </Route>
          <Route path="/devices/:deviceID/apps/:appID">
            <DeviceAppPage />
          </Route>
          {/* As Location: only a device that can run apps has the page. */}
          <Route path="/devices/:deviceID/apps">
            {deviceSessions && !device?.virtual ? (
              <DeviceAppsPage />
            ) : (
              <Redirect to={`/devices/${deviceID}/overview`} />
            )}
          </Route>
          <Route path="/devices/:deviceID/:serviceID">
            <ServiceRouter basename="/devices/:deviceID/:serviceID" />
          </Route>
          <Route path="/devices/:deviceID">
            <Redirect to={defaultService()} />
          </Route>
        </Switch>
      }
      layout={layout}
    />
  )
}

// An address from before the tabs, or of the Exit tab, sent to its tab and section.
export const LegacyRedirect: React.FC = () => {
  const { deviceID, page, section } = useParams<{ deviceID: string; page: LegacyPage; section?: string }>()
  const { device } = React.useContext(DeviceContext)
  const target = legacyTarget(page, useDeviceCarries(device), section)
  if (!target) return <LoadingMessage />
  return <Redirect to={{ pathname: `/devices/${deviceID}/${target}`, state: { isRedirect: true } }} />
}
