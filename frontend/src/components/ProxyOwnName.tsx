import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { List, ListItem, ListItemIcon, ListItemText, ListSubheader, Typography } from '@mui/material'
import { ProxyOwnName as OwnName } from '../services/graphQLProxy'
import {
  Location,
  graphQLRemoveLocationOwnName,
  graphQLSetLocationOwnName,
  graphQLVerifyLocationOwnName,
  isRefused,
} from '../services/graphQLLocations'
import { useAccountAdmin } from '../hooks/useAccountAdmin'
import { DnsRecords, dnsNameOf, dnsNameShape, recordState } from './DnsRecords'
import { InlineTextFieldSetting } from './InlineTextFieldSetting'
import { ListItemSetting } from './ListItemSetting'
import { Timestamp } from './Timestamp'
import { Confirm } from './Confirm'
import { Notice } from './Notice'
import { Link } from './Link'

type Props = {
  // A location with its proxy server on, for whoever manages it: its own name as its page reads it.
  location: Pick<Location, 'id' | 'name' | 'owner'> & { proxy: { ownName: OwnName | null } }
  busy: boolean // a change being made on its page: nothing else can be meanwhile
  onBusy: (busy: boolean) => void
  onChanged: () => Promise<unknown> // the location read again
}

// Room beside a line for its button, so a long line wraps before it, never under it.
const BUTTON_ROOM = '120px'

/* A proxy server's own name, free, for whoever manages its location: a name under a domain its owner controls,
   office.example.com — never example.com itself. Claimed, it is pending, with the three records to add where its DNS
   is hosted, each with its copy buttons and what the last check found of it — found, missing, or wrong with what DNS
   answered instead. Check now checks them at once: found right, its public addresses move under the name (active: the
   name and its certificate said). A record gone or wrong after that is named, and that its certificate's renewal
   fails until it is right (broken). Remove gives the name up, once confirmed: its addresses go back to Remote.It's
   names. A refusal is said in graphql's words. A name given by the account's base is said, read only (BaseGivenName). */
export const ProxyOwnName: React.FC<Props> = props =>
  props.location.proxy.ownName?.via === 'base' ? (
    <BaseGivenName location={props.location} own={props.location.proxy.ownName} />
  ) : (
    <OwnNameClaim {...props} />
  )

