import structuredClone from '@ungap/structured-clone'
import { emit } from '../services/Controller'
import { StatusBar, Style } from '@capacitor/status-bar'
import { RootModel } from '.'
import { isDarkMode } from '../styling/theme'
import i18n, { resolveLanguage, LanguageMode } from '../i18n'
import { Settings as LuxonSettings } from 'luxon'
import { NoticeProps } from '../components/Notice'
import { createModel } from '@rematch/core'
import { OAUTH_ISSUER, SIDEBAR_WIDTH, CHAT_PANEL_WIDTH } from '../constants'
import { selectActiveAccountId } from '../selectors/accounts'
import browser, { getLocalStorage, setLocalStorage } from '../services/browser'
import type { UploadPhase } from '../services/directUpload'
import type { NavPageId, NavSectionId } from '../helpers/navSections'

export const DEFAULT_INTERFACE = 'searching'

const SAVED_ACROSS_LOGOUT = [
  'apis',
  'panelWidth',
  'poppedBubbles',
  'expireBubbles',
  'guidesResetDate',
  'themeMode',
  'language',
  'accordion',
  'drawerMenu',
  'drawerAccordion',
  'collapsed',
  'columns',
  'columnWidths',
  'limitsOverride',
  'defaultService',
  'testUI',
  'deviceSessions',
  'virtualDevices',
  'localPortsOnPhone',
  'proxyFleet',
  'chatPreview',
  'chatSample',
  'updateNoticeCleared',
  'deviceTimeSeries',
  'serviceTimeSeries',
  'showDesktopNotice',
  'logsFilters',
  'chatOpen',
  'chatWidth',
  'chatPoppedOut',
  'sectionPage',
]

export type UIState = {
  themeMode: 'light' | 'dark' | 'system'
  themeDark: boolean
  language: LanguageMode
  testUI?: 'ON' | 'HIGHLIGHT'
  // Test UI → Experimental: the device-session features (useDeviceSessions)
  deviceSessions?: boolean
  // Test UI → Experimental: virtual devices (useVirtualDevices)
  virtualDevices?: boolean
  // Test UI → Experimental: offer local ports on an iPhone whose app does not say they work (services/localPorts)
  localPortsOnPhone?: boolean
  // Test UI → Experimental: which proxies connections and connect links ask for; none, the API stage's default
  proxyFleet?: 'LEGACY' | 'CONNECTD'
  // Test UI → AI agent: show the chat without the licence (useChatEnabled)
  chatPreview?: boolean
  // Test UI → AI agent: fill the chat with a sample conversation (models/chatSample)
  chatSample?: boolean
  apis: {
    switchApi?: boolean
    apiGraphqlURL?: string
    webSocketURL?: string
    apiURL?: string
    // Test UI: point the Remote.It AI chat at a deployed agent (https only)
    agentURL?: string
    issuer?: string
    customTarget?: boolean
    apnsEnvironment?: IApnsEnvironment
  }
  layout: ILayout
  silent: string | null
  selected: IDevice['id'][]
  selectionAnchor?: IDevice['id']
  connected: boolean
  offline?: { severity: NoticeProps['severity']; title: string; message: NoticeProps['children'] }
  waitMessage?: string
  claiming: boolean
  fetching: boolean
  destroying: boolean
  transferring: boolean
  deleteAccount: boolean
  routingLock?: IRouteType
  routingMessage?: string
  sidebarMenu: boolean
  drawerMenu: 'FILTER' | 'COLUMNS' | null
  drawerAccordion: string | number
  columns: string[]
  columnWidths: ILookup<number>
  collapsed: string[]
  limitsOverride: ILookup<boolean>
  globalTooltip?: IGlobalTooltip
  defaultService: ILookup<string | null>
  defaultSelection: ILookup<ILookup<string | undefined>>
  registrationCommand?: string
  registrationCode?: string
  redirect?: string
  restoring: boolean
  scanEnabled: boolean
  scanLoading: { [interfaceName: string]: boolean }
  scanTimestamp: { [interfaceName: string]: number }
  scanInterface: string
  setupBusy: boolean
  setupAdded?: Partial<IService>
  setupRegisteringDevice: boolean
  setupDeletingDevice: boolean
  setupAddingService: boolean
  setupDeletingService?: string
  setupServiceBusy?: string
  setupServicesCount: number
  setupServicesNew: boolean
  setupServicesLimit: number
  successMessage: React.ReactNode
  noticeMessage: React.ReactNode
  errorMessage: React.ReactNode
  panelWidth: ILookup<number>
  chatOpen: boolean
  chatWidth: number
  chatPoppedOut: boolean
  sectionPage: Partial<Record<NavSectionId, NavPageId>>
  poppedBubbles: string[]
  /** WHEN the user last chose "dismiss all", as a timestamp — not whether they did.
   *  A bubble introduced after that moment still gets shown. `true` is the legacy
   *  value from when this was a permanent flag; GuideBubble reads it as a dismissal
   *  dated to the release that changed this. */
  expireBubbles: number | boolean
  /** WHEN the user last chose "Reset interactive guides". The cohort gate uses
   *  max(account created, this) — so an explicit reset re-onboards even accounts
   *  that predate the guides, while guides cohort-dated after the reset stay gated. */
  guidesResetDate?: number
  confirm?: { id: string; callback: () => void }
  accordion: ILookup<boolean>
  autoConnect?: string // the service a connection was asked for on arrival at its page
  // A connection whose address anyone who has it could open, asked about before it is started
  // (components/PublicAddressConfirm), and the service's name as the question says it.
  publicAddressAsked?: { connection: IConnection; name: string }
  autoLaunch?: string
  autoCopy: boolean
  updateNoticeCleared?: number
  showRestoreModal: boolean
  deviceTimeSeries?: ITimeSeriesOptions
  serviceTimeSeries?: ITimeSeriesOptions
  connectThisDevice: boolean
  showDesktopNotice: boolean
  scriptForm?: IFileForm
  // percent is absent for the /file/upload fallback: one POST, neither measured nor cancellable.
  fileUpload?: { phase: UploadPhase; percent?: number }
  scriptRunForms: ILookup<IFileForm>
  logsFilters: LogsFiltersByAccount
  announcementPresentationTest?: number
  announcementsFetched: boolean
}

