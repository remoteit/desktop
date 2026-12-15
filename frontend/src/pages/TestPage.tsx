import React, { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import cloudSync from '../services/CloudSync'
import {
  TEST_HEADER,
  GRAPHQL_API,
  OAUTH_AGENT_RESOURCE,
  CLOUD_TREE_RE,
  APNS_ENVIRONMENT,
  LEGACY_GRAPHQL_RE,
  LEGACY_EVENTS_RE,
  STAGES,
  STAGE_NAMES,
  STAGE_PINNED,
  StageName,
  OAUTH_ISSUER,
  cloudTreeUrls,
  resourceForApiURL,
} from '../constants'
import { Dispatch, State } from '../store'
import { UIState } from '../models/ui'
import { Typography, List, ListItem, Divider } from '@mui/material'
import { getApiURL, getWebSocketURL } from '../helpers/apiHelper'
import { bindableResources } from '../services/permitteerAccount'
import { oidcAccessToken } from '../services/oidc'
import {
  isSecureAgentURL,
  startBackgroundEnrollment,
  backgroundStatus,
  backgroundDisable,
  AgentAuthError,
  BackgroundEnrollmentError,
} from '../services/agent'
import browser, { pendingWindow } from '../services/browser'
import pushNotifications from '../services/pushNotifications'
import { selectUserLimitsLookup, selectFeatures } from '../selectors/organizations'
import { getUserId } from '../selectors/state'
import { useSelector, useDispatch } from 'react-redux'
import { selectChatLicensed } from '../hooks/useChatEnabled'
import { InlineTextFieldSetting } from '../components/InlineTextFieldSetting'
import { ListItemSetting } from '../components/ListItemSetting'
import { SelectSetting } from '../components/SelectSetting'
import { ListItemRadio } from '../components/ListItemRadio'
import { Container } from '../components/Container'
import { Confirm } from '../components/Confirm'
import { PortalUI } from '../components/PortalUI'
import { Title } from '../components/Title'
import { Quote } from '../components/Quote'
import { emit } from '../services/Controller'
import sleep from '../helpers/sleep'
import { selectVirtualDevicesSetting } from '../hooks/useVirtualDevices'
import { resetVirtualDevicesMode } from '../services/graphQLVirtualDevices'
import { selectDeviceSessionsSetting } from '../hooks/useDeviceSessions'
import { selectActiveAccountId } from '../selectors/accounts'

const cloudPair = (key: string, name: string, tree: string) => ({
  key,
  name,
  ...cloudTreeUrls(tree),
  resources: [tree],
})
const host = (url: string) => new URL(url).host

export const TestPage: React.FC = () => {
  const { t } = useTranslation()
  const dispatch = useDispatch<Dispatch>()
  const accountId = useSelector(selectActiveAccountId)
  const [testHeader, setTestHeader] = useState<string>(window.localStorage.getItem(TEST_HEADER) || '')
  const { tests, informed } = useSelector((state: State) => state.plans)
  const apis = useSelector((state: State) => state.ui.apis)
  const testUI = useSelector((state: State) => state.ui.testUI)
  const featureValues = useSelector(selectUserLimitsLookup)
  const features = useSelector((state: State) => selectFeatures(state, getUserId(state)))
  const overrides = useSelector((state: State) => state.ui.limitsOverride)

  async function setAPIPreferences(values: UIState['apis']) {
    await dispatch.ui.setPersistent({ apis: { ...apis, ...values, issuer: OAUTH_ISSUER } })
  }

  const apnsEnvironment = pushNotifications.apnsEnvironment()

  async function setApnsEnvironment(value: IApnsEnvironment) {
    await setAPIPreferences({ apnsEnvironment: value === APNS_ENVIRONMENT ? undefined : value })
    pushNotifications.refresh()
  }

  // The stage-pair switcher (D10+D11a, permitteer docs/remoteit-desktop-login.md 4c).
  // The options come FROM the AS: the client's own allowlist joined to registry names, so the
  // picker and the mint-time guardrail can never disagree. Identifiers group into stage pairs
  // (graphql + events); one selection sets BOTH URLs and mints BOTH audiences immediately, so
  // an illegal target fails here with a legible error, never as ambient 403s an hour later.
  const [targets, setTargets] = useState<Array<{ identifier: string; name: string }>>([])
  const [mintError, setMintError] = useState<string>('')
  const [agentError, setAgentError] = useState<string>('')

  // Background work (permitteer docs/remoteit-ai-agent.md D6): the agent's own, narrower
  // grant — enrollment is a browser ceremony at the AS; this page only reads/ends it. (The
  // one UI entry point for it: without this control startBackgroundEnrollment/backgroundStatus
  // have no caller and the workflow cannot be enabled.)
  // Behind the chat's licence gate: without it the section is not shown and the agent service is
  // not asked anything. This toggle is a convenience, not the grant's only door: the background
  // grant is an OAuth grant held at the AS for the agent's own client, and Account → Connected Apps
  // (not gated on the licence) lists and revokes it — killing every token minted from it — whether
  // or not the user still has Remote.It AI, and whether or not the agent service answers.
  const chatEnabled = useSelector(selectChatLicensed)
  const chatPreview = useSelector((state: State) => !!state.ui.chatPreview)
  const chatSample = useSelector((state: State) => !!state.ui.chatSample)
  const deviceSessions = useSelector(selectDeviceSessionsSetting)
  const virtualDevices = useSelector(selectVirtualDevicesSetting)
  const localPortsOnPhone = useSelector((state: State) => !!state.ui.localPortsOnPhone)
  const proxyFleet = useSelector((state: State) => state.ui.proxyFleet)
  const [backgroundEnrolled, setBackgroundEnrolled] = useState<boolean | undefined>(undefined)
  useEffect(() => {
    if (chatEnabled) backgroundStatus().then(setBackgroundEnrolled)
  }, [chatEnabled])
  const [backgroundError, setBackgroundError] = useState<string>('')
  const backgroundErrorMessage = (error: unknown) => {
    if (error instanceof AgentAuthError)
      return t('testPage.backgroundWorkSignIn', 'The agent refused your sign-in. Sign in again, then turn this on.')
    if (error instanceof BackgroundEnrollmentError && error.reason === 'unsupported')
      return t('testPage.backgroundWorkUnsupported', 'The agent service cannot turn this on yet. Try again later.')
    if (error instanceof BackgroundEnrollmentError && error.reason === 'forbidden')
      return t('testPage.backgroundWorkForbidden', 'The agent service does not allow background work for you.')
    return t('testPage.backgroundWorkFailed', 'Could not reach the agent service. Try again.')
  }
  // Called straight from the click: the tab must open before the first await (pendingWindow).
  async function connectBackground() {
    setBackgroundError('')
    const tab = pendingWindow()
    try {
      const url = await startBackgroundEnrollment()
      if (!(await tab.open(url))) {
        setBackgroundError(
          t(
            'testPage.backgroundWorkBlocked',
            'Could not open the consent page in your browser. If pop-ups are blocked, allow them and try again.'
          )
        )
        return
      }
    } catch (error) {
      tab.close()
      setBackgroundError(backgroundErrorMessage(error))
      return
    }
    // The ceremony finishes in the browser — poll briefly for the verdict.
    for (let i = 0; i < 30; i++) {
      await sleep(2000)
      if (await backgroundStatus()) break
    }
    setBackgroundEnrolled(await backgroundStatus())
  }
  async function disableBackground() {
    setBackgroundError('')
    await backgroundDisable()
    setBackgroundEnrolled(await backgroundStatus())
  }
  useEffect(() => {
    bindableResources().then(setTargets)
  }, [])

  // `resources` is what we MINT for, kept apart from the URLs we CALL because the two front shapes
  // disagree about that. A legacy stage is two hosts and two identifiers (graphql + events); a
  // unified-front stage is ONE identifier with both as paths inside it. Keyed by shape AND stage,
  // never stage alone: a client allowed both — which every dev client is, mid-migration — would
  // otherwise collide the two into one row that describes neither.
  type StagePair = { key: string; name: string; graphql?: string; ws?: string; resources: string[] }
  const stagePairs: StagePair[] = React.useMemo(() => {
    const pairs = new Map<string, StagePair>()
    const at = (key: string, name: string) => pairs.get(key) || { key, name, resources: [] }
    for (const target of targets) {
      // The UNIFIED FRONT (graphql-permitteer docs/CLOUD-EDGE.md). The identifier is not a URL to
      // call: graphql and the socket hang off it, and one audience covers both.
      const cloud = target.identifier.match(CLOUD_TREE_RE)
      if (cloud) {
        const key = `cloud:${cloud[1] || 'prod'}`
        pairs.set(key, cloudPair(key, target.name, target.identifier))
        continue
      }
      const gql = target.identifier.match(LEGACY_GRAPHQL_RE)
      const ws = target.identifier.match(LEGACY_EVENTS_RE)
      if (!gql && !ws) continue // account-api entries are not switch targets
      const stage = (gql?.[1] ?? ws?.[1]) || 'prod'
      const key = `legacy:${stage}`
      const pair = at(key, stage)
      if (gql) {
        pair.graphql = target.identifier
        pair.name = target.name
      } else pair.ws = target.identifier
      pair.resources = [...pair.resources, target.identifier]
      pairs.set(key, pair)
    }
    return [...pairs.values()].filter(pair => pair.graphql)
  }, [targets])

  // Which radio is lit. The override flag is DERIVED from the choice — selecting the stage
  // this build ships with is the same thing the old "Override default APIs" switch expressed,
  // so the switch is gone and `switchApi` is set from here. `customMode` is held locally because a hand-typed URL
  // may coincide with a registered stage, and the choice should not silently jump to it.
  // Compare on the URL the app actually CALLS, not on the audience it mints for. Those were the
  // same string until the unified front, where the build's resource (…/api) matches no row's URL
  // (…/api/graphql) — so every radio read unchecked and the picker looked broken.
  const currentGraphql = getApiURL()
  // Each row names the login server it is signed by. A row of the running one switches in place; a
  // stage row of another one is a stage switch, which signs out. Stage rows win a shared URL.
  type Row = StagePair & { issuer: string; stage?: StageName }
  const rows: Row[] = [
    ...(STAGE_PINNED ? [] : STAGE_NAMES).map(stage => ({
      ...cloudPair(`stage:${stage}`, STAGES[stage].name, STAGES[stage].api),
      issuer: STAGES[stage].issuer,
      stage,
    })),
    ...stagePairs.map(pair => ({ ...pair, issuer: OAUTH_ISSUER })),
  ].filter((row, index, all) => all.findIndex(other => other.graphql === row.graphql) === index)
  const reachable = rows.filter(row => row.issuer === OAUTH_ISSUER)
  const [customMode, setCustomMode] = useState<boolean | undefined>(undefined)
  const customSelected =
    customMode ??
    (!!apis.customTarget ||
      (!!apis.switchApi && stagePairs.length > 0 && !reachable.some(row => row.graphql === currentGraphql)))
  const [pendingStage, setPendingStage] = useState<StageName | undefined>(undefined)
  const pending = pendingStage && STAGES[pendingStage]

  function selectRow(row: Row) {
    if (row.issuer === OAUTH_ISSUER) selectStage(row)
    else if (row.stage) setPendingStage(row.stage)
  }

  async function selectCustom() {
    setMintError('')
    setCustomMode(true)
    await setAPIPreferences({
      switchApi: true,
      customTarget: true,
      apiGraphqlURL: apis.apiGraphqlURL || getApiURL() || '',
      webSocketURL: apis.webSocketURL || getWebSocketURL() || '',
    })
  }

  async function selectStage(pair: StagePair) {
    setMintError('')
    setCustomMode(false)
    const isDefault = pair.graphql === GRAPHQL_API
    await setAPIPreferences({
      switchApi: !isDefault,
      customTarget: false,
      apiGraphqlURL: pair.graphql!,
      agentURL: '',
      ...(pair.ws ? { webSocketURL: pair.ws } : {}),
    })
    try {
      // One mint per RESOURCE, which is two on a legacy stage and one on the unified front — where
      // asking for the socket URL separately would answer invalid_target, correctly.
      if (!isDefault) for (const resource of pair.resources) await oidcAccessToken(resource)
      cloudSync.all()
    } catch (error) {
      setMintError(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <Container
      header={
        <Typography variant="h1">
          <Title>{t('testPage.title', 'Test settings')}</Title>
        </Typography>
      }
    >
      <Typography variant="subtitle1">{t('testPage.testOptions', 'Test Options')}</Typography>
      <List>
        <ListItemSetting
          hideIcon
          label={t('testPage.disableTestUI', 'Disable Test UI')}
          subLabel={t(
            'testPage.disableTestUIHint',
            'To re-enable the alpha UI you will have to select the Avatar menu while holding alt-shift.'
          )}
          onClick={() => {
            dispatch.ui.setPersistent({ testUI: undefined })
            emit('preferences', { allowPrerelease: false })
          }}
        />
        <ListItemSetting
          hideIcon
          label={t('testPage.hideTestUIBackgrounds', 'Hide test UI backgrounds')}
          toggle={testUI === 'ON'}
          onClick={() => dispatch.ui.setPersistent({ testUI: testUI === 'HIGHLIGHT' ? 'ON' : 'HIGHLIGHT' })}
        />
        <ListItemSetting
          hideIcon
          label={t('testPage.showLatestAnnouncement', 'Show latest announcement')}
          subLabel={t(
            'testPage.showLatestAnnouncementHint',
            'Previews the latest announcement without changing its read status.'
          )}
          onClick={() => {
            dispatch.ui.set({ announcementPresentationTest: Date.now() })
            dispatch.announcements.fetch().catch(error => console.warn('Failed to refresh announcements', error))
          }}
        />
        <ListItemSetting
          hideIcon
          label={t('testPage.clearViewedAnnouncements', 'Clear viewed announcements')}
          subLabel={t(
            'testPage.clearViewedAnnouncementsHint',
            'Marks all loaded announcements unread for this account.'
          )}
          onClick={() => dispatch.announcements.clearRead()}
        />
        <PortalUI>
          <InlineTextFieldSetting
            value={testHeader}
            label={t('testPage.addQueryHeader', 'Add query header')}
            displayValue={testHeader}
            placeholder={t('testPage.addQueryHeaderPlaceholder', 'Example: "key:value"')}
            multiline={false}
            resetValue=""
            maxLength={200}
            onSave={result => {
              window.localStorage.setItem(TEST_HEADER, result.toString())
              setTestHeader(result.toString())
            }}
            hideIcon
          />
        </PortalUI>
      </List>

      <Typography variant="subtitle1">{t('testPage.apiTarget', 'API Target')}</Typography>
      <List>
        {rows.map(row => (
          <ListItemRadio
            key={row.key}
            label={row.stage ? t('testPage.stageLabel', '{{name}} stage', { name: row.name }) : row.name}
            subLabel={
              row.stage
                ? [row.issuer, STAGES[row.stage].api, STAGES[row.stage].agent].map(host).join(' · ')
                : row.ws
                ? `${row.graphql} + events`
                : row.graphql
            }
            checked={!customSelected && row.issuer === OAUTH_ISSUER && currentGraphql === row.graphql}
            onClick={() => selectRow(row)}
          />
        ))}
        <ListItemRadio
          label={t('testPage.customAPITarget', 'Custom')}
          subLabel={t('testPage.customAPITargetHint', 'Point at a URL the authorization server has not registered.')}
          checked={customSelected}
          onClick={selectCustom}
        />
        {!!mintError && (
          <ListItem>
            <Typography variant="caption" color="error">
              {t('testPage.mintError', 'This target was refused at token mint: {{error}}', {
                error: mintError,
              })}
            </Typography>
          </ListItem>
        )}
        <ListItem>
          <Quote margin={null} indent="listItem" noInset>
            <List disablePadding>
              <InlineTextFieldSetting
                value={getApiURL()}
                label={t('testPage.customGraphQLURL', 'Custom GraphQL URL (advanced)')}
                disabled={!customSelected}
                resetValue={getApiURL()}
                maxLength={200}
                onSave={async result => {
                  const url = result.toString()
                  setMintError('')
                  await setAPIPreferences({ apiGraphqlURL: url })
                  try {
                    await oidcAccessToken(resourceForApiURL(url))
                  } catch (error) {
                    setMintError(error instanceof Error ? error.message : String(error))
                  }
                  cloudSync.all()
                }}
                hideIcon
              />
              <InlineTextFieldSetting
                value={getWebSocketURL()}
                label={t('testPage.customWebSocketURL', 'Custom WebSocket URL (advanced)')}
                disabled={!customSelected}
                resetValue={getWebSocketURL()}
                maxLength={200}
                onSave={url => setAPIPreferences({ webSocketURL: url.toString() })}
                hideIcon
              />
              <InlineTextFieldSetting
                value={apis.agentURL || OAUTH_AGENT_RESOURCE}
                label={t('testPage.agentURL', 'Agent service URL (advanced)')}
                disabled={!customSelected}
                resetValue={OAUTH_AGENT_RESOURCE}
                maxLength={200}
                onSave={result => {
                  const url = result.toString().trim()
                  if (url && !isSecureAgentURL(url)) {
                    setAgentError(t('testPage.agentURLInvalid', 'Agent service URL must start with https://'))
                    return
                  }
                  setAgentError('')
                  // Reset (or entering the default) CLEARS the override so agentURL() falls back to the
                  // /agent proxy (dev) or the stage's agent (build) — never pinning the OAuth audience as the transport.
                  setAPIPreferences({ agentURL: url === OAUTH_AGENT_RESOURCE ? '' : url })
                }}
                hideIcon
              />
              {!!agentError && (
                <ListItem>
                  <Typography variant="caption" color="error">
                    {agentError}
                  </Typography>
                </ListItem>
              )}
            </List>
          </Quote>
        </ListItem>
      </List>
      <Confirm
        open={!!pendingStage}
        onConfirm={() => {
          setPendingStage(undefined)
          if (pendingStage) dispatch.auth.switchStage(pendingStage)
        }}
        onDeny={() => setPendingStage(undefined)}
        title={t('testPage.switchStageTitle', 'Switch to the {{name}} stage?', { name: pending?.name })}
        action={t('testPage.switchStageAction', 'Sign out and switch')}
        color="warning"
        maxWidth="xs"
      >
        {t(
          'testPage.switchStageMessage',
          'You will be signed out and asked to sign in again at {{issuer}}. Other accounts saved in this app are removed.',
          { issuer: pending && host(pending.issuer) }
        )}
      </Confirm>

      {browser.isIOS && (
        <>
          <Typography variant="subtitle1">{t('testPage.apnsEnvironment', 'Push Environment')}</Typography>
          <List>
            <ListItemRadio
              label={t('testPage.apnsSandbox', 'APNs sandbox')}
              subLabel={t('testPage.apnsSandboxHint', 'Development-signed builds and the simulator')}
              checked={apnsEnvironment === 'sandbox'}
              onClick={() => setApnsEnvironment('sandbox')}
            />
            <ListItemRadio
              label={t('testPage.apnsProduction', 'APNs production')}
              subLabel={t('testPage.apnsProductionHint', 'TestFlight and App Store builds')}
              checked={apnsEnvironment === 'production'}
              onClick={() => setApnsEnvironment('production')}
            />
          </List>
        </>
      )}

      <Typography variant="subtitle1">{t('testPage.aiAgent', 'AI Agent')}</Typography>
      <List>
        <ListItemSetting
          hideIcon
          label={t('testPage.chatPreview', 'Show the AI agent')}
          subLabel={t(
            'testPage.chatPreviewHint',
            'Shows the chat on an account without the licence, for design review. It may not answer.'
          )}
          toggle={chatPreview}
          onClick={() => dispatch.ui.setPersistent({ chatPreview: !chatPreview })}
        />
        {chatPreview && (
          <ListItemSetting
            hideIcon
            label={t('testPage.chatSample', 'Fill the AI agent with a sample conversation')}
            subLabel={t('testPage.chatSampleHint', 'Shows a sample in place of your conversation. Nothing is sent.')}
            toggle={chatSample}
            onClick={() => dispatch.ui.setPersistent({ chatSample: !chatSample })}
          />
        )}
        {chatEnabled && (
          <ListItemSetting
            hideIcon
            label={t('testPage.backgroundWork', 'AI background work')}
            subLabel={
              backgroundEnrolled === undefined
                ? t('testPage.backgroundWorkUnknown', 'Checking…')
                : backgroundEnrolled
                ? t('testPage.backgroundWorkOn', 'The agent can read and watch while you are away.')
                : t('testPage.backgroundWorkOff', 'The agent only works while you are here.')
            }
            toggle={!!backgroundEnrolled}
            onClick={() => (backgroundEnrolled ? disableBackground() : connectBackground())}
          />
        )}
        {chatEnabled && !!backgroundError && (
          <ListItem>
            <Typography variant="caption" color="error">
              {backgroundError}
            </Typography>
          </ListItem>
        )}
      </List>
      <Typography variant="subtitle1">{t('testPage.experimental', 'Experimental')}</Typography>
      <List>
        <ListItemSetting
          hideIcon
          label={t('testPage.deviceSessions', 'New agent devices')}
          subLabel={t(
            'testPage.deviceSessionsLocations',
            "Locations, and the agent's status and updates. On by default where the API serves them. Turn it on here for local or dev."
          )}
          toggle={deviceSessions}
          onClick={() => dispatch.ui.setPersistent({ deviceSessions: !deviceSessions })}
        />
        <ListItemSetting
          hideIcon
          label={t('testPage.virtualDevices', 'Virtual devices')}
          subLabel={t(
            'testPage.virtualDevicesHint',
            'Devices with no agent, reached through a gateway. Shows sample devices where the API does not serve them yet.'
          )}
          toggle={virtualDevices}
          onClick={() => {
            resetVirtualDevicesMode()
            dispatch.ui.setPersistent({ virtualDevices: !virtualDevices })
            dispatch.devices.fetchList({ accountId })
          }}
        />
        <ListItemSetting
          hideIcon
          label={t('testPage.localPortsOnPhone', 'Local ports on iPhone')}
          subLabel={t(
            'testPage.localPortsOnPhoneHint',
            'Offer "Connect on a local port" on an iPhone whose app does not say it works there yet: for testing whether Safari and other apps reach it.'
          )}
          toggle={localPortsOnPhone}
          onClick={() => dispatch.ui.setPersistent({ localPortsOnPhone: !localPortsOnPhone })}
        />
        <SelectSetting
          hideIcon
          label={t('testPage.proxyFleet', 'Proxy fleet')}
          helpMessage={t(
            'testPage.proxyFleetHint',
            'Which proxies new connections and connect links ask for. A link keeps the fleet it was set on. Needs an API that takes it (local).'
          )}
          value={proxyFleet || ''}
          values={[
            { key: '', name: t('testPage.proxyFleetDefault', "The API's default") },
            { key: 'LEGACY', name: t('testPage.proxyFleetLegacy', 'Legacy fleet') },
            { key: 'CONNECTD', name: t('testPage.proxyFleetConnectd', 'Go agent proxies') },
          ]}
          onChange={value => dispatch.ui.setPersistent({ proxyFleet: (value || undefined) as UIState['proxyFleet'] })}
        />
      </List>
      <Typography variant="subtitle1">{t('testPage.features', 'Features')}</Typography>
      <List>
        {features.map(f => (
          <ListItemSetting
            hideIcon
            key={f.name}
            label={t('testPage.featureLabel', {
              name: f.name,
              state: f.value ? t('testPage.enabled', 'enabled') : t('testPage.disabled', 'disabled'),
              defaultValue: '{{name}} (default {{state}})',
            })}
            toggle={!!featureValues[f.name]}
            /* Writes the OVERRIDE, not the effective lookup. Spreading the lookup pinned
               every OTHER feature at its current value as well, so a later change to the
               account's license went unseen until someone hit Reset. */
            onClick={() =>
              dispatch.ui.setPersistent({ limitsOverride: { ...overrides, [f.name]: !featureValues[f.name] } })
            }
          />
        ))}
        <Divider variant="inset" />
        <ListItemSetting
          hideIcon
          button={t('testPage.reset', 'Reset')}
          label={t('testPage.resetFeatureOverrides', 'Reset feature overrides')}
          onButtonClick={() => dispatch.ui.setPersistent({ limitsOverride: {} })}
        />
      </List>
      <Typography variant="subtitle1">{t('testPage.licensingOptions', 'Licensing Options')}</Typography>
      <List>
        <ListItemSetting
          hideIcon
          label={t('testPage.overrideLicensesAndLimits', 'Override licenses and limits')}
          toggle={tests.limit}
          onClick={() => dispatch.plans.set({ tests: { ...tests, limit: !tests.limit, license: !tests.license } })}
        />
        <ListItemSetting
          hideIcon
          label={t('testPage.setServiceLicenses', 'Set service licenses')}
          subLabel={t(
            'testPage.setServiceLicensesHint',
            'Will set all devices licensing in order to: UNKNOWN, EVALUATION, LICENSED, UNLICENSED, NON_COMMERCIAL, LEGACY'
          )}
          onClick={() => dispatch.plans.testServiceLicensing()}
        />
        <ListItemSetting
          hideIcon
          label={t('testPage.licenseMessageCleared', 'License message cleared')}
          toggle={informed}
          onClick={() => dispatch.plans.set({ informed: !informed })}
        />
      </List>
    </Container>
  )
}
