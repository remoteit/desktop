import React, { useEffect } from 'react'
import { SystemSettingsPage } from '../prototype/SystemSettingsPage'
import { RolesRouter } from './RolesRouter'
import { DeviceRouter } from './DeviceRouter'
import { ServiceRouter } from './ServiceRouter'
import { NetworkRouter } from './NetworkRouter'
import { ScriptingRouter } from './ScriptingRouter'
import { ProductsRouter } from './ProductsRouter'
import { AppsRouter } from './AppsRouter'
import { RedirectOffsite } from '../components/RedirectOffsite'
import { State, Dispatch } from '../store'
import { useSelector, useDispatch } from 'react-redux'
import { Switch, Route, Redirect, useHistory, useLocation } from 'react-router-dom'
import { OnboardRouter } from './OnboardRouter'
import { DeviceContextWrapper } from '../components/DeviceContextWrapper'
import { ConnectionOtherPage } from '../pages/ConnectionOtherPage'
import { ConnectionsPage } from '../pages/ConnectionsPage'
import { SettingsPage } from '../pages/SettingsPage'
import { ClaimPage } from '../pages/ClaimPage'
import { TestPage } from '../pages/TestPage'
import { TerminalPage } from '../pages/TerminalPage'
import { EndpointSignInPage } from '../pages/EndpointSignInPage'
import { AddPage } from '../pages/AddPage'
import { VirtualDeviceAddPage } from '../pages/VirtualDeviceAddPage'
import { useVirtualDevices } from '../hooks/useVirtualDevices'
import { DevicesPage } from '../pages/DevicesPage'
import { ServicesPage } from '../pages/ServicesPage'
import { DeviceBulkTransferPage } from '../pages/DeviceTransferPage'
import { SetupDevice } from '../pages/SetupDevice'
import { SetupWaiting } from '../pages/SetupWaiting'
import { ResellerPage } from '../pages/ResellerPage'
import { CustomerPage } from '../pages/CustomerPage'
import { PlatformAddPage } from '../pages/PlatformAddPage'
import { CustomerAddPage } from '../pages/CustomerAddPage'
import { OrganizationPage } from '../pages/OrganizationPage'
import { CustomerPlansPage } from '../pages/CustomerPlansPage'
import { AnnouncementsPage } from '../pages/AnnouncementsPage'
import { OrganizationAddPage } from '../pages/OrganizationAddPage'
import { OrganizationUserPage } from '../pages/OrganizationUserPage'
import { OrganizationEmptyPage } from '../pages/OrganizationEmptyPage'
import { OrganizationGuestsPage } from '../pages/OrganizationGuestsPage'
import { RaspberrypiOptionsPage } from '../pages/RaspberrypiOptionsPage'
import { OrganizationMembersPage } from '../pages/OrganizationMembersPage'
import { OrganizationSettingsPage } from '../pages/OrganizationSettingsPage'
import { OrganizationLicensingPage } from '../pages/OrganizationLicensingPage'
import { OrganizationMembershipPage } from '../pages/OrganizationMembershipPage'
import { ConnectionDefaultsPage } from '../pages/ConnectionDefaultsPage'
import { LicensingPage } from '../pages/LicensingPage'
import { DynamicPanel } from '../components/DynamicPanel'
import { OptionsPage } from '../pages/OptionsPage'
import { BillingPage } from '../pages/BillingPage'
import { PlansPage } from '../pages/PlansPage'
import { SharePage } from '../pages/SharePage'
import { TagsPage } from '../pages/TagsPage'
import { Panel } from '../components/Panel'
import { LogsPage } from '../pages/LogsPage'
import { isRemoteUI } from '../helpers/uiHelper'
import { GraphsPage } from '../pages/GraphsPage'
import { ProfilePage } from '../pages/ProfilePage'
import { AccountPage } from '../pages/AccountPage'
import { SecurityPage } from '../pages/SecurityPage'
import { FeedbackPage } from '../pages/FeedbackPage'
import { ThisDevicePage } from '../pages/ThisDevicePage'
import { DisabledDevicesPage } from '../pages/DisabledDevicesPage'
import { ExitsPage } from '../pages/ExitsPage'
import { ExitPage } from '../pages/ExitPage'
import { ExitAddPage } from '../pages/ExitAddPage'
import { ProxiesPage } from '../pages/ProxiesPage'
import { ProxyBasePage } from '../pages/ProxyBasePage'
import { ProxyPage } from '../pages/ProxyPage'
import { ProxyAddPage } from '../pages/ProxyAddPage'
import { PublicAddressesPage } from '../pages/PublicAddressesPage'
import { PublicAddressAddPage } from '../pages/PublicAddressAddPage'
import { ChooseOne } from '../components/ChooseOne'
import { useDeviceSessions } from '../hooks/useDeviceSessions'
import { PublisherPage } from '../pages/PublisherPage'
import { ConnectAIPage } from '../pages/ConnectAIPage'
import { AgentPage } from '../pages/AgentPage'
import { useChatEnabled } from '../hooks/useChatEnabled'
import { AccessKeyPage } from '../pages/AccessKeyPage'
import { ConnectedAppsPage } from '../pages/ConnectedAppsPage'
import { ConnectedAppDetailPage } from '../pages/ConnectedAppDetailPage'
import { NotificationsPage } from '../pages/NotificationsPage'
import { AdminUsersWithDetailPage } from '../pages/AdminUsersPage/AdminUsersWithDetailPage'
import { AdminDevicesWithDetailPage } from '../pages/AdminDevicesPage/AdminDevicesWithDetailPage'
import { AdminConfirmPage } from '../pages/AdminConfirmPage'
import { AdminAdminsPage } from '../pages/AdminAdminsPage/AdminAdminsPage'
import { AdminPartnersPage } from '../pages/AdminPartnersPage/AdminPartnersPage'
import { AdminEnterpriseLicensesListPage } from '../pages/AdminEnterpriseLicensesPage/AdminEnterpriseLicensesListPage'
import { AdminAddonLicensesListPage } from '../pages/AdminAddonLicensesPage/AdminAddonLicensesListPage'
import { AdminNoticesPage } from '../pages/AdminNoticesPage/AdminNoticesPage'
import { AdminProxiesPage } from '../pages/AdminProxiesPage'
import { AdminUpgradesPage } from '../pages/AdminUpgradesPage/AdminUpgradesPage'
import { PartnerStatsPage } from '../pages/PartnerStatsPage/PartnerStatsPage'
import browser, { getOs } from '../services/browser'
import analytics from '../services/analytics'
import { showPendingNotice } from '../services/openNotification'
import { AdminRouteGuard } from './AdminRouteGuard'
import { ADMIN_ADDONS_ROUTE, TERMINAL_PATH } from '../constants'