export const defaultState: UIState = {
  themeMode: 'system',
  themeDark: isDarkMode(),
  language: 'system',
  testUI: undefined,
  deviceSessions: undefined,
  virtualDevices: undefined,
  localPortsOnPhone: undefined,
  proxyFleet: undefined,
  chatPreview: undefined,
  chatSample: undefined,
  apis: {},
  layout: {
    mobile: false,
    showOrgs: false,
    hideSidebar: false,
    singlePanel: false,
    triplePanel: false,
    sidePanelWidth: SIDEBAR_WIDTH,
    showBottomMenu: false,
    insets: { top: 0, left: 0, bottom: 0, right: 0, topPx: '', bottomPx: '', leftPx: '', rightPx: '' },
  },
  silent: null,
  selected: [],
  selectionAnchor: undefined,
  connected: false,
  offline: undefined,
  waitMessage: undefined,
  claiming: false,
  fetching: false,
  destroying: false,
  transferring: false,
  deleteAccount: false,
  routingLock: undefined,
  routingMessage: undefined,
  sidebarMenu: false,
  drawerMenu: null,
  drawerAccordion: 'sort',
  columns: [
    'deviceName',
    'status',
    'deviceTimeSeries',
    'tags',
    'services',
    'serviceName',
    'serviceState',
    'serviceStatus',
    'serviceAction',
    'serviceTimeSeries',
  ],
  columnWidths: {},
  collapsed: [],
  limitsOverride: {},
  globalTooltip: undefined,
  defaultService: {},
  defaultSelection: {},
  registrationCommand: undefined,
  registrationCode: undefined,
  redirect: undefined,
  restoring: false,
  scanEnabled: true,
  scanLoading: {},
  scanTimestamp: {},
  scanInterface: DEFAULT_INTERFACE,
  setupBusy: false,
  setupAdded: undefined,
  setupRegisteringDevice: false,
  setupDeletingDevice: false,
  setupServiceBusy: undefined,
  setupDeletingService: undefined,
  setupAddingService: false,
  setupServicesCount: 0,
  setupServicesNew: true,
  setupServicesLimit: 100,
  successMessage: '',
  noticeMessage: '',
  errorMessage: '',
  panelWidth: {},
  chatOpen: true,
  chatWidth: CHAT_PANEL_WIDTH,
  chatPoppedOut: false,
  sectionPage: {},
  poppedBubbles: [],
  expireBubbles: false,
  guidesResetDate: undefined,
  accordion: { config: false, configConnected: false, options: false, service: false, networks: false, logs: false },
  confirm: undefined,
  autoConnect: undefined,
  publicAddressAsked: undefined,
  autoLaunch: undefined,
  autoCopy: false,
  updateNoticeCleared: undefined,
  showRestoreModal: false,
  deviceTimeSeries: undefined,
  serviceTimeSeries: undefined,
  connectThisDevice: false,
  showDesktopNotice: true,
  scriptForm: undefined,
  fileUpload: undefined,
  scriptRunForms: {},
  logsFilters: {},
  announcementPresentationTest: undefined,
  announcementsFetched: false,
}

