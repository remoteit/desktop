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
import { pendingWindow } from '../services/browser'
import { getUserId } from '../selectors/state'
import { ListItemSetting } from './ListItemSetting'
import sleep from '../helpers/sleep'

// How long the agent has to answer the consent URL before the reserved tab closes with an error.
export const ENROLLMENT_START_TIMEOUT_MS = 15_000

/* Background work (permitteer docs/remoteit-ai-agent.md D6): the agent's own, narrower grant.
   Enrollment is a browser ceremony at the AS, started by the agent for the signed-in user; this
   control starts it, reads it and ends it. Render it only behind the chat's licence gate: without
   that the agent service is not asked anything. It is a convenience, not the grant's only door:
   Account → Connected Apps (not gated on the licence) lists and revokes the grant at the AS,
   whether or not the user still has Remote.It AI and whether or not the agent service answers. */
export const BackgroundWorkSetting: React.FC = () => {
  const { t } = useTranslation()
  const [enrolled, setEnrolled] = useState<boolean | undefined>(undefined)
  const [error, setError] = useState<string>('')
  const [preparing, setPreparing] = useState(false)
  // The enrollment start in flight. Leaving the page, signing out or switching account aborts it
  // and forgets it: its answer names the account that asked, so it must never open for another.
  const attempt = useRef<AbortController | null>(null)
  const signedInAs = useSelector(getUserId)
  useEffect(() => {
    let live = true
    backgroundStatus().then(value => live && setEnrolled(value))
    return () => {
      live = false
      attempt.current?.abort()
      attempt.current = null
      setPreparing(false)
    }
  }, [signedInAs])

  const failure = (reason: unknown) => {
    if (reason instanceof AgentAuthError)
      return t('testPage.backgroundWorkSignIn', 'The agent refused your sign-in. Sign in again, then turn this on.')
    if (reason instanceof BackgroundEnrollmentError && reason.reason === 'unsupported')
      return t('testPage.backgroundWorkUnsupported', 'The agent service cannot turn this on yet. Try again later.')
    if (reason instanceof BackgroundEnrollmentError && reason.reason === 'forbidden')
      return t('testPage.backgroundWorkForbidden', 'The agent service does not allow background work for you.')
    return t('testPage.backgroundWorkFailed', 'Could not reach the agent service. Try again.')
  }

  // Called straight from the click: the tab must open before the first await (pendingWindow).
  // Only the latest attempt, of this session, on this page, may touch the page or open the tab.
  async function connect() {
    const controller = new AbortController()
    attempt.current?.abort()
    attempt.current = controller
    const current = () => attempt.current === controller
    const timeout = setTimeout(() => controller.abort(), ENROLLMENT_START_TIMEOUT_MS)
    setError('')
    setPreparing(true)
    const tab = pendingWindow()
    try {
      const url = await startBackgroundEnrollment(controller.signal)
      if (!current()) {
        tab.close()
        return
      }
      if (!(await tab.open(url))) {
        setError(
          t(
            'testPage.backgroundWorkBlocked',
            'Could not open the consent page in your browser. If pop-ups are blocked, allow them and try again.'
          )
        )
        return
      }
    } catch (reason) {
      tab.close()
      if (current()) setError(failure(reason))
      return
    } finally {
      clearTimeout(timeout)
      if (current()) setPreparing(false)
    }
    // The ceremony finishes in the browser — poll briefly for the verdict.
    for (let i = 0; i < 30; i++) {
      await sleep(2000)
      if (!current()) return
      if (await backgroundStatus()) break
    }
    const verdict = await backgroundStatus()
    if (current()) setEnrolled(verdict)
  }

  async function disable() {
    attempt.current?.abort()
    attempt.current = null
    setError('')
    await backgroundDisable()
    setEnrolled(await backgroundStatus())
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
        onClick={() => (enrolled ? disable() : connect())}
      />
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
