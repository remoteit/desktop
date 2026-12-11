import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch } from 'react-redux'
import { Box, Button, Chip, List, ListItem, ListItemText, MenuItem, Stack, TextField, Typography } from '@mui/material'
import { Dispatch } from '../store'
import { Container } from '../components/Container'
import { Gutters } from '../components/Gutters'
import { Title } from '../components/Title'
import { Notice } from '../components/Notice'
import { Confirm } from '../components/Confirm'
import { Icon } from '../components/Icon'
import { ShellGrantNotice } from '../components/ShellGrantNotice'
import { useShellGrant } from '../hooks/useShellGrant'
import {
  JoinedAccount,
  JoinNotifications,
  Joins,
  openJoinPage,
  readJoins,
  setJoinNotifications,
  unjoin,
} from '../services/joins'

/* Joined accounts (/account/joined): the accounts joined to this one, whose organizations this sign-in reaches; and the
   account this one is joined to, if any. Joining happens on Permitteer's own page, in the browser this person signs in
   with (services/joins), and the list is read again when the page is looked at after it — the switcher too, where what
   the joins reach has changed. */

type Ending = { id: string; email: string }

const reachOf = (joins: Joins) =>
  JSON.stringify([
    joins.joinedTo?.id ?? null,
    joins.joined
      .map(j => [j.id, j.status ?? '', j.organizations.map(o => o.id).sort()])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  ])

