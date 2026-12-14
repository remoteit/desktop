import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSelector } from 'react-redux'
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  Typography,
} from '@mui/material'
import { State } from '../store'
import { selectContacts } from '../selectors/contacts'
import { selectOrganization } from '../selectors/organizations'
import { Location, graphQLShareLocation, graphQLUnshareLocation, isRefused } from '../services/graphQLLocations'
import { IconButton } from '../buttons/IconButton'
import { ContactSelector } from './ContactSelector'
import { Avatar } from './Avatar'
import { Notice } from './Notice'

type Props = {
  location: Pick<Location, 'id' | 'name' | 'access'>
  open: boolean
  onClose: () => void
  onChanged: () => void
}

/* Sharing one of the account's locations: people, by email as a device is shared, may then send a device of theirs
   out through its exit while it is on — nothing on its devices themselves. Those it is shared with now, each removable;
   the organization's members are not offered, as for a network: what they may use is their role's. A refusal is said
   in graphql's words. */
export const LocationShareDialog: React.FC<Props> = ({ location, open, onClose, onChanged }) => {
  const { t } = useTranslation()
  const contacts = useSelector((state: State) => {
    const organization = selectOrganization(state)
    return selectContacts(state).filter(c => !organization.members.some(m => m.user.id === c.id))
  })
  const [emails, setEmails] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string>()
  const shares = location.access

  const done = async (result: Awaited<ReturnType<typeof graphQLShareLocation>>) => {
    setBusy(false)
    if (isRefused(result))
      return setRefusal(result.reason || t('locationShare.failed', 'Couldn’t change sharing. Try again.'))
    setRefusal(undefined)
    setEmails([])
    onChanged()
  }

  const share = async () => {
    setBusy(true)
    await done(await graphQLShareLocation(location.id, emails))
  }

  const remove = async (email: string) => {
    setBusy(true)
    await done(await graphQLUnshareLocation(location.id, [email]))
  }

  return (
    <Dialog open={open} maxWidth="sm" fullWidth onClose={onClose}>
      <DialogTitle>{t('locationShare.title', 'Share {{location}}', { location: location.name })}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="textSecondary" gutterBottom>
          {t(
            'locationShare.description',
            'People you share it with can route their devices through it. They get no access to your devices.'
          )}
        </Typography>
        <ContactSelector contacts={contacts} selected={emails} onSelect={setEmails} />
        {refusal && (
          <Notice severity="error" fullWidth>
            {refusal}
          </Notice>
        )}
        <List data-shares>
          {shares.map(({ user }) => (
            <ListItem
              key={user.id}
              data-share={user.email || user.id}
              secondaryAction={
                <IconButton
                  icon="trash"
                  title={t('locationShare.remove', 'Stop sharing with {{email}}', { email: user.email || user.id })}
                  disabled={busy || !user.email}
                  onClick={() => user.email && remove(user.email)}
                />
              }
            >
              <ListItemIcon>
                <Avatar email={user.email || ''} size={28} />
              </ListItemIcon>
              <ListItemText primary={user.email || user.id} />
            </ListItem>
          ))}
        </List>
        {!shares.length && (
          <Typography variant="body2" color="textSecondary">
            {t('locationShare.none', 'Shared with no one yet.')}
          </Typography>
        )}
      </DialogContent>
      <DialogActions>
        <Button color="primary" disabled={busy} onClick={onClose}>
          {t('common.close', 'Close')}
        </Button>
        <Button variant="contained" color="primary" disabled={busy || !emails.length} onClick={share}>
          {busy ? t('locationShare.sharing', 'Sharing...') : t('locationShare.share', 'Share')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