// Lazy, like the chat panel: keeps react-markdown out of the main bundle
const AgentChatPage = React.lazy(() => import('../pages/AgentChatPage').then(m => ({ default: m.AgentChatPage })))

export const Router: React.FC<{ layout: ILayout }> = ({ layout }) => {
  const history = useHistory()
  const location = useLocation()
  const { ui } = useDispatch<Dispatch>()

  const remoteUI = useSelector(isRemoteUI)
  const redirect = useSelector((state: State) => state.ui.redirect)
  const thisId = useSelector((state: State) => state.backend.thisId)
  const registered = useSelector((state: State) => !!state.backend.thisId)
  const os = useSelector((state: State) => state.backend.environment.os) || getOs()
  // Connected Apps depends on an API that ships with the MCP production release
  const virtualDevices = useVirtualDevices()
  const deviceSessions = useDeviceSessions()
  const chatEnabled = useChatEnabled()

  // A push tap's route (services/pushNotifications), kept across the webview reload of a mobile sign-in
  useEffect(() => {
    const initialRoute = showPendingNotice()
    if (initialRoute) {
      if (initialRoute !== location.pathname) history.push(initialRoute)
      console.log('UI REDIRECT INIT', initialRoute)
    }
  }, [])

  useEffect(() => {
    if (redirect) {
      console.log('UI REDIRECT', redirect)
      history.push(redirect)
      ui.set({ redirect: undefined })
      // A notification tap writes both; left behind, the next cold start would replay it
      showPendingNotice(redirect)
    }
    analytics.pageView(location.pathname)
  }, [history.location, ui, redirect])

  return (
    <Switch>
      {/* Deep links */}
      <Redirect
        from="/connect/:serviceID"
        to={{
          pathname: '/connections/:serviceID',
          state: { autoConnect: true, isRedirect: true },
        }}
      />
      <Redirect
        from="/launch/:serviceID"
        to={{
          pathname: '/connections/:serviceID',
          state: { autoLaunch: true, isRedirect: true },
        }}
      />
      <Redirect
        from="/copy/:serviceID"
        to={{
          pathname: '/connections/:serviceID',
          state: { autoCopy: true, isRedirect: true },
        }}
      />
      <Redirect
        from="/feedback/:deviceID/:serviceID"
        to={{
          pathname: '/devices/:deviceID/:serviceID',
          state: { autoFeedback: true, isRedirect: true },
        }}
      />
      <Route path={TERMINAL_PATH}>
        <TerminalPage />
      </Route>
      <Route path="/endpoint-sign-in">
        <EndpointSignInPage />
      </Route>
      <Route path="/claim/:claimID">
        <ClaimPage />
      </Route>
      {/* Connections */}
      <Route path="/connections/:serviceID?">
        <DeviceContextWrapper>
          <DynamicPanel
            primary={<ConnectionsPage />}
            secondary={
              <Switch>
                <Route path="/connections/:serviceID/:sessionID/other">
                  <ConnectionOtherPage />
                </Route>

                <Route path="/connections/:serviceID?/:sessionID?">
                  <ServiceRouter basename="/connections/:serviceID?/:sessionID?" />
                </Route>
              </Switch>
            }
            root="/connections"
            layout={layout}
          />
        </DeviceContextWrapper>
      </Route>
      {/* Networks */}
      <Route path="/networks/:networkID?/:serviceID?">
        <DeviceContextWrapper>
          <NetworkRouter layout={layout} />
        </DeviceContextWrapper>
      </Route>
      {/* Exits and proxies: what devices run (graphql-api docs/PROXY-GROUPS.md §13). The exit share mail links #exits. */}
      {deviceSessions && (
        <Route path="/exits">
          <DynamicPanel
            primary={<ExitsPage />}
            secondary={
              <Switch>
                <Route path="/exits/new">
                  <ExitAddPage />
                </Route>
                <Route path="/exits/:exitID">
                  <ExitPage />
                </Route>
                <Route path="/exits">
                  <ChooseOne kind="exit" />
                </Route>
              </Switch>
            }
            root="/exits"
            layout={layout}
          />
        </Route>
      )}
      {deviceSessions && (
        <Route path="/proxies">
          <DynamicPanel
            primary={<ProxiesPage />}
            secondary={
              <Switch>
                <Route path="/proxies/new">
                  <ProxyAddPage />
                </Route>
                <Route path="/proxies/base">
                  <ProxyBasePage />
                </Route>
                <Route path="/proxies/:proxyID">
                  <ProxyPage />
                </Route>
                <Route path="/proxies">
                  <ChooseOne kind="proxy" />
                </Route>
              </Switch>
            }
            root="/proxies"
            layout={layout}
          />
        </Route>
      )}
      {deviceSessions && (
        <Route path="/public-addresses">
          <DynamicPanel
            primary={<PublicAddressesPage />}
            secondary={
              <Switch>
                <Route path="/public-addresses/new">
                  <PublicAddressAddPage />
                </Route>
                <Route path="/public-addresses">
                  <ChooseOne kind="publicAddress" />
                </Route>
              </Switch>
            }
            root="/public-addresses"
            layout={layout}
          />
        </Route>
      )}
      {/* Add */}
      <Route path="/add/raspberrypi-options">
        <Panel layout={layout}>
          <RaspberrypiOptionsPage />
        </Panel>
      </Route>
      {virtualDevices && (
        <Route path="/add/virtual/:gatewayID?">
          <Panel layout={layout}>
            <VirtualDeviceAddPage />
          </Panel>
        </Route>
      )}
      <Route path="/add/:platform/:redirect?">
        <Panel layout={layout}>
          <PlatformAddPage />
        </Panel>
      </Route>
      <Route path="/add">
        <Panel layout={layout}>
          <AddPage />
        </Panel>
      </Route>
      {/* Onboard */}
      <Route path="/onboard/:platform?">
        <Panel layout={layout}>
          <OnboardRouter />
        </Panel>
      </Route>
      {/* Devices */}
      <Route path="/devices/setup">
        {registered ? (
          <Redirect to={{ pathname: `/devices/${thisId}`, state: { isRedirect: true } }} />
        ) : browser.hasBackend ? (
          <Panel layout={layout}>
            <SetupDevice os={os} />
          </Panel>
        ) : (
          <Redirect to={{ pathname: `/add/${os}`, state: { isRedirect: true } }} />
        )}
      </Route>
      <Route path="/devices/setupWaiting">
        <Panel layout={layout}>
          <SetupWaiting os={os} />
        </Panel>
      </Route>
      <Route path="/devices/restore/:platform?">
        <Panel layout={layout}>
          <DevicesPage restore />
        </Panel>
      </Route>
      <Route path={['/devices/select', '/devices/select/scripts']}>
        <Panel layout={layout}>
          <DevicesPage select />
        </Panel>
      </Route>
      <Route path="/devices/disabled">
        <Panel layout={layout}>
          <DisabledDevicesPage />
        </Panel>
      </Route>
      <Route path="/devices/transfer">
        <DynamicPanel layout={layout} primary={<DevicesPage select />} secondary={<DeviceBulkTransferPage />} />
      </Route>
      <Route path="/devices" exact>
        {remoteUI ? (
          registered ? (
            <Redirect to={{ pathname: `/devices/${thisId}`, state: { isRedirect: true } }} />
          ) : (
            <Panel layout={layout}>
              <SetupDevice os={os} />
            </Panel>
          )
        ) : (
          <Panel layout={layout}>
            <DevicesPage />
          </Panel>
        )}
      </Route>
      <Route path="/devices/:deviceID/:serviceID?">
        <DeviceContextWrapper>
          <DeviceRouter layout={layout} />
        </DeviceContextWrapper>
      </Route>
      {!remoteUI && (
        <Route path="/services" exact>
          <Panel layout={layout}>
            <ServicesPage />
          </Panel>
        </Route>
      )}
      {/* This device: the machine the app runs on (services/thisDevice) */}
      <Route path="/this-device">
        <Panel layout={layout}>
          <ThisDevicePage />
        </Panel>
      </Route>
      {/* Logs */}
      <Route path="/logs">
        <Panel layout={layout}>
          <LogsPage />
        </Panel>
      </Route>
      {/* Apps: the account's catalogue */}
      <Route path="/apps">
        <AppsRouter layout={layout} />
      </Route>
      {/* Products */}
      <Route path="/products">
        <ProductsRouter layout={layout} />
      </Route>
      {/* Announcements */}
      <Route path="/announcements">
        <Panel layout={layout}>
          <AnnouncementsPage />
        </Panel>
      </Route>
      {/* Feedback */}
      <Route path="/feedback">
        <Panel layout={layout}>
          <FeedbackPage />
        </Panel>
      </Route>
      <Route path="/connect-ai">
        <Panel layout={layout}>
          <ConnectAIPage />
        </Panel>
      </Route>
      {chatEnabled && (
        <Route path="/agent">
          <DynamicPanel
            primary={<AgentPage />}
            secondary={
              <React.Suspense fallback={null}>
                <AgentChatPage />
              </React.Suspense>
            }
            root="/agent"
            layout={layout}
          />
        </Route>
      )}
      {/* Scripting */}
      <Route
        path={[
          '/scripts',
          '/runs/job/:jobID?/:jobDeviceID?',
          '/runs/:fileID?',
          '/run/:jobID?/:jobDeviceID?',
          '/files/:fileID?',
          '/file/:fileID?',
          '/script/:fileID?/:jobID?',
        ]}
      >
        <ScriptingRouter layout={layout} />
      </Route>
      {/* Settings */}
      <Route path="/settings">
        <DynamicPanel
          primary={<SettingsPage />}
          secondary={
            <Switch>
              <Route path="/settings/notifications">
                <NotificationsPage />
              </Route>
              <Route path="/settings/graphs">
                <GraphsPage />
              </Route>
              <Route path="/settings/defaults/:applicationID?">
                <ConnectionDefaultsPage />
              </Route>
              <Route path="/settings/tags">
                <TagsPage />
              </Route>
              <Route path="/settings/system">
                <SystemSettingsPage />
              </Route>
              <Route path="/settings/test">
                <TestPage />
              </Route>
              <Route path={['/settings/options', '/settings']}>
                <OptionsPage />
              </Route>
            </Switch>
          }
          root="/settings"
          layout={layout}
        />
      </Route>
      {/* Organization */}
      <Route path="/organization/memberships">
        <Panel layout={layout}>
          <OrganizationMembershipPage />
        </Panel>
      </Route>
      <Route path={['/organization/roles', '/organization/roles/:roleID']}>
        <RolesRouter layout={layout} />
      </Route>
      <Route path="/organization-empty">
        <Panel layout={layout}>
          <OrganizationEmptyPage />
        </Panel>
      </Route>
      <Route path="/organization">
        <DynamicPanel
          primary={
            <Route path={['/organization/members/:userID?/:deviceID?', '/organization']}>
              <OrganizationPage />
            </Route>
          }
          secondary={
            <Switch>
              <Route path="/organization/customer/add">
                <CustomerAddPage />
              </Route>
              <Route path="/organization/customer/:userID/plans">
                <CustomerPlansPage />
              </Route>
              <Route path="/organization/customer/:userID">
                <CustomerPage />
              </Route>
              <Route path="/organization/customer">
                <ResellerPage />
              </Route>
              <Route path="/organization/add">
                <OrganizationAddPage />
              </Route>
              <Route path="/organization/settings">
                <OrganizationSettingsPage />
              </Route>
              <Route path="/organization/licensing">
                <OrganizationLicensingPage />
              </Route>
              <Route path="/organization/tags">
                <TagsPage />
              </Route>
              <Route path={['/organization/guests/:userID/:deviceID', '/organization/members/:userID/:deviceID']}>
                <SharePage />
              </Route>
              <Route
                path={[
                  '/organization/guests/:userID',
                  '/organization/members/:userID',
                  '/organization/account/:userID',
                ]}
              >
                <OrganizationUserPage />
              </Route>
              <Route path="/organization/guests">
                <OrganizationGuestsPage />
              </Route>
              <Route path={['/organization', '/organization/members']}>
                <OrganizationMembersPage />
              </Route>
            </Switch>
          }
          root="/organization"
          layout={layout}
        />
      </Route>
      {/* Account */}
      <Route path="/account">
        <DynamicPanel
          primary={<AccountPage />}
          secondary={
            <Switch>
              <Route path="/account/security">
                <SecurityPage />
              </Route>
              <Route path="/account/plans">
                <RedirectOffsite to={browser.hasBilling ? undefined : 'https://link.remote.it/account/subscriptions'}>
                  <PlansPage />
                </RedirectOffsite>
              </Route>
              <Route path="/account/billing">
                <RedirectOffsite to={browser.hasBilling ? undefined : 'https://link.remote.it/account/billing'}>
                  <BillingPage />
                </RedirectOffsite>
              </Route>
              <Route path="/account/license">
                <LicensingPage />
              </Route>
              <Route path="/account/accessKey">
                <AccessKeyPage />
              </Route>
              <Route path="/account/publisher">
                <PublisherPage />
              </Route>
              <Route path="/account/connected/:clientId">
                <ConnectedAppDetailPage />
              </Route>
              <Route path="/account/connected">
                <ConnectedAppsPage />
              </Route>
              <Route path={['/account', '/account/overview']}>
                <ProfilePage />
              </Route>
            </Switch>
          }
          root="/account"
          layout={layout}
        />
      </Route>
      {/* Admin Routes */}
      <Route path="/admin">
        <AdminRouteGuard>
          {/* Panel (and its Header) wraps the whole admin section so every admin page gets the
              global nav — rather than each route remembering to wrap itself. */}
          <Panel layout={layout}>
            <Switch>
              <Route path="/admin" exact>
                <Redirect to="/admin/users" />
              </Route>
              <Route path="/admin/confirm">
                <AdminConfirmPage />
              </Route>
              <Route path="/admin/admins/:adminId?">
                <AdminAdminsPage />
              </Route>
              <Route path="/admin/users/:userId?">
                <AdminUsersWithDetailPage />
              </Route>
              <Route path="/admin/partners/:partnerId?">
                <AdminPartnersPage />
              </Route>
              <Route path="/admin/enterprise-licenses">
                <AdminEnterpriseLicensesListPage />
              </Route>
              <Route path={`${ADMIN_ADDONS_ROUTE}/:productId?`}>
                <AdminAddonLicensesListPage />
              </Route>
              <Route path="/admin/notices/:noticeId?">
                <AdminNoticesPage />
              </Route>
              <Route path="/admin/devices/:deviceId?">
                <AdminDevicesWithDetailPage />
              </Route>
              <Route path="/admin/proxies">
                <AdminProxiesPage />
              </Route>
              <Route path="/admin/upgrades/:rolloutId?">
                <AdminUpgradesPage />
              </Route>
              <Redirect to="/admin/users" />
            </Switch>
          </Panel>
        </AdminRouteGuard>
      </Route>
      <Route path="/partner-stats/:partnerId?">
        <PartnerStatsPage />
      </Route>
      {/* Not found */}
      <Redirect from="*" to={{ pathname: '/devices', state: { isRedirect: true } }} exact />
    </Switch>
  )
}
