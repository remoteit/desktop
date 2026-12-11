import React, { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import browser from '../services/browser'
import useSafeArea from '../hooks/useSafeArea'
import useCapacitor from '../hooks/useCapacitor'
import { persistor } from '../store'
import { useLocation, useRouteMatch } from 'react-router-dom'
import { PersistGate } from 'redux-persist/integration/react'
import { selectResellerRef } from '../selectors/organizations'
import { selectShowOrganizations } from '../selectors/accounts'
import { selectIsAdminRouteMode } from '../selectors/ui'
import { useSelector, useDispatch } from 'react-redux'
import { REGEX_FIRST_PATH, TERMINAL_PATH } from '../constants'
import { State, Dispatch } from '../store'
import { Box } from '@mui/material'
import { InstallationNotice } from './InstallationNotice'
import { LoadingMessage } from './LoadingMessage'
import { ResellerLogo } from './ResellerLogo'
import { SidebarMenu } from './SidebarMenu'
import { SignInPage } from '../pages/SignInPage'
import { ThisDeviceApp } from './ThisDeviceApp'
import { useThisDevice } from '../hooks/useThisDevice'
import { useLocalAgent } from '../hooks/useLocalAgent'
import { BottomMenu } from './BottomMenu'
import { useForgetSectionList, useRememberSectionPage, useSectionList } from '../hooks/useNavSections'
import { SectionPages } from './SectionPages'
import { Panel } from './Panel'
import { Sidebar } from './Sidebar'
import { useChatEnabled, useChatDocked, useSidebarWidth, useLayoutBreakpoints } from '../hooks/useChatEnabled'
import { Router } from '../routers/Router'
import { Page } from '../pages/Page'
import { Logo } from '@common/brand/Logo'
import { ViewAsBanner } from './ViewAsBanner'
import { AnnouncementDialog } from './AnnouncementDialog'
import { AccessUpgradeDialog } from './AccessUpgradeDialog'
import { AnnouncementBanner } from './AnnouncementBanner'
import { ShellGrantNotice } from './ShellGrantNotice'
import { TopBars } from './TopBars'
import { isChatPopout } from '../services/chatPopout'

// Lazy: keeps the chat surface (and its react-markdown dependency tree) out
// of the startup bundle — the feature is licence-gated
const ChatPanel = React.lazy(() => import('./Chat/ChatPanel').then(m => ({ default: m.ChatPanel })))
const ChatWindow = React.lazy(() => import('./Chat/ChatWindow').then(m => ({ default: m.ChatWindow })))

export const App: React.FC = () => {
  // Subscribe the whole app to i18next language changes and lazy-locale loads, so
  // render-time translations resolved outside React (Attribute label getters,
  // value functions, date/duration helpers) re-render when the language switches
  // or a non-English catalog chunk finishes loading.
  const { t } = useTranslation()
  const { insets: safeArea } = useSafeArea()
  // While an app-wide bar shows, the bars keep clear of the phone's status bar and the panels start below them
  // (components/TopBars): the panels get no top inset of their own, or the space is left twice.
  const [topBars, setTopBars] = useState(false)
  const insets = useMemo(() => (topBars ? { ...safeArea, top: 0, topPx: '' } : safeArea), [topBars, safeArea])
  const location = useLocation()
  const terminalRoute = useRouteMatch(TERMINAL_PATH)
  const hideSplashScreen = useCapacitor()
  const authInitialized = useSelector((state: State) => state.auth.initialized)
  const authenticated = useSelector((state: State) => state.auth.authenticated)
  const user = useSelector((state: State) => state.auth.user)
  const installed = useSelector((state: State) => state.binaries.installed)
  const waitMessage = useSelector((state: State) => state.ui.waitMessage)
  const adminMode = useSelector((state: State) => selectIsAdminRouteMode(state, location.pathname))
  const showOrgs = useSelector(selectShowOrganizations) && !adminMode
  const chatEnabled = useChatEnabled()
  const chatDocked = useChatDocked()
  // In an app, the machine the page runs on (services/thisDevice); null in a plain browser.
  const thisDevice = useThisDevice()
  // organization.initialized flips exactly when the user's license limits have been parsed,
  // so it is the one signal that chatEnabled has been RESOLVED rather than merely not yet loaded
  const chatEntitlementResolved = useSelector((state: State) => state.organization.initialized)
  const sidebarWidth = useSidebarWidth(showOrgs)
  const reseller = useSelector(selectResellerRef)
  const dispatch = useDispatch<Dispatch>()
  // Breakpoints measure the EFFECTIVE width — the window minus the docked chat
  // column — so opening or widening the chat reflows the app (sidebar → hamburger,
  // two panels → one) exactly the way shrinking the window does
  const { hideSidebar, singlePanel, triplePanel, mobile } = useLayoutBreakpoints()
  const isRootMenu = location.pathname.match(REGEX_FIRST_PATH)?.[0] === location.pathname
  const showBottomMenu = !terminalRoute && (mobile || browser.isMobile) && isRootMenu && hideSidebar
  const needsUserHydration = authenticated && !user
  const signedOut = !authInitialized || !authenticated
  // Not for a window that shows no service: a terminal, the chat, or a sign-in on its way elsewhere.
  const servicePages = !terminalRoute && !isChatPopout && !location.pathname.startsWith('/endpoint-sign-in')
  useLocalAgent(!signedOut && !!user && servicePages)

  const layout: ILayout = {
    insets,
    mobile,
    showOrgs,
    hideSidebar,
    showBottomMenu,
    singlePanel,
    triplePanel,
    sidePanelWidth: sidebarWidth,
  }

  useEffect(() => {
    hideSplashScreen()
  }, [])

  useEffect(() => {
    dispatch.ui.set({ layout })
  }, [insets, mobile, showOrgs, hideSidebar, showBottomMenu, singlePanel, triplePanel, sidebarWidth])

  if (waitMessage)
    return (
      <Page>
        <LoadingMessage message={`Please wait, ${waitMessage}...`} />
      </Page>
    )

  if (!authInitialized || needsUserHydration)
    return (
      <Page>
        {reseller ? (
          <LoadingMessage logo={<ResellerLogo reseller={reseller} />} spinner />
        ) : (
          <LoadingMessage logo={<Logo color="alwaysWhite" />} invert spinner />
        )}
      </Page>
    )

  // Signed out in an app: This device, which works with no sign-in and no network, the sign-in on it
  // (components/ThisDeviceApp) — and offline, no dialog over it saying the internet is required: it is not.
  // thisDevice is undefined only while the bridge is still being asked, which the sign-in did first.
  if (signedOut && thisDevice)
    return (
      <Page offlineDialog={false}>
        <ThisDeviceApp layout={layout} />
      </Page>
    )

  if (signedOut && thisDevice === undefined)
    return (
      <Page>
        <LoadingMessage logo={<Logo color="alwaysWhite" />} invert spinner />
      </Page>
    )

  if (signedOut)
    return (
      <Page>
        <SignInPage layout={layout} />
      </Page>
    )

  if (!installed)
    return (
      <Page>
        <InstallationNotice />
      </Page>
    )

  if (terminalRoute && !isChatPopout)
    return (
      <PersistGate persistor={persistor} loading={<LoadingMessage message="Restoring state..." />}>
        <Router layout={layout} />
      </PersistGate>
    )

  return (
    <Page>
      <TopBars insets={safeArea} onShown={setTopBars}>
        <ViewAsBanner />
        <AnnouncementBanner />
        <ShellGrantNotice bar />
      </TopBars>
      <PersistGate persistor={persistor} loading={<LoadingMessage message="Restoring state..." />}>
        {/* isChatPopout is a boot constant, but ?chatPopout is USER-CONTROLLED: an authenticated
            user without the ai-agent license can land here directly, so the entitlement gate the
            dock and the header obey applies here too — ChatWindow, and the agent requests its sync
            hook fires on mount, exist only behind it. Not-yet-enabled is NOT the else-branch: that
            would flash the full app into the popup. Until the license is known the window waits;
            once the limits have loaded and the feature is still absent it says so, rather than
            spinning forever or assuming every flagged URL came from the gated Pop out action. */}
        {isChatPopout ? (
          chatEnabled ? (
            <React.Suspense fallback={null}>
              <ChatWindow />
            </React.Suspense>
          ) : (
            <LoadingMessage
              spinner={!chatEntitlementResolved}
              message={
                chatEntitlementResolved ? t('chat.notLicensed', "Remote.It Agent isn't enabled for you.") : undefined
              }
            />
          )
        ) : (
          <>
            <Box
              sx={{
                flexGrow: 1,
                position: 'relative',
                display: 'flex',
                overflow: 'hidden',
                flexDirection: 'row',
              }}
            >
              {/* The app side owns its own chrome. Beside a docked chat the bottom menu stacks in
                  this column with the sidebar and pages, so the chat is a full-height column BESIDE
                  all three. An overlaid chat fills this row instead, so the menu moves below the row
                  and stays in reach as the chat's tab. */}
              <Box
                sx={{
                  flexGrow: 1,
                  minWidth: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  overflow: 'hidden',
                }}
              >
                <Box
                  sx={{
                    flexGrow: 1,
                    minHeight: 0,
                    display: 'flex',
                    flexDirection: 'row',
                    alignItems: 'start',
                    justifyContent: 'start',
                  }}
                >
                  {hideSidebar ? <SidebarMenu /> : <Sidebar layout={layout} />}
                  <Pages layout={layout} />
                  <SectionMemory />
                </Box>
                {showBottomMenu && chatDocked && <BottomMenu layout={layout} />}
              </Box>
              {chatEnabled && (
                <React.Suspense fallback={null}>
                  <ChatPanel />
                </React.Suspense>
              )}
            </Box>
            {showBottomMenu && !chatDocked && <BottomMenu layout={layout} />}
          </>
        )}
        {!isChatPopout && <AnnouncementDialog />}
        {!isChatPopout && <AccessUpgradeDialog />}
      </PersistGate>
    </Page>
  )
}

const SectionMemory: React.FC = () => {
  useRememberSectionPage()
  useForgetSectionList()
  return null
}

const Pages: React.FC<{ layout: ILayout }> = ({ layout }) => {
  const list = useSectionList()
  return list.section ? (
    <Panel layout={layout}>
      <SectionPages section={list.section} />
    </Panel>
  ) : (
    <Router layout={layout} />
  )
}
