import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch, useSelector } from 'react-redux'
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from '@mui/material'
import { Dispatch, State } from '../store'
import { AccessCode, continueUpgrade } from '../services/accessNeeds'

/* An account this sign-in does not meet the sign-in rule of (services/accessNeeds), opened from the switcher: what it
   needs, and Continue, which opens the session upgrade where this page signs in. While any account is locked, the page
   looking at it again reads every org's state, and an account let in is read again there (accounts.fetchAccess) — so an
   upgrade made anywhere else, another tab or the menu app on the same session, opens it as one made here does. */

// No more often than this when the page is looked at again.
const RECHECK_MS = 10_000

/** What a locked account needs, in a few words: the switcher's tooltip, the dialog's title. */
export function AccessLockLabel({ code, org }: { code: AccessCode; org?: string }) {
  const { t } = useTranslation()
  return (
    <>
      {code === 'SSO_REQUIRED'
        ? t('accessUpgrade.ssoLabel', { org, defaultValue: 'Sign in with {{org}} SSO' })
        : t('accessUpgrade.stepUpLabel', 'Needs a stronger sign-in')}
    </>
  )
}

export function AccessUpgradeDialog() {
  const { t } = useTranslation()
  const { accounts } = useDispatch<Dispatch>()
  const prompt = useSelector((state: State) => state.accounts.prompt)
  const need = useSelector((state: State) => (prompt ? state.accounts.locks?.[prompt] : undefined))
  const anyLocked = useSelector((state: State) => !!Object.keys(state.accounts.locks || {}).length)
  const org = useSelector((state: State) =>
    prompt
      ? state.organization.accounts[prompt]?.name || state.accounts.membership.find(m => m.account.id === prompt)?.name
      : undefined
  )
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!anyLocked) return
    let last = Date.now()
    const look = () => {
      if (document.hidden || Date.now() - last < RECHECK_MS) return
      last = Date.now()
      void accounts.fetchAccess()
    }
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => {
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [anyLocked])

  useEffect(() => setFailed(false), [prompt])

  // Opened and since let in — an upgrade made elsewhere, read on looking again: nothing left to ask.
  useEffect(() => {
    if (prompt && !need) accounts.set({ prompt: undefined })
  }, [prompt, need])

  if (!prompt || !need) return null
  const close = () => accounts.set({ prompt: undefined })
  const name = org || t('accessUpgrade.thisOrganization', 'This organization')

  const proceed = async () => {
    setBusy(true)
    setFailed(false)
    try {
      if (await continueUpgrade(need)) close()
      else setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onClose={busy ? undefined : close} maxWidth="xs" fullWidth data-access-upgrade={need.code}>
      <DialogTitle>
        <AccessLockLabel code={need.code} org={name} />
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2" gutterBottom>
          {need.code === 'SSO_REQUIRED'
            ? need.account
              ? t('accessUpgrade.ssoBodyAccount', {
                  org: name,
                  account: need.account,
                  defaultValue:
                    '{{org}} requires its own sign-in for {{account}}. Continue opens it; sign in there, then come back here.',
                })
              : t('accessUpgrade.ssoBody', {
                  org: name,
                  defaultValue:
                    '{{org}} requires its own sign-in. Continue opens it; sign in there, then come back here.',
                })
            : t('accessUpgrade.stepUpBody', {
                org: name,
                defaultValue:
                  '{{org}} requires a stronger sign-in: a second factor or a passkey. Continue opens it; confirm it is you there, then come back here.',
              })}
        </Typography>
        {failed && (
          <Typography variant="body2" color="error">
            {t('accessUpgrade.failed', 'Could not open the sign-in. Try again.')}
          </Typography>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={close} disabled={busy}>
          {t('common.cancel', 'Cancel')}
        </Button>
        <Button variant="contained" onClick={proceed} disabled={busy} data-access-continue>
          {t('accessUpgrade.continue', 'Continue')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
