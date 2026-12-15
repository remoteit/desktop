import React, { useState, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useSelector } from 'react-redux'
import { ListItem, Typography } from '@mui/material'
import {
  startBackgroundEnrollment,
  backgroundStatus,
  backgroundDisable,
  AgentAuthError,
  BackgroundEnrollmentError,
} from '../services/agent'
import { openExternalLink } from '../services/browser'
import { oidcSessionKey } from '../services/oidc'
import { getUserId } from '../selectors/state'
import { ListItemSetting } from './ListItemSetting'
import sleep from '../helpers/sleep'

// The whole start — the token, the agent's answer and the issuer check — has this long; then it has failed.
export const ENROLLMENT_START_TIMEOUT_MS = 15_000
// The agent keeps a started flow 10 minutes. The Continue action goes well before, so it never opens a dead one.
export const CONSENT_LINK_TTL_MS = 5 * 60_000
// After a consent page opens, the status is read this often, this many times: about a minute.
const POLL_INTERVAL_MS = 2000
const POLLS = 30

type Ready = { url: string; session: string }

/* Background work (permitteer docs/remoteit-ai-agent.md D6): the agent's own, narrower grant. Two steps. Turning it
   on asks the agent to start enrollment for the signed-in user; it answers the consent URL, and the control offers
   "Continue to sign in". The person's click on that opens the URL, so the browser opens it as any link (no window
   is reserved). Render it only behind the chat's licence gate: without that the agent service is not asked anything.
   It is a convenience, not the grant's only door: Account → Connected Apps (not gated on the licence) lists and
   revokes the grant at the AS, whether or not the user still has Remote.It AI and whether or not the agent answers. */
export const BackgroundWorkSetting: React.FC = () => {
  const { t } = useTranslation()
  const [enrolled, setEnrolled] = useState<boolean | undefined>(undefined)
  const [error, setError] = useState<string>('')
  const [preparing, setPreparing] = useState(false)
  const [ready, setReady] = useState<Ready | undefined>(undefined)
  // Only the latest attempt may change the control: each start or reset takes a new number.
  const attempt = useRef(0)
  const expiry = useRef<ReturnType<typeof setTimeout>>()
  // The signed-in session's number: a sign-out, another account or leaving the page takes a new one.
  const session = useRef(0)
  // The status poll belongs to the session, not to an attempt: a retry extends it, and never stops it.
  const polls = useRef(0)
  const pollingFor = useRef(-1)

  const forget = () => {
    attempt.current++
    clearTimeout(expiry.current)
    setReady(undefined)
    setPreparing(false)
  }

  // A sign-out or another account here ends everything this control holds for the one before.
  const signedInAs = useSelector(getUserId)
  useEffect(() => {
    const mine = session.current
    backgroundStatus().then(value => session.current === mine && setEnrolled(value))
    return () => {
      session.current++
      polls.current = 0
      forget()
    }
  }, [signedInAs])

  const message = (reason: unknown) => {
    if (reason instanceof AgentAuthError)
      return t('testPage.backgroundWorkSignIn', 'The agent refused your sign-in. Sign in again, then turn this on.')
    if (reason instanceof BackgroundEnrollmentError && reason.reason === 'unsupported')
      return t('testPage.backgroundWorkUnsupported', 'The agent service cannot turn this on yet. Try again later.')
    if (reason instanceof BackgroundEnrollmentError && reason.reason === 'forbidden')
      return t('testPage.backgroundWorkForbidden', 'The agent service does not allow background work for you.')
    if (reason instanceof BackgroundEnrollmentError && reason.reason === 'failed')
      return t('testPage.backgroundWorkFailed', "Couldn't start background work. Try again.")
    return t('testPage.backgroundWorkUnreachable', "Couldn't reach the agent service. Try again.")
  }

  async function start() {
    const mine = ++attempt.current
    const session = oidcSessionKey()
    clearTimeout(expiry.current)
    setReady(undefined)
    setError('')
    setPreparing(true)
    const controller = new AbortController()
    let deadline: ReturnType<typeof setTimeout> | undefined
    const outcome = await Promise.race([
      startBackgroundEnrollment(controller.signal).then(
        url => ({ url }),
        reason => ({ reason })
      ),
      new Promise<{ reason: unknown }>(resolve => {
        deadline = setTimeout(() => {
          controller.abort()
          resolve({ reason: new BackgroundEnrollmentError('unreachable') })
        }, ENROLLMENT_START_TIMEOUT_MS)
      }),
    ])
    clearTimeout(deadline)
    if (attempt.current !== mine) return
    setPreparing(false)
    if ('reason' in outcome) {
      setError(message(outcome.reason))
      return
    }
    // The URL is the session's that asked: shown only while that session is still the one signed in
    if (!session || oidcSessionKey() !== session) return
    setReady({ url: outcome.url, session })
    expiry.current = setTimeout(() => attempt.current === mine && forget(), CONSENT_LINK_TTL_MS)
  }

  // The click on Continue: opens the consent page in the browser, then watches for the grant.
  async function continueToSignIn() {
    const link = ready
    forget()
    if (!link || oidcSessionKey() !== link.session) return
    if (!(await openExternalLink(link.url))) {
      setError(t('testPage.backgroundWorkNotOpened', "Couldn't open your browser. Try again."))
      return
    }
    watch()
  }

  async function watch() {
    const mine = session.current
    const here = () => session.current === mine
    polls.current = POLLS
    if (pollingFor.current === mine) return
    pollingFor.current = mine
    try {
      while (polls.current > 0 && here()) {
        polls.current--
        await sleep(POLL_INTERVAL_MS)
        if (!here()) return
        if (await backgroundStatus()) {
          if (here()) setEnrolled(true)
          return
        }
      }
      if (!here()) return
      const verdict = await backgroundStatus()
      if (here()) setEnrolled(verdict)
    } finally {
      if (pollingFor.current === mine) pollingFor.current = -1
    }
  }

  async function disable() {
    const mine = session.current
    forget()
    polls.current = 0
    setError('')
    await backgroundDisable()
    const verdict = await backgroundStatus()
    if (session.current === mine) setEnrolled(verdict)
  }

  return (
    <>
      <ListItemSetting
        hideIcon
        label={t('testPage.backgroundWork', 'AI background work')}
        subLabel={
          enrolled === undefined
            ? t('testPage.backgroundWorkUnknown', 'Checking…')
            : enrolled
            ? t('testPage.backgroundWorkOn', 'The agent can read and watch while you are away.')
            : t('testPage.backgroundWorkOff', 'The agent only works while you are here.')
        }
        toggle={!!enrolled}
        disabled={preparing}
        onClick={() => (enrolled ? disable() : start())}
      />
      {ready && (
        <ListItemSetting
          hideIcon
          subLabel={t('testPage.backgroundWorkContinueHint', 'Sign in with this account to turn on background work.')}
          button={t('testPage.backgroundWorkContinue', 'Continue to sign in')}
          onButtonClick={continueToSignIn}
        />
      )}
      {!!error && (
        <ListItem>
          <Typography variant="caption" color="error" role="alert">
            {error}
          </Typography>
        </ListItem>
      )}
    </>
  )
}
