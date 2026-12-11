import React from 'react'
import { useTranslation } from 'react-i18next'
import { Box, Button } from '@mui/material'
import { useMobile } from '../hooks/useMobile'
import { useShellGrant } from '../hooks/useShellGrant'
import { renewShellGrant } from '../services/shellGrant'
import { Notice } from './Notice'

/* The app's sign-in predates the app (services/oidc, "A sign-in older than the app"): the API refuses what this version
   added until the sign-in is renewed, and the app opens no browser by itself — the person asks here. Shown only in an
   app whose shell says so and can renew; nothing in a browser, whose sign-in heals itself, or in an older app.
   `bar`: the app-wide one, across the top (components/App). `title`: a page's own words for what it could not read. */
export const ShellGrantNotice: React.FC<{ bar?: boolean; title?: string }> = ({ bar, title }) => {
  const { t } = useTranslation()
  const mobile = useMobile()
  const { stale, renewing, problem } = useShellGrant()
  if (!stale) return null

  const button = (
    <Button
      size="small"
      variant="contained"
      color="primary"
      disabled={renewing}
      onClick={() => void renewShellGrant()}
      sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}
      data-renew-sign-in
    >
      {t('shellGrant.update', 'Update sign-in')}
    </Button>
  )

  const notice = (
    <Notice
      severity="info"
      fullWidth
      loading={renewing}
      // Square as a bar: the app panel clips its top corners (components/AnnouncementBanner).
      sx={bar ? { borderRadius: 0 } : undefined}
      // Beside the words where there is room; under them at a phone's width, where beside leaves the words a sliver.
      button={mobile ? undefined : button}
    >
      <strong>{title ?? t('shellGrant.title', 'Update this app’s sign-in')}</strong>
      <em>
        {t(
          'shellGrant.body',
          'This version of the app can do more than your sign-in allows. Update it to use everything — you stay signed in.'
        )}
      </em>
      {problem && (
        <em data-renew-problem>
          {problem === 'unchanged'
            ? t(
                'shellGrant.unchanged',
                'Nothing changed: the sign-in was not finished in the browser, or the browser answered as another account.'
              )
            : problem === 'busy'
            ? t(
                'shellGrant.busy',
                'A sign-in is already open in your browser. Finish it there, or try again in a few minutes.'
              )
            : t('shellGrant.failed', 'The sign-in could not be updated. Try again.')}
        </em>
      )}
      {mobile && <Box sx={{ marginTop: 0.5 }}>{button}</Box>}
    </Notice>
  )
  return bar ? <Box sx={{ width: '100%' }}>{notice}</Box> : notice
}
