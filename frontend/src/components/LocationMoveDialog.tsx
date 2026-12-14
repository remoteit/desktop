import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { List, ListItem, ListItemText, MenuItem, TextField, Typography } from '@mui/material'
import {
  EndpointsMove,
  Location,
  graphQLAccountLocations,
  graphQLMoveLocationEndpoints,
  graphQLMoveLocationUsers,
  isRefused,
} from '../services/graphQLLocations'
import { LoadingMessage } from './LoadingMessage'
import { Confirm } from './Confirm'
import { Notice } from './Notice'

export type MoveWhat = 'users' | 'endpoints'

type Props = {
  location: Pick<Location, 'id' | 'name' | 'owner'>
  what: MoveWhat
  onClose: () => void
  onMoved: () => void
}

/* Moving what a location holds to another of its account's: the devices routing through its exit, or its public
   addresses. Another location with that role on is chosen, what the move does is said first — how many devices, or
   each address before and after (a tcp or udp one moves to the other's address, an https one keeps its own) —, then
   it is made once confirmed. A refusal is said in graphql's words. */
export const LocationMoveDialog: React.FC<Props> = ({ location, what, onClose, onMoved }) => {
  const { t } = useTranslation()
  const [targets, setTargets] = useState<Location[] | 'ERROR'>()
  const [to, setTo] = useState('')
  const [users, setUsers] = useState<number>()
  const [addresses, setAddresses] = useState<EndpointsMove['addresses']>()
  const [refusal, setRefusal] = useState<string>()
  const [busy, setBusy] = useState(false)
  // The location chosen last: what an earlier choice's answer says is not shown for it.
  const chosen = useRef('')

  useEffect(() => {
    graphQLAccountLocations(location.owner.id).then(read =>
      setTargets(
        read && typeof read === 'object'
          ? read.own.filter(each => each.id !== location.id && (what === 'users' ? each.exit : each.proxy))
          : 'ERROR'
      )
    )
  }, [location.id, location.owner.id, what])

  const ask = (target: string, apply: boolean) =>
    what === 'users'
      ? graphQLMoveLocationUsers(location.id, target, apply)
      : graphQLMoveLocationEndpoints(location.id, target, apply)

  const choose = async (target: string) => {
    chosen.current = target
    setTo(target)
    setUsers(undefined)
    setAddresses(undefined)
    setRefusal(undefined)
    const said = await ask(target, false)
    if (chosen.current !== target) return
    if (isRefused(said)) setRefusal(said.reason || t('locationMove.notSaid', 'Couldn’t check the move. Try again.'))
    else if ('users' in said) setUsers(said.users)
    else setAddresses(said.addresses)
  }

  const move = async () => {
    setBusy(true)
    const done = await ask(to, true)
    setBusy(false)
    if (isRefused(done)) return setRefusal(done.reason || t('locationMove.notMade', 'Couldn’t move them. Try again.'))
    onMoved()
  }

  const target = Array.isArray(targets) ? targets.find(each => each.id === to) : undefined
  const said = users !== undefined || addresses !== undefined
  return (
    <Confirm
      open
      maxWidth="sm"
      title={
        what === 'users'
          ? t('locationMove.usersTitle', 'Move the devices routing through {{location}}', { location: location.name })
          : t('locationMove.endpointsTitle', 'Move the public addresses of {{location}}', { location: location.name })
      }
      action={t('locationMove.move', 'Move')}
      disabled={busy || !said || !!refusal}
      onConfirm={move}
      onDeny={onClose}
    >
      {targets === undefined ? (
        <LoadingMessage />
      ) : targets === 'ERROR' ? (
        <Notice severity="error" fullWidth>
          {t('locationMove.unread', 'Couldn’t load your other locations. Try again.')}
        </Notice>
      ) : !targets.length ? (
        <Typography variant="body2" data-move-none>
          {what === 'users'
            ? t('locationMove.usersNone', 'You have no other location with its exit on.')
            : t('locationMove.endpointsNone', 'You have no other location with its proxy server on.')}
        </Typography>
      ) : (
        <TextField
          variant="filled"
          select
          fullWidth
          size="small"
          label={t('locationMove.to', 'To')}
          value={to}
          onChange={event => choose(String(event.target.value))}
          data-move-to
        >
          {targets.map(each => (
            <MenuItem key={each.id} value={each.id}>
              {each.name}
            </MenuItem>
          ))}
        </TextField>
      )}
      {users !== undefined && target && (
        <Typography variant="body2" marginTop={2} data-move-preview>
          {t('locationMove.usersSaid', {
            count: users,
            location: target.name,
            defaultValue_one: '{{count}} device will route through {{location}}.',
            defaultValue_other: '{{count}} devices will route through {{location}}.',
          })}
        </Typography>
      )}
      {addresses && (
        <List dense data-move-preview>
          {addresses.map(address => (
            <ListItem key={address.endpoint} disableGutters>
              <ListItemText
                primary={address.to}
                secondary={
                  address.from === address.to
                    ? t('locationMove.kept', 'keeps its address')
                    : t('locationMove.from', 'was {{from}}', { from: address.from })
                }
              />
            </ListItem>
          ))}
          {!addresses.length && (
            <ListItem disableGutters>
              <ListItemText secondary={t('locationMove.endpointsNothing', 'No public address changes.')} />
            </ListItem>
          )}
        </List>
      )}
      {addresses && what === 'endpoints' && (
        // graphql moves no web address: it removes each, and the other location makes it again at its next visit.
        <Typography variant="caption" color="textSecondary" data-web-addresses>
          {t(
            'locationMove.webAddresses',
            'Web addresses aren’t listed: each is removed here and made again on the other location at its next visit.'
          )}
        </Typography>
      )}
      {refusal && (
        <Notice severity="error" fullWidth gutterTop>
          {refusal}
        </Notice>
      )}
    </Confirm>
  )
}