export const JoinedAccountsPage: React.FC = () => {
  const { t } = useTranslation()
  const { accounts, organization } = useDispatch<Dispatch>()
  const [joins, setJoins] = useState<Joins | null>()
  // Permitteer would not let this sign-in read them: with the app's sign-in older than the app, renewing it is the cure.
  const [refused, setRefused] = useState(false)
  const { stale, renewals } = useShellGrant()
  const [ending, setEnding] = useState<Ending>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState('')

  // What the joins reach, as last read: where it changes — a join made on Permitteer's page, one ended here or elsewhere
  // — the memberships and organizations are read again, or the switcher keeps what it had.
  const reached = useRef<string>()
  // Only the latest read is shown: one made before the app's sign-in was renewed may answer after the one made since.
  const reads = useRef(0)
  const read = useCallback(async () => {
    const mine = ++reads.current
    const answer = await readJoins()
    if (mine !== reads.current) return
    const found = answer === 'refused' ? undefined : answer
    setRefused(answer === 'refused')
    setJoins(found ?? null)
    if (!found) return
    const now = reachOf(found)
    const before = reached.current
    reached.current = now
    // Organizations second: their read asks for the accounts the memberships name, so the new ones must be in first.
    if (before !== undefined && before !== now) {
      await accounts.fetch()
      void organization.fetch()
    }
  }, [])

  useEffect(() => {
    // On arriving, and again once the app's sign-in is renewed (`renewals`): what the old one was refused.
    void read()
    // Back from Permitteer's join page, or a join ended elsewhere: read again.
    const look = () => !document.hidden && void read()
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => {
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [read, renewals])

  const end = async () => {
    if (!ending) return
    setBusy(true)
    setFailed('')
    const done = await unjoin(ending.id)
    setBusy(false)
    setEnding(undefined)
    if (!done) return setFailed(t('joinedAccounts.unjoinFailed', 'Could not unjoin the account. Try again.'))
    await read()
  }

  return (
    <Container
      gutterBottom
      header={
        <>
          <Typography variant="h1">
            <Title>{t('joinedAccounts.title', 'Joined accounts')}</Title>
          </Typography>
          <Gutters top={null} bottom="lg">
            <Typography variant="body2" color="textSecondary">
              {t(
                'joinedAccounts.description',
                'Other accounts you can sign in to, joined to this one: signed in here, you reach their organizations too. Each organization still asks for the sign-in it requires.'
              )}
            </Typography>
          </Gutters>
        </>
      }
    >
      <Confirm
        open={!!ending}
        title={t('joinedAccounts.unjoinTitle', 'Unjoin {{email}}?', { email: ending?.email })}
        action={t('joinedAccounts.unjoin', 'Unjoin')}
        color="error"
        disabled={busy}
        onConfirm={end}
        onDeny={() => setEnding(undefined)}
      >
        {t(
          'joinedAccounts.unjoinBody',
          'Its organizations are no longer reached from this account, and connections made through it close. You can join it again.'
        )}
      </Confirm>
      {failed && (
        <Gutters top={null}>
          <Notice severity="error" fullWidth>
            {failed}
          </Notice>
        </Gutters>
      )}
      {joins === undefined ? (
        <Gutters>
          <Typography variant="body2" color="textSecondary">
            {t('joinedAccounts.loading', 'Loading…')}
          </Typography>
        </Gutters>
      ) : joins === null && refused && stale ? (
        <Gutters>
          <ShellGrantNotice
            title={t('joinedAccounts.signInStale', 'Joined accounts need this app’s sign-in updated')}
          />
        </Gutters>
      ) : joins === null ? (
        <Gutters>
          <Notice severity="warning" fullWidth>
            {t('joinedAccounts.unavailable', 'Joined accounts could not be read. Try again later.')}
          </Notice>
        </Gutters>
      ) : (
        <>
          <Typography variant="subtitle1">{t('joinedAccounts.joined', 'Joined to this account')}</Typography>
          {joins.joined.length ? (
            <List>
              {joins.joined.map(account => (
                <JoinedRow
                  key={account.id}
                  account={account}
                  onUnjoin={() => setEnding({ id: account.id, email: account.email })}
                  onChanged={read}
                />
              ))}
            </List>
          ) : (
            <Gutters top={null}>
              <Typography variant="body2" color="textSecondary">
                {t('joinedAccounts.none', 'No account is joined to this one.')}
              </Typography>
            </Gutters>
          )}
          <Gutters top={null}>
            {joins.joinedTo ? (
              <Typography variant="body2" color="textSecondary">
                {t(
                  'joinedAccounts.cannotJoin',
                  'This account is joined to another, so no account can be joined to it.'
                )}
              </Typography>
            ) : (
              <Button variant="contained" size="small" onClick={() => openJoinPage()} data-join-account>
                {t('joinedAccounts.join', 'Join an account')}
              </Button>
            )}
          </Gutters>
          {joins.joinedTo && (
            <>
              <Typography variant="subtitle1">{t('joinedAccounts.joinedTo', 'This account is joined to')}</Typography>
              <List>
                <ListItem
                  secondaryAction={
                    <Button
                      size="small"
                      color="error"
                      onClick={() => setEnding({ id: joins.joinedTo!.id, email: joins.joinedTo!.maskedEmail })}
                    >
                      {t('joinedAccounts.unjoin', 'Unjoin')}
                    </Button>
                  }
                >
                  <ListItemText
                    primary={joins.joinedTo.maskedEmail}
                    secondary={t(
                      'joinedAccounts.joinedToNote',
                      'Signed in there, that account reaches this one’s organizations.'
                    )}
                  />
                </ListItem>
              </List>
            </>
          )}
        </>
      )}
    </Container>
  )
}

function JoinedRow({
  account,
  onUnjoin,
  onChanged,
}: {
  account: JoinedAccount
  onUnjoin: () => void
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<JoinNotifications>(account.notifications ?? 'BOTH')
  const [saving, setSaving] = useState(false)

  useEffect(() => setMode(account.notifications ?? 'BOTH'), [account.notifications])

  const choose = async (next: JoinNotifications) => {
    const before = mode
    setMode(next)
    setSaving(true)
    const saved = await setJoinNotifications(account.email, next)
    setSaving(false)
    if (!saved) setMode(before)
    else onChanged()
  }

  const orgs = account.organizations.map(org => org.name).join(', ')
  return (
    <ListItem data-joined={account.email} sx={{ alignItems: 'flex-start' }}>
      <Box sx={{ flexGrow: 1, minWidth: 0 }}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
          <Typography variant="body1">{account.email}</Typography>
          <JoinStatus account={account} />
        </Stack>
        <Typography variant="caption" color="textSecondary" component="div">
          {orgs
            ? t('joinedAccounts.reaches', 'Reaches {{orgs}}', { orgs })
            : t('joinedAccounts.reachesNone', 'Reaches no organization')}
        </Typography>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1 }} flexWrap="wrap">
          <TextField
            select
            size="small"
            label={t('joinedAccounts.notifications', 'Notifications')}
            value={mode}
            disabled={saving}
            onChange={event => choose(event.target.value as JoinNotifications)}
            sx={{ minWidth: 220 }}
          >
            <MenuItem value="BOTH">{t('joinedAccounts.notifyBoth', 'Both accounts')}</MenuItem>
            <MenuItem value="JOINED">{t('joinedAccounts.notifyJoined', 'The joined account only')}</MenuItem>
            <MenuItem value="PRIMARY">{t('joinedAccounts.notifyPrimary', 'This account only')}</MenuItem>
          </TextField>
          <Button size="small" color="error" onClick={onUnjoin}>
            {t('joinedAccounts.unjoin', 'Unjoin')}
          </Button>
        </Stack>
      </Box>
    </ListItem>
  )
}

function JoinStatus({ account }: { account: JoinedAccount }) {
  const { t } = useTranslation()
  if (!account.status || account.status === 'active')
    return <Chip size="small" label={t('joinedAccounts.active', 'Active')} />
  return (
    <Chip
      size="small"
      color="warning"
      icon={<Icon name="lock" size="xxs" />}
      label={t('joinedAccounts.needsSignIn', 'Needs its sign-in on this device')}
    />
  )
}
