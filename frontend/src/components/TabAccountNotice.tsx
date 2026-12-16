import React, { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch, useSelector } from 'react-redux'
import { Box, Button } from '@mui/material'
import { Dispatch, State } from '../store'
import { oidcSubscribe, oidcTabAccountGone } from '../services/oidc'
import { Notice } from './Notice'

/** The address of this tab's account when it is no longer signed in on this browser (services/oidc), else undefined. */
export const useTabAccountGone = (): string | undefined => useSyncExternalStore(oidcSubscribe, oidcTabAccountGone)

/* This tab's account was signed out elsewhere — another tab, or its sign-in ended. The tab never goes on as another
   account by itself: it says so, and the person picks — the same account again, or another one. `bar`: across the top
   of the app (components/App); otherwise on the sign-in screen. */
export const TabAccountNotice: React.FC<{ bar?: boolean }> = ({ bar }) => {
  const { t } = useTranslation()
  const { auth } = useDispatch<Dispatch>()
  const email = useTabAccountGone()
  // A "Sign in again" from the bar that failed before leaving: said here, where it was asked (the sign-in screen says it
  // in its own words).
  const { signInFailed, signInErrorCode } = useSelector((state: State) => state.auth)
  if (!email) return null

  const notice = (
    <Notice
      severity="warning"
      fullWidth
      sx={bar ? { borderRadius: 0 } : undefined}
      button={
        <Box display="flex" gap={1} flexWrap="wrap">
          <Button size="small" variant="contained" onClick={() => auth.signInAgain(email)} data-sign-in-again>
            {t('tabAccount.signInAgain', 'Sign in again')}
          </Button>
          <Button size="small" onClick={() => auth.switchAccount()} data-use-another-account>
            {t('tabAccount.useAnother', 'Use another account')}
          </Button>
        </Box>
      }
    >
      <strong>{t('tabAccount.signedOut', '{{email}} is signed out in this browser', { email })}</strong>
      <em>{t('tabAccount.staysHere', 'This tab only works as this account. Sign in again to keep working here.')}</em>
      {bar && signInFailed && (
        <em role="alert" data-sign-in-failed>
          {signInErrorCode === 'otherAccount'
            ? t('signIn.errorOtherAccount', 'That was a different account. Sign in again with this one.')
            : t('tabAccount.failed', 'Couldn’t start the sign-in. Try again.')}
        </em>
      )}
    </Notice>
  )
  return bar ? <Box sx={{ width: '100%' }}>{notice}</Box> : notice
}