// Whether the system's light or dark is followed already (followScheme): once for the page's life, whoever signs in or
// out and however often.
let schemeFollowed = false
const followScheme = (setTheme: () => void) => {
  if (schemeFollowed) return
  schemeFollowed = true
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', setTheme)
}

export default createModel<RootModel>()({
  state: { ...defaultState },
  effects: dispatch => ({
    /* The theme as the app starts, signed in or not — This device on a phone is used signed out: the one kept here (the
       app's own, signed out) applied, the page's colors and a phone's status bar, and the system's light or dark
       followed from now on. A sign-in restores its own (init, restoreState). */
    async startTheme(_: void, state) {
      followScheme(() => dispatch.ui.setTheme(undefined))
      await dispatch.ui.setTheme(getLocalStorage(state, 'ui-themeMode') || undefined)
    },
    async init() {
      console.log('UI INIT')
      followScheme(() => dispatch.ui.setTheme(undefined))
      await dispatch.ui.restoreState()
    },
    async restoreState(_: void, state) {
      let states: ILookup<any> = {}
      SAVED_ACROSS_LOGOUT.forEach(key => {
        const value = getLocalStorage(state, `ui-${key}`)
        if (value !== null) {
          if (typeof value === 'object' && !Array.isArray(value)) states[key] = { ...state.ui[key], ...value }
          else states[key] = value
        }
      })
      console.log('RESTORE UI STATE', states)
      states = migrateColumnStates(states)
      states = migrateApiTarget(states)
      dispatch.ui.set(states)
      // The account's own theme, or the default where it keeps none: never the one in force before it (the app's own,
      // signed out), which setTheme would keep as the account's.
      dispatch.ui.setTheme(states.themeMode || defaultState.themeMode)
      dispatch.ui.setLanguage(states.language)
    },
    async setupUpdated(count: number, state) {
      if (count !== state.ui.setupServicesCount) {
        dispatch.ui.updated()
        dispatch.ui.set({ setupServicesCount: count, setupAdded: undefined, setupServicesNew: true })
      }
    },
    async clearAutoLaunch(connectionId: string, state) {
      if (state.ui.autoLaunch === connectionId) dispatch.ui.set({ autoLaunch: undefined })
    },
    async setTheme(themeMode: UIState['themeMode'] | void, state) {
      themeMode = themeMode || state.ui.themeMode
      const themeDark = isDarkMode(themeMode)
      dispatch.ui.setPersistent({ themeMode })
      dispatch.ui.set({ themeDark })
      if (browser.isAndroid) StatusBar.setStyle({ style: themeDark ? Style.Dark : Style.Light })
    },
    async setLanguage(language: UIState['language'] | void, state) {
      language = language || state.ui.language
      const resolved = resolveLanguage(language)
      dispatch.ui.setPersistent({ language })
      LuxonSettings.defaultLocale = resolved
      if (i18n.resolvedLanguage !== resolved) i18n.changeLanguage(resolved)
      // Sync the resolved code to the Electron main process (tray/menu/dialogs).
      if (browser.isElectron) {
        const { preferences } = state.backend
        if (preferences.language !== resolved) emit('preferences', { language: resolved })
      }
    },
    async resizeColumn(params: { id: string; width: number }, state) {
      const columnWidths = { ...state.ui.columnWidths, [params.id]: params.width }
      console.log('SET COLUMN WIDTHS', columnWidths)
      dispatch.ui.setPersistent({ columnWidths })
    },
    async pop(bubble: string, state) {
      if (state.ui.poppedBubbles.includes(bubble)) return
      let poppedBubbles = [...state.ui.poppedBubbles]
      poppedBubbles.push(bubble)
      dispatch.ui.setPersistent({ poppedBubbles })
    },
    async popAll(_: void) {
      // Dated, so this only opts out of the guides that exist TODAY — a single
      // click should not silently cancel every future feature's onboarding.
      dispatch.ui.setPersistent({ expireBubbles: Date.now() })
    },
    async resetHelp(_: void) {
      dispatch.ui.setPersistent({
        poppedBubbles: [...defaultState.poppedBubbles],
        expireBubbles: false,
        // An explicit reset treats the account as new from this moment, so even
        // accounts that predate the guides get onboarded again
        guidesResetDate: Date.now(),
      })
    },
    async accordion(params: ILookup<boolean>, state) {
      const accordion = { ...state.ui.accordion, ...params }
      dispatch.ui.setPersistent({ accordion })
    },
    async setDefaultService({ deviceId, serviceId }: { deviceId: string; serviceId: string | null }, state) {
      const all = { ...state.ui.defaultService }
      all[deviceId] = serviceId
      dispatch.ui.setPersistent({ defaultService: all })
    },
    async setDefaultSelected({ key, value, accountId }: { key: string; value?: string; accountId?: string }, state) {
      const id = accountId || selectActiveAccountId(state)
      let defaultSelection = structuredClone(state.ui.defaultSelection)
      defaultSelection[id] = defaultSelection[id] || {}
      defaultSelection[id][key] = value
      dispatch.ui.set({ defaultSelection })
    },
    async setLogsFilter(
      {
        accountId,
        context,
        eventTypes,
      }: {
        accountId?: string
        context: LogsFilterContext
        eventTypes?: IEventType[]
      },
      state
    ) {
      const id = accountId || selectActiveAccountId(state)
      if (!id) return

      const logsFilters = structuredClone(state.ui.logsFilters)
      logsFilters[id] = logsFilters[id] || {}
      logsFilters[id][context] = { eventTypes }
      dispatch.ui.setPersistent({ logsFilters })
    },
    async setPersistent(params: ILookup<any>, state) {
      dispatch.ui.set(params)
      Object.keys(params).forEach(key => {
        if (SAVED_ACROSS_LOGOUT.includes(key)) setLocalStorage(state, `ui-${key}`, params[key])
      })
    },
    async deprecated() {
      if (!browser.isElectron) return
      dispatch.ui.set({
        errorMessage: i18n.t('notices:version.unsupported', {
          defaultValue: 'This version of Desktop is no longer supported. It should auto update shortly.',
        }),
      })
      emit('preferences', { autoUpdate: true })
    },
  }),
  reducers: {
    set(state: UIState, params: Partial<UIState>) {
      Object.keys(params).forEach(key => (state[key] = params[key]))
      return state
    },
    updated(state: UIState) {
      state.setupBusy = false
      state.setupAddingService = false
      state.setupServiceBusy = undefined
      state.restoring = false
      return state
    },
    reset(state: UIState) {
      state = { ...defaultState }
      return state
    },
  },
})

// Overrides saved before they carried a login server cannot be trusted on any stage: one account's
// stage switch cannot reach another account's saved settings.
function migrateApiTarget(states: ILookup<any>): ILookup<any> {
  const apis = states.apis
  const chosen = apis?.switchApi || apis?.apiGraphqlURL || apis?.webSocketURL || apis?.agentURL
  if (!chosen || apis.issuer === OAUTH_ISSUER) return states
  console.log('MIGRATE API TARGET from', apis.issuer ?? 'an unstamped save', apis.apiGraphqlURL)
  const cleared = { switchApi: false, customTarget: false, apiGraphqlURL: '', webSocketURL: '', agentURL: '' }
  return { ...states, apis: { ...apis, ...cleared, issuer: OAUTH_ISSUER } }
}

function migrateColumnStates(states: ILookup<any>): ILookup<any> {
  if (!states.columns || states.columns.includes('serviceName')) return states
  console.log('MIGRATE COLUMN STATES')
  return {
    ...states,
    columns: [...states.columns, 'serviceName', 'serviceStatus', 'serviceState', 'serviceAction', 'serviceTimeSeries'],
  }
}
