import React, { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch, useSelector } from 'react-redux'
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, TextField } from '@mui/material'
import { createSelector } from 'reselect'
import { getSignIns } from '../selectors/signIns'
import { Dispatch, State } from '../store'
import { Notice } from './Notice'

/** Who can own a new organization: everyone signed in here, the page's own person ('') first. Whoever creates an
 *  organization owns it, so with several in use the choice is said; with one, who it is still is. */
export const selectOwners = createSelector(
  [(state: State) => state.user?.email || state.auth?.user?.email || '', getSignIns],
  (email, signIns): { sub: string; email: string }[] => [
    { sub: '', email },
    ...Object.values(signIns).map(signIn => ({ sub: signIn.sub, email: signIn.email })),
  ]
)

// The select's value for the page's own person, whose sub is '': a select shows an empty value as nothing chosen.
const OWN = '.'

export function CreateOrganizationDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const { accounts } = useDispatch<Dispatch>()
  const owners = useSelector(selectOwners)
  const [chosen, setOwner] = useState('')
  // A sign-in that left while the dialog was open is no longer a choice: the page's own person is.
  const owner = owners.some(o => o.sub === chosen) ? chosen : ''
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submission = useRef<{ name: string; owner: string; id: string }>()
  const validName = name.trim()

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !validName) return
    // A retry of the same request keeps its id, so the server makes the organization once; another name or owner is
    // another request.
    if (submission.current?.name !== validName || submission.current.owner !== owner)
      submission.current = { name: validName, owner, id: crypto.randomUUID() }
    setBusy(true)
    setError('')
    try {
      const reason = await accounts.createOrganization({
        name: validName,
        submissionId: submission.current.id,
        owner,
      })
      if (reason === undefined) onClose()
      else setError(reason || t('createOrganization.error', 'Could not create the organization. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit}>
        <DialogTitle>{t('createOrganization.title', 'Create organization')}</DialogTitle>
        <DialogContent>
          {error && (
            <Notice severity="error" fullWidth gutterBottom>
              {error}
            </Notice>
          )}
          <TextField
            variant="filled"
            autoFocus
            fullWidth
            margin="normal"
            value={name}
            onChange={event => setName(event.target.value)}
            label={t('createOrganization.name', 'Organization name')}
            helperText={
              owners.length === 1 &&
              owners[0].email &&
              t('createOrganization.ownerIs', 'Owner: {{email}}', { email: owners[0].email })
            }
            inputProps={{ maxLength: 256 }}
            disabled={busy}
          />
          {owners.length > 1 && (
            <TextField
              variant="filled"
              select
              fullWidth
              margin="normal"
              value={owner || OWN}
              onChange={event => setOwner(event.target.value === OWN ? '' : event.target.value)}
              label={t('createOrganization.owner', 'Owner')}
              disabled={busy}
            >
              {owners.map(o => (
                <MenuItem key={o.sub} value={o.sub || OWN}>
                  {o.email}
                </MenuItem>
              ))}
            </TextField>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={busy}>
            {t('buttons.cancel', 'Cancel')}
          </Button>
          <Button type="submit" variant="contained" disabled={busy || !validName}>
            {t('createOrganization.submit', 'Create organization')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  )
}