const OwnNameClaim: React.FC<Props> = ({ location, busy, onBusy, onChanged }) => {
  const { t } = useTranslation()
  const own = location.proxy.ownName ?? null
  const [notice, setNotice] = useState<string>()
  const [removing, setRemoving] = useState(false)
  // Its addresses are under the name: it is changed only once it is removed.
  const serving = own?.state === 'active' || own?.state === 'broken'

  const run = async (request: () => Promise<unknown>, failed: string) => {
    onBusy(true)
    const result = await request()
    setNotice(isRefused(result) ? result.reason || failed : undefined)
    await onChanged()
    onBusy(false)
    return !isRefused(result)
  }

  // A name saved as it stands is no change; emptied, it is given up — once confirmed.
  const claim = async (value: string) => {
    const name = ownNameOf(value)
    if (name === (own?.name ?? '')) return
    if (!name) return setRemoving(true)
    await run(() => graphQLSetLocationOwnName(location.id, name), t('ownName.notSet', 'Couldn’t set it. Try again.'))
  }

  // Its records checked now: found right, its addresses move under it. Read again to show what was found.
  const check = () =>
    run(
      () => graphQLVerifyLocationOwnName(location.id),
      t('ownName.notChecked', 'Couldn’t check its records. Try again.')
    )

  const remove = async () => {
    if (
      await run(
        () => graphQLRemoveLocationOwnName(location.id),
        t('ownName.notRemoved', 'Couldn’t remove it. Try again.')
      )
    )
      setRemoving(false)
  }

  return (
    <List data-own-name={own?.state ?? 'none'}>
      <ListSubheader>{t('ownName.title', 'Own name')}</ListSubheader>
      {serving && own ? (
        <ListItemSetting
          icon="earth-americas"
          label={own.name}
          subLabel={t('ownName.serving', 'To use another name, remove this one first.')}
        />
      ) : (
        <InlineTextFieldSetting
          icon="earth-americas"
          label={t('ownName.label', 'Address')}
          value={own?.name ?? ''}
          placeholder={t('ownName.placeholder', 'A name under your domain, like office.example.com')}
          filter={/[^a-zA-Z0-9.-]/g}
          maxLength={253}
          disabled={busy}
          validate={value => (ownNameOf(value) ? ownNameProblem(t, ownNameOf(value)) : undefined)}
          onSave={value => claim(String(value))}
        />
      )}
      {own && <StateLine t={t} own={own} busy={busy} onCheck={check} />}
      {own && serving && own.certificate && (
        <ListItemSetting
          icon="file-certificate"
          iconColor={own.certificate === 'ready' ? 'success' : own.certificate === 'failed' ? 'danger' : 'warning'}
          label={ownCertificateLine(t, own.certificate)}
          subLabel={t('ownName.certificate', 'Its certificate under {{name}}', { name: own.name })}
        />
      )}
      <ListItem>
        <ListItemIcon />
        <ListItemText
          secondary={
            own?.state === 'active'
              ? t(
                  'ownName.keep',
                  'Keep these records where your DNS is hosted. Remote.It renews its certificate through them.'
                )
              : t(
                  'ownName.hint',
                  'Use a name under a domain you control. Add these records where your DNS is hosted. Remote.It checks them and renews the certificate.'
                )
          }
        />
      </ListItem>
      {!!own?.records.length && (
        <ListItem>
          <DnsRecords t={t} records={own.records} data-own-name-records />
        </ListItem>
      )}
      {notice && (
        <ListItem>
          <Notice severity="error" fullWidth onClose={() => setNotice(undefined)}>
            {notice}
          </Notice>
        </ListItem>
      )}
      {own && (
        <ListItemSetting
          icon="rotate-left"
          label={t('ownName.remove', 'Remove its own name')}
          subLabel={t('ownName.removeHint', 'Its public addresses go back to Remote.It’s names.')}
          button={t('ownName.removeButton', 'Remove')}
          buttonDisabled={busy}
          secondaryContentWidth={BUTTON_ROOM}
          onButtonClick={() => setRemoving(true)}
        />
      )}
      {own && (
        <Confirm
          open={removing}
          title={t('ownName.removeTitle', 'Remove {{name}} from {{location}}?', {
            name: own.name,
            location: location.name,
          })}
          action={t('ownName.removeButton', 'Remove')}
          color="error"
          disabled={busy}
          onConfirm={remove}
          onDeny={() => setRemoving(false)}
        >
          <Typography variant="body2">
            {serving
              ? t(
                  'ownName.removeServing',
                  'Its public addresses go back to Remote.It’s names. Links to the old names stop working.'
                )
              : t('ownName.removePending', 'The name is given up. Its records can then be removed from your DNS.')}
          </Typography>
        </Confirm>
      )}
    </List>
  )
}

/* A name its account's base gave it, <label>.<base>: said read only — no records of its own, neither set nor removed
   here —, under which base, linked to the base's page for an admin of the account (pages/ProxyBasePage.tsx, /locations/base); its
   certificate, the base's, and anything not right with it, which is the base's to put right. */
