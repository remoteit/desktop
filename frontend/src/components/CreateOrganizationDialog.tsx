import React, { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch, useSelector } from 'react-redux'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography } from '@mui/material'
import { Dispatch, State } from '../store'

// Whoever creates an organization owns it: the page's own person, whose address the dialog says.
const selectOwnerEmail = (state: State): string => state.user?.email || state.auth?.user?.email || ''

export function CreateOrganizationDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const { accounts } = useDispatch<Dispatch>()
  const ownerEmail = useSelector(selectOwnerEmail)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submission = useRef<{ name: string; id: string }>()
  const validName = name.trim()

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !validName) return
    // A retry of the same request keeps its id, so the server makes the organization once; another name is another
    // request.
    if (submission.current?.name !== validName) submission.current = { name: validName, id: crypto.randomUUID() }
    setBusy(true)
    setError('')
    try {
      const reason = await accounts.createOrganization({ name: validName, submissionId: submission.current.id })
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
          {error && <Alert severity="error">{error}</Alert>}
          <TextField
            autoFocus
            fullWidth
            margin="dense"
            value={name}
            onChange={event => setName(event.target.value)}
            label={t('createOrganization.name', 'Organization name')}
            inputProps={{ maxLength: 256 }}
            disabled={busy}
          />
          {ownerEmail && (
            <Typography variant="caption" color="textSecondary" component="p" sx={{ mt: 1 }}>
              {t('createOrganization.ownerIs', 'Owner: {{email}}', { email: ownerEmail })}
            </Typography>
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
