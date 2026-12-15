import React, { useState, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useSelector } from 'react-redux'
import { Button, ListItem, Typography } from '@mui/material'
import type { State } from '../store'
import {
  startBackgroundEnrollment,
  backgroundStatus,
  backgroundDisable,
  AgentAuthError,
  BackgroundEnrollmentError,
} from '../services/agent'
import { openExternalLink } from '../services/browser'
import { oidcClaims, oidcSessionKey } from '../services/oidc'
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
// A status read that has not answered by then reads as "not yet", so a hung request cannot hold the watcher.
export const STATUS_TIMEOUT_MS = 10_000

type Ready = { url: string; session: string; subject: string }

const sameEmail = (a?: string, b?: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase()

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

  // The account this tab shows. Another tab can switch the account in the token store every tab shares while this
  // one still shows the last, so the store's session and the token the agent was asked with must be this person too:
  // the session's email is the shown account's (the AS and the API know the person by it), and the token's subject
  // is the session's.
  const shownEmail = useRef<string | undefined>()
  shownEmail.current = useSelector((state: State) => state.auth.user?.email)
  const sameAccount = (tokenSubject?: string | null) => {
    const claims = oidcClaims()
    if (!claims?.sub || !sameEmail(claims.email, shownEmail.current)) return false
    return tokenSubject === null || tokenSubject === claims.sub
  }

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
    setError('')
    // A tab showing an account the store no longer holds starts nothing: the flow would be another person's
    if (!sameAccount(null)) return forget()
    const mine = ++attempt.current
    const session = oidcSessionKey()
    clearTimeout(expiry.current)
    setReady(undefined)
    setPreparing(true)
    const controller = new AbortController()
    let deadline: ReturnType<typeof setTimeout> | undefined
    const outcome = await Promise.race([
      startBackgroundEnrollment(controller.signal).then(
        started => ({ started }),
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
    // The URL names the person whose token asked: offered only while that is still the session and the account shown
    const { url, subject } = outcome.started
    if (!session || !subject || oidcSessionKey() !== session || !sameAccount(subject)) return
    setReady({ url, session, subject })
    expiry.current = setTimeout(() => attempt.current === mine && forget(), CONSENT_LINK_TTL_MS)
  }

  // The click on Continue: opens the consent page in the browser, then watches for the grant.
  async function continueToSignIn() {
    const link = ready
    forget()
    if (!link || oidcSessionKey() !== link.session || !sameAccount(link.subject)) return
    const mine = session.current
    const opened = await openExternalLink(link.url)
    // A phone's browser can take a moment to open: what follows is this session's only if it still is
    if (session.current !== mine) return
    if (!opened) {
      setError(t('testPage.backgroundWorkNotOpened', "Couldn't open your browser. Try again."))
      return
    }
    watch(mine)
  }

  async function statusWithin(): Promise<boolean> {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const status = await Promise.race([
      backgroundStatus(controller.signal),
      new Promise<boolean>(resolve => {
        timer = setTimeout(() => {
          controller.abort()
          resolve(false)
        }, STATUS_TIMEOUT_MS)
      }),
    ])
    clearTimeout(timer)
    return status
  }

  // On, at last: whatever a retry since holds (its Continue, its error, the start still running) is moot.
  function confirmed() {
    forget()
    setError('')
    setEnrolled(true)
  }

  async function watch(mine: number) {
    const here = () => session.current === mine
    polls.current = POLLS
    if (pollingFor.current === mine) return
    pollingFor.current = mine
    try {
      while (polls.current > 0 && here()) {
        polls.current--
        await sleep(POLL_INTERVAL_MS)
        if (!here()) return
        if (await statusWithin()) {
          if (here()) confirmed()
          return
        }
      }
      if (!here()) return
      const verdict = await statusWithin()
      if (here()) verdict ? confirmed() : setEnrolled(false)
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
        // In the flow, under its hint: a secondary action is placed over the row and would cover the hint on a phone
        <ListItem sx={{ flexDirection: 'column', alignItems: 'flex-start', gap: 1 }}>
          <Typography variant="caption">
            {t('testPage.backgroundWorkContinueHint', 'Sign in with this account to turn on background work.')}
          </Typography>
          <Button variant="contained" size="small" onClick={continueToSignIn}>
            {t('testPage.backgroundWorkContinue', 'Continue to sign in')}
          </Button>
        </ListItem>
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