const BaseGivenName: React.FC<{ location: Pick<Location, 'owner'>; own: OwnName }> = ({ location, own }) => {
  const { t } = useTranslation()
  const admin = useAccountAdmin(location.owner?.id ?? null)
  const base = baseOf(own.name)
  const serving = own.state === 'active' || own.state === 'broken'
  return (
    <List data-own-name={own.state} data-own-name-via="base">
      <ListSubheader>{t('ownName.title', 'Own name')}</ListSubheader>
      <ListItemSetting
        icon="sitemap"
        label={own.name}
        subLabel={
          <span data-own-name-base={base}>
            {t('ownName.base', 'Named under your account’s base')}{' '}
            {admin ? (
              <Link to="/locations/base" data-own-name-base-link>
                {base}
              </Link>
            ) : (
              base
            )}
          </span>
        }
      />
      {own.state !== 'active' && (
        <ListItemSetting
          icon={own.state === 'broken' ? 'triangle-exclamation' : 'hourglass'}
          iconColor={own.state === 'broken' ? 'danger' : 'warning'}
          label={
            own.state === 'broken'
              ? t('ownName.baseBroken', 'Broken: the account’s base needs its records put right')
              : t('ownName.baseWaiting', 'Not under it yet: the account’s base is not active')
          }
          subLabel={own.problem ?? undefined}
        />
      )}
      {serving && own.certificate && (
        <ListItemSetting
          icon="file-certificate"
          iconColor={own.certificate === 'ready' ? 'success' : own.certificate === 'failed' ? 'danger' : 'warning'}
          label={ownCertificateLine(t, own.certificate)}
          subLabel={[
            t('ownName.certificate', 'Its certificate under {{name}}', { name: own.name }),
            // Active, what graphql says is wrong is its certificate's: why it was not issued.
            own.state === 'active' ? own.problem : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        />
      )}
      <ListItem>
        <ListItemIcon />
        <ListItemText
          secondary={t(
            'ownName.baseHint',
            'Remote.It keeps its records and certificate under your account’s domain. There is nothing to add where your DNS is hosted.'
          )}
        />
      </ListItem>
    </List>
  )
}

// The base a name it gave is one label under.
export const baseOf = (name: string) => name.slice(name.indexOf('.') + 1)

// A name as typed: trimmed, lower case, without the root's trailing dot.
export const ownNameOf = dnsNameOf

// Why a name cannot be an own name, as far as it can be told here: DNS labels — letters, digits and hyphens, joined by
// dots —, three at least, as a name one label under a domain has. Whether it is under a domain, not one itself
// (example.co.uk has three labels, and is one), is graphql's to say, in its words.
export function ownNameProblem(t: TFunction, name: string): string | undefined {
  const shape = dnsNameShape(name)
  if (shape === 'shape') return t('ownName.problemShape', 'Letters, digits and hyphens, in parts joined by dots')
  if (shape === 'domain')
    return t('ownName.problemDomain', 'A name under your domain, as office.example.com: not the domain itself')
  return undefined
}

export { recordState }

// Where it stands, with the last check, any problem graphql says, and Check now: pending, with how many records are
// found; verified; active; broken, naming each record gone or wrong, and its certificate's renewal failing until then.
const StateLine: React.FC<{ t: TFunction; own: OwnName; busy: boolean; onCheck: () => void }> = ({
  t,
  own,
  busy,
  onCheck,
}) => {
  const found = own.records.filter(record => record.found).length
  const wrong = own.records
    .filter(record => !record.found)
    .map(record =>
      record.seen
        ? t('ownName.recordWrong', '{{name}} is wrong: it answers {{seen}}', { name: record.name, seen: record.seen })
        : t('ownName.recordMissing', '{{name}} is missing', { name: record.name })
    )
  const line = {
    pending: {
      icon: 'hourglass',
      color: 'warning' as const,
      label: t('ownName.pending', 'Pending: {{found}} of {{total}} records found', {
        found,
        total: own.records.length,
      }),
      hint: t(
        'ownName.pendingHint',
        'Add them, then check them. Once they’re right, its public addresses move under it'
      ),
    },
    verified: {
      icon: 'badge-check',
      color: 'success' as const,
      label: t('ownName.verified', 'Verified: its records are right'),
      hint: t('ownName.verifiedHint', 'Check again to move its public addresses under it'),
    },
    active: {
      icon: 'circle-check',
      color: 'success' as const,
      label: t('ownName.active', 'Active. Its public addresses are reached under it.'),
      hint: '',
    },
    broken: {
      icon: 'triangle-exclamation',
      color: 'danger' as const,
      label: wrong.length
        ? t('ownName.broken', 'Broken: {{records}}', { records: wrong.join('; ') })
        : t('ownName.brokenNone', 'Broken'),
      hint: t(
        'ownName.brokenHint',
        'It keeps serving until its certificate needs renewing, and the renewal fails until its records are right'
      ),
    },
  }[own.state] ?? { icon: 'hourglass', color: 'warning' as const, label: own.state, hint: '' }
  return (
    <ListItemSetting
      icon={line.icon}
      iconColor={line.color}
      label={line.label}
      subLabel={
        <span data-own-name-hint>
          {[line.hint, own.problem]
            .filter(Boolean)
            .map(part => `${part} · `)
            .join('')}
          {own.checked ? (
            <>
              {t('ownName.checked', 'Checked')} <Timestamp date={new Date(own.checked)} />
            </>
          ) : (
            t('ownName.notCheckedYet', 'Not checked yet')
          )}
        </span>
      }
      button={t('ownName.check', 'Check now')}
      buttonDisabled={busy}
      secondaryContentWidth={BUTTON_ROOM}
      onButtonClick={onCheck}
    />
  )
}

// The own name's certificate, remote.it's to issue and renew through its records.
export function ownCertificateLine(t: TFunction, certificate: OwnName['certificate']): string {
  if (certificate === 'ready') return t('ownName.certificateReady', 'Issued. Remote.It renews it.')
  if (certificate === 'failed')
    return t('ownName.certificateFailed', 'Not issued. Its HTTPS public addresses under it don’t work until it is.')
  return t('ownName.certificatePending', 'Not issued yet. Its HTTPS public addresses under it don’t work until it is.')
}
