import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSelector } from 'react-redux'
import {
  Box,
  Button,
  List,
  ListItem,
  ListItemIcon,
  ListItemSecondaryAction,
  ListItemText,
  ListSubheader,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { State } from '../store'
import { selectOrganization } from '../selectors/organizations'
import {
  approveChild,
  ExternalLevel,
  linkChild,
  linkIdentity,
  OrganizationAccess,
  readOrganizationAccess,
  removeExternalMember,
  setExternalMember,
  setSignInRule,
  SignInRule,
  unlinkChild,
} from '../services/organizationAccess'
import { SelectSetting } from './SelectSetting'
import { Notice } from './Notice'
import { Icon } from './Icon'

/* The organization's sign-in rule, and what it rests on (multi-account design, "Org sign-in rule"): None, MFA, Passkey or
   SSO — SSO replacing "Require login with SAML/OIDC" — the link to the company identity in Permitteer that SSO needs,
   the external members it lets in on a passkey (or MFA) instead, and the child organizations that use this one's
   sign-in, or the parent this one uses. Shown only where the API says the rule (services/organizationAccess). */

export const OrganizationAccessSettings: React.FC = () => {
  const { t } = useTranslation()
  const organization = useSelector(selectOrganization)
  const memberships = useSelector((state: State) => state.accounts.membership)
  const others = memberships.filter(m => m.account.id !== organization.id)
  const accountId = organization.id
  const [access, setAccess] = useState<OrganizationAccess>()
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<string>()

  const read = useCallback(async () => {
    if (!accountId) return
    setAccess(await readOrganizationAccess(accountId))
  }, [accountId])

  useEffect(() => {
    setAccess(undefined)
    void read()
  }, [read])

  // A change, then the settings read again; graphql's refusal said, in its own words.
  const run = async (change: () => Promise<string | undefined>) => {
    setBusy(true)
    setRefused(undefined)
    const refusal = await change()
    if (refusal !== undefined)
      setRefused(refusal || t('organizationAccess.failed', 'That could not be changed. Try again.'))
    await read()
    setBusy(false)
  }

  if (!access) return null

  const linked = access.identityLink?.status === 'active'
  const ssoPossible = linked || access.acceptedIdentityOrgs.length > 0
  const rules: ISelect[] = [
    {
      key: 'NONE',
      name: t('organizationAccess.ruleNone', 'None'),
      description: t('organizationAccess.ruleNoneHelp', 'Membership only: members sign in any way.'),
    },
    {
      key: 'MFA',
      name: t('organizationAccess.ruleMfa', 'MFA'),
      description: t(
        'organizationAccess.ruleMfaHelp',
        'A second factor or a passkey on every sign-in that reaches it.'
      ),
    },
    {
      key: 'PASSKEY',
      name: t('organizationAccess.rulePasskey', 'Passkey'),
      description: t('organizationAccess.rulePasskeyHelp', 'A passkey on every sign-in that reaches it.'),
    },
    {
      key: 'SSO',
      name: t('organizationAccess.ruleSso', 'SSO'),
      description: ssoPossible
        ? t(
            'organizationAccess.ruleSsoHelp',
            'Your identity provider on every sign-in that reaches it; your domain’s addresses sign in through it everywhere.'
          )
        : t('organizationAccess.ruleSsoNeedsLink', 'Link your company identity first.'),
      disabled: !ssoPossible,
    },
  ]

  return (
    <List data-organization-access>
      <ListSubheader>{t('organizationAccess.title', 'Sign-in')}</ListSubheader>
      {refused && (
        <ListItem dense>
          <Notice severity="error" fullWidth>
            {refused}
          </Notice>
        </ListItem>
      )}
      <SelectSetting
        icon="shield-check"
        label={t('organizationAccess.rule', 'Sign-in rule')}
        value={access.rule}
        values={rules}
        disabled={busy}
        onChange={rule => run(() => setSignInRule(accountId, rule as SignInRule))}
      />
      <ListItem dense data-identity-link={access.identityLink?.status ?? 'none'}>
        <ListItemIcon>
          <Icon name="building-shield" size="md" fixedWidth />
        </ListItemIcon>
        <ListItemText
          primary={t('organizationAccess.identity', 'Company identity')}
          secondary={
            linked
              ? access.acceptedIdentityOrgs.length
                ? t('organizationAccess.identityAccepts', 'Linked. Accepts sign-ins from {{orgs}}', {
                    orgs: access.acceptedIdentityOrgs.map(o => o.name).join(', '),
                  })
                : t('organizationAccess.identityLinked', 'Linked to your domain and identity provider')
              : access.identityLink?.status === 'pending'
              ? t('organizationAccess.identityPending', 'Waiting for your company’s admin to approve it in Permitteer')
              : t(
                  'organizationAccess.identityNone',
                  'Not linked: link your verified domain and identity provider to use SSO'
                )
          }
        />
        {!access.identityLink && (
          <ListItemSecondaryAction>
            <Button
              size="small"
              variant="contained"
              disabled={busy || !organization.verified}
              onClick={() => run(() => linkIdentity(accountId))}
            >
              {t('organizationAccess.link', 'Link')}
            </Button>
          </ListItemSecondaryAction>
        )}
      </ListItem>
      <ExternalMembers access={access} busy={busy} run={run} accountId={accountId} />
      <ChildOrganizations access={access} busy={busy} run={run} accountId={accountId} others={others} />
    </List>
  )
}

type Section = {
  access: OrganizationAccess
  busy: boolean
  accountId: string
  run: (change: () => Promise<string | undefined>) => Promise<void>
}

function ExternalMembers({ access, busy, run, accountId }: Section) {
  const { t } = useTranslation()
  const [email, setEmail] = useState('')
  const [level, setLevel] = useState<ExternalLevel>('PASSKEY')
  const [until, setUntil] = useState('')
  const add = async () => {
    const address = email.trim()
    if (!address) return
    await run(() => setExternalMember(accountId, address, level, until ? new Date(until).toISOString() : undefined))
    setEmail('')
    setUntil('')
  }
  const levelName = (l: ExternalLevel) =>
    l === 'MFA' ? t('organizationAccess.levelMfa', 'MFA') : t('organizationAccess.levelPasskey', 'Passkey')

  return (
    <>
      <ListSubheader>{t('organizationAccess.external', 'External members')}</ListSubheader>
      <ListItem dense>
        <ListItemIcon />
        <Typography variant="caption" color="textSecondary">
          {t(
            'organizationAccess.externalHelp',
            'Members outside your domains with no account at your identity provider: they skip SSO, and need a passkey (or MFA) instead.'
          )}
        </Typography>
      </ListItem>
      {access.externalMembers.map(member => (
        <ListItem dense key={member.email} data-external={member.email}>
          <ListItemIcon>
            <Icon name="user-shield" size="md" fixedWidth />
          </ListItemIcon>
          <ListItemText
            primary={member.email}
            secondary={
              member.until
                ? t('organizationAccess.externalUntil', '{{level}}, until {{until}}', {
                    level: levelName(member.level),
                    until: new Date(member.until).toLocaleDateString(),
                  })
                : levelName(member.level)
            }
          />
          <ListItemSecondaryAction>
            <Button
              size="small"
              color="error"
              disabled={busy}
              onClick={() => run(() => removeExternalMember(accountId, member.email))}
            >
              {t('organizationAccess.remove', 'Remove')}
            </Button>
          </ListItemSecondaryAction>
        </ListItem>
      ))}
      <ListItem dense>
        <ListItemIcon />
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <TextField
            size="small"
            label={t('organizationAccess.externalEmail', 'Email')}
            value={email}
            onChange={event => setEmail(event.target.value)}
            inputProps={{ 'data-external-email': true }}
          />
          <TextField
            select
            size="small"
            label={t('organizationAccess.level', 'Needs')}
            value={level}
            onChange={event => setLevel(event.target.value as ExternalLevel)}
            sx={{ minWidth: 120 }}
          >
            <MenuItem value="PASSKEY">{levelName('PASSKEY')}</MenuItem>
            <MenuItem value="MFA">{levelName('MFA')}</MenuItem>
          </TextField>
          <TextField
            size="small"
            type="date"
            label={t('organizationAccess.until', 'Until (optional)')}
            value={until}
            onChange={event => setUntil(event.target.value)}
            InputLabelProps={{ shrink: true }}
          />
          <Button size="small" variant="contained" disabled={busy || !email.trim()} onClick={add} data-external-add>
            {t('organizationAccess.add', 'Add')}
          </Button>
        </Stack>
      </ListItem>
    </>
  )
}

function ChildOrganizations({ access, busy, run, accountId, others }: Section & { others: IMembership[] }) {
  const { t } = useTranslation()
  const [parent, setParent] = useState('')
  const pending = (status?: string) => status === 'pending'
  const candidates = others.filter(m => !access.children.some(c => c.id === m.account.id))

  return (
    <>
      <ListSubheader>{t('organizationAccess.children', 'Child organizations')}</ListSubheader>
      {access.parent ? (
        <ListItem dense data-parent={access.parent.id}>
          <ListItemIcon>
            <Icon name="sitemap" size="md" fixedWidth />
          </ListItemIcon>
          <ListItemText
            primary={t('organizationAccess.usesParent', 'Uses {{parent}}’s sign-in', { parent: access.parent.name })}
            secondary={
              pending(access.parent.status)
                ? t('organizationAccess.parentPending', 'Waiting for {{parent}}’s admin to approve', {
                    parent: access.parent.name,
                  })
                : t(
                    'organizationAccess.parentActive',
                    'Its identity provider signs your members in; its minimum rule applies'
                  )
            }
          />
          <ListItemSecondaryAction>
            <Button
              size="small"
              color="error"
              disabled={busy}
              onClick={() => run(() => unlinkChild(accountId, accountId))}
            >
              {t('organizationAccess.unlink', 'Unlink')}
            </Button>
          </ListItemSecondaryAction>
        </ListItem>
      ) : (
        !access.children.length &&
        !!candidates.length && (
          <ListItem dense>
            <ListItemIcon>
              <Icon name="sitemap" size="md" fixedWidth />
            </ListItemIcon>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <TextField
                select
                size="small"
                label={t('organizationAccess.useParent', 'Use another organization’s sign-in')}
                value={parent}
                onChange={event => setParent(event.target.value)}
                sx={{ minWidth: 260 }}
              >
                {candidates.map(m => (
                  <MenuItem key={m.account.id} value={m.account.id}>
                    {m.name}
                  </MenuItem>
                ))}
              </TextField>
              <Button
                size="small"
                variant="contained"
                disabled={busy || !parent}
                onClick={() => run(() => linkChild(accountId, parent))}
              >
                {t('organizationAccess.request', 'Request')}
              </Button>
            </Stack>
          </ListItem>
        )
      )}
      {access.children.map(child => (
        <ListItem dense key={child.id} data-child={child.id}>
          <ListItemIcon>
            <Icon name="building" size="md" fixedWidth />
          </ListItemIcon>
          <ListItemText
            primary={child.name}
            secondary={
              pending(child.status)
                ? t('organizationAccess.childPending', 'Asks to use this organization’s sign-in')
                : t('organizationAccess.childActive', 'Uses this organization’s sign-in')
            }
          />
          <ListItemSecondaryAction>
            <Box display="flex" gap={1}>
              {pending(child.status) && (
                <Button
                  size="small"
                  variant="contained"
                  disabled={busy}
                  onClick={() => run(() => approveChild(accountId, child.id))}
                >
                  {t('organizationAccess.approve', 'Approve')}
                </Button>
              )}
              <Button
                size="small"
                color="error"
                disabled={busy}
                onClick={() => run(() => unlinkChild(accountId, child.id))}
              >
                {pending(child.status)
                  ? t('organizationAccess.decline', 'Decline')
                  : t('organizationAccess.unlink', 'Unlink')}
              </Button>
            </Box>
          </ListItemSecondaryAction>
        </ListItem>
      ))}
      {!access.parent && !access.children.length && !candidates.length && (
        <ListItem dense>
          <ListItemIcon />
          <ListItemText secondary={t('organizationAccess.noChildren', 'No organization uses this one’s sign-in.')} />
        </ListItem>
      )}
    </>
  )
}
