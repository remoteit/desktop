import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSelector } from 'react-redux'
import { useHistory } from 'react-router-dom'
import { Button, List, TextField, Typography } from '@mui/material'
import { selectActiveAccountId } from '../selectors/accounts'
import {
  Location,
  graphQLCreateLocation,
  graphQLSetLocationExit,
  graphQLSetLocationProxy,
  isRefused,
} from '../services/graphQLLocations'
import { nameTooLong, nameTooLongWords } from '../helpers/locationWords'
import { locationsRead } from '../services/locationChanges'
import { ProxyKindChoice } from '../components/ProxyKindChoice'
import { ListItemCheckbox } from '../components/ListItemCheckbox'
import { Container } from '../components/Container'
import { FormField } from '../components/FormField'
import { Gutters } from '../components/Gutters'
import { Notice } from '../components/Notice'
import { Title } from '../components/Title'

// A label is a lower case letter, then letters and digits: what is typed is kept to those. graphql says the rest.
const LABEL_MAX = 29

/* Creating a location: its name, an optional label (its proxy server's address starts with it; made from the name
   where none is given), and the roles to turn on — a proxy server, reached from the internet or the local network
   only, and an exit. The location is made, each role chosen turned on, and its page opens: devices are added there.
   A role refused is said in graphql's words, the location kept: try again, or open it. The form is one account's: a
   location made is never changed under another's, so it starts over when another account is chosen. */
export const LocationAddPage: React.FC = () => {
  const accountId = useSelector(selectActiveAccountId)
  // What is being created outlasts the form that asked: nothing more is created, under any account, until it ends.
  const [busy, setBusy] = useState(false)
  return <AccountLocationAdd key={accountId} accountId={accountId} busy={busy} setBusy={setBusy} />
}

type FormProps = { accountId: string; busy: boolean; setBusy: (busy: boolean) => void }

const AccountLocationAdd: React.FC<FormProps> = ({ accountId, busy, setBusy }) => {
  // Whether this is still the form shown: one left for another account's goes nowhere when its create ends.
  const here = useRef(true)
  useEffect(
    () => () => {
      here.current = false
    },
    []
  )
  const { t } = useTranslation()
  const history = useHistory()
  const [name, setName] = useState('')
  const [label, setLabel] = useState('')
  const [proxy, setProxy] = useState(false)
  const [local, setLocal] = useState(false)
  const [exit, setExit] = useState(false)
  const [made, setMade] = useState<Location>()
  // The roles turned on already, so trying again turns on only those still off.
  const [on, setOn] = useState<{ proxy?: boolean; exit?: boolean }>({})
  const [refusal, setRefusal] = useState<string>()
  const tooLong = nameTooLong(name.trim())

  const create = async () => {
    setBusy(true)
    setRefusal(undefined)
    let location = made
    if (!location) {
      const created = await graphQLCreateLocation({ name: name.trim(), label: label || undefined, accountId })
      if (isRefused(created)) {
        setBusy(false)
        return setRefusal(created.reason || t('locationAdd.notMade', 'Couldn’t create the location. Try again.'))
      }
      location = created
      setMade(created)
    }
    const done = { ...on }
    if (proxy && !done.proxy) {
      const turned = await graphQLSetLocationProxy(location.id, true, { local })
      if (isRefused(turned))
        return refused(
          done,
          t('locationAdd.proxyRefused', 'Location created, but its proxy server wasn’t turned on.'),
          turned.reason
        )
      done.proxy = true
    }
    if (exit && !done.exit) {
      const turned = await graphQLSetLocationExit(location.id, true)
      if (isRefused(turned))
        return refused(
          done,
          t('locationAdd.exitRefused', 'Location created, but its exit wasn’t turned on.'),
          turned.reason
        )
      done.exit = true
    }
    setOn(done)
    setBusy(false)
    // The list beside it has the new location before it opens (services/locationChanges).
    await locationsRead()
    if (here.current) history.push(`/locations/${location.id}`)
  }

  const refused = (done: typeof on, what: string, reason: string) => {
    setOn(done)
    setBusy(false)
    setRefusal([what, reason || t('locationAdd.tryAgain', 'Try again.')].join(' '))
  }

  return (
    <Container
      gutterBottom
      bodyProps={{ verticalOverflow: true }}
      header={
        <>
          <Typography variant="h1">
            <Title>{t('locationAdd.title', 'Create location')}</Title>
          </Typography>
          <Gutters top={null} bottom="sm">
            <Typography variant="body2" color="textSecondary">
              {t('locationAdd.intro', 'Name the location and choose what it does. You add its devices next.')}
            </Typography>
          </Gutters>
        </>
      }
    >
      <List>
        <FormField>
          <TextField
            autoFocus
            variant="filled"
            label={t('locationAdd.name', 'Name')}
            placeholder={t('locationAdd.namePlaceholder', 'Home, Office, Lab')}
            value={made ? made.name : name}
            disabled={!!made}
            error={tooLong}
            helperText={tooLong ? nameTooLongWords(t) : undefined}
            InputLabelProps={{ shrink: true }}
            onChange={event => setName(event.target.value)}
            data-name
          />
        </FormField>
        <FormField help={t('locationAdd.labelHint', 'Its proxy server’s address starts with it. It can’t be changed.')}>
          <TextField
            variant="filled"
            label={t('locationAdd.label', 'Label')}
            placeholder={t('locationAdd.labelAutomatic', 'Made from the name')}
            value={made ? made.label : label}
            disabled={!!made}
            InputLabelProps={{ shrink: true }}
            inputProps={{ maxLength: LABEL_MAX }}
            onChange={event => setLabel(event.target.value.toLowerCase().replace(/[^a-z0-9]/g, ''))}
            data-label
          />
        </FormField>
      </List>
      <Typography variant="subtitle1">{t('locationAdd.roles', 'What it does')}</Typography>
      <List>
        <ListItemCheckbox
          label={t('locationAdd.proxy', 'Proxy server')}
          subLabel={t('locationAdd.proxyHint', 'Serves public addresses for your services.')}
          checked={proxy}
          disabled={busy || !!on.proxy}
          onClick={setProxy}
          data-role-proxy
        />
        <ListItemCheckbox
          label={t('locationAdd.exit', 'Exit')}
          subLabel={t('locationAdd.exitHint', 'Devices routed through it send their internet traffic out from here.')}
          checked={exit}
          disabled={busy || !!on.exit}
          onClick={setExit}
          data-role-exit
        />
      </List>
      {proxy && !on.proxy && <ProxyKindChoice local={local} disabled={busy} onChange={setLocal} />}
      {refusal && (
        <Gutters>
          <Notice severity="error" fullWidth>
            {refusal}
          </Notice>
        </Gutters>
      )}
      <Gutters top="lg">
        <Button
          variant="contained"
          disabled={busy || (!made && (!name.trim() || tooLong))}
          onClick={create}
          data-create
        >
          {made ? t('locationAdd.again', 'Try again') : t('locationAdd.create', 'Create location')}
        </Button>
        <Button disabled={busy} onClick={() => history.push(made ? `/locations/${made.id}` : '/locations')} data-leave>
          {made ? t('locationAdd.open', 'Open location') : t('locationAdd.cancel', 'Cancel')}
        </Button>
      </Gutters>
    </Container>
  )
}
