import './polyfills'
import React from 'react'
import Controller from './services/Controller'
import browser from './services/browser'
import brand from '@common/brand/config'
import { App } from './components/App'
import { dispatch, store } from './store'
import { ErrorBoundary } from './components/ErrorBoundary'
import { createRoot } from 'react-dom/client'
import { CssBaseline } from '@mui/material'
import { Provider } from 'react-redux'
import { Layout } from './components/Layout'
import heartbeat from './services/Heartbeat'
import { liveAuthCallback } from './models/auth'
import { oidcBootTab, oidcFlowPending, oidcFollowAddress } from './services/oidc'
import { TabRouter } from './components/TabRouter'
import { isChatPopout } from './services/chatPopout'
import analytics from './services/analytics'
import './i18n'
import './initializeCommon'
import './services/Controller'
import { EMBEDDED } from './constants'
import { registerHttpBridge } from './services/thisDeviceHttp'
import { registerCapacitorBridge } from './services/thisDeviceCapacitor'
import { startTitleBar } from './services/titleBar'

// Every module has arrived: index.html's boot watchdog stands down.
;(window as Window & { __appBooted?: boolean }).__appBooted = true

// The bridge to the machine (services/thisDevice), before anything asks for it — the sign-in asks first (models/auth
// init): a phone shell's ThisDevice plugin, or in the embedded build the menu app's, over its local server; none in a
// browser or the prod mobile app.
if (!registerCapacitorBridge() && EMBEDDED) registerHttpBridge(browser.isMobile)
startTitleBar()
// The theme before anyone signs in: This device on a phone is used signed out, its status bar and colors the theme's.
dispatch.ui.startTheme()

declare const window: Window & { authCallback?: typeof liveAuthCallback; authFlowPending?: typeof oidcFlowPending }

if (browser.environment() !== 'development') analytics.initialize()
document.title = `${brand.appName} Application`

// Which account this tab is, from its address or its own record, before the router reads the address (services/oidc).
oidcBootTab()
oidcFollowAddress()

const root = createRoot(document.getElementById('root')!)
root.render(
  <ErrorBoundary store={store}>
    <Provider store={store}>
      <Layout>
        <CssBaseline />
        <TabRouter>
          <App />
        </TabRouter>
      </Layout>
    </Provider>
  </ErrorBoundary>
)

heartbeat.init()
Controller.init()
// Called by the desktop main process (ElectronApp)
if (browser.isElectron && !isChatPopout) {
  window.authCallback = liveAuthCallback
  window.authFlowPending = oidcFlowPending
}
