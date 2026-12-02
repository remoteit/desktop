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
  ListItemSecondaryAction,
  ListItemText,
  ListSubheader,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { State } from '../store'
import { useReadOf } from '../hooks/useReadOf'
import { selectOrganization } from '../selectors/organizations'
import {
  ExternalLevel,
  linkChild,
  linkIdentity,
  OrganizationAccess,
  readOrganizationAccess,
  removeExternalMember,
  RuleChange,
  setExternalMember,
  setSignInRule,
  SignInRule,
  unlinkChild,
} from '../services/organizationAccess'
import { SelectSetting } from './SelectSetting'
import { Notice } from './Notice'
import { Icon } from './Icon'
import { AccessLockLabel } from './AccessUpgradeDialog'
import { AccessNeed, continueUpgrade, stopWatchingUpgrade } from '../services/accessNeeds'

/* The organization's sign-in rule, and what it rests on (multi-account design, "Org sign-in rule"): None, MFA, Passkey or
   SSO — SSO replacing "Require login with SAML/OIDC" — the link to the company identity in Permitteer that SSO needs,
   the external members it lets in on a passkey (or MFA) instead, and the child organizations that use this one's
   sign-in, or the parent this one uses. Shown only where the API says the rule (services/organizationAccess).
   A rule is set only where it cannot lock the organization out unseen (contract §2.7): one this sign-in does not meet
   itself asks for the sign-in it needs — the upgrade opened as for a locked organization — and is set again once it is
   done; one only the person setting it could meet yet is set only once they say so (confirmOnlyMe). */

// A rule change waiting on the person: their word that only they could meet it, or the upgrade it needs. Kept with
// the organization it is for, so another organization opened meanwhile is never asked about it.
type Waiting =
  | { accountId: string; rule: SignInRule; confirm: true }
  | { accountId: string; rule: SignInRule; confirmOnlyMe: boolean; need: AccessNeed; failed?: boolean }

export const OrganizationAccessSettings: React.FC = () => {
  const { t } = useTranslation()
  const organization = useSelector(selectOrganization)
  const memberships = useSelector((state: State) => state.accounts.membership)
  const organizations = useSelector((state: State) => state.organization.accounts)
  // The other organizations this person may administer: an owner or admin, or a custom role with ADMIN — one whose
  // roles are not read yet is offered, and graphql decides.
  const others = memberships.filter(m => {
    if (m.account.id === organization.id || m.roleId === 'MEMBER') return false
    if (m.roleId === 'OWNER' || m.roleId === 'ADMIN') return true
    const role = organizations[m.account.id]?.roles?.find(r => r.id === m.roleId)
    return !role || role.permissions.includes('ADMIN')
  })
  const accountId = organization.id
  const [access, read] = useReadOf(accountId || undefined, readOrganizationAccess)
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<string>()
  const [waiting, setWaiting] = useState<Waiting>()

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

  // A rule change's outcome: set, refused (said), or waiting on the person. Whether it is no longer waiting on an upgrade.
  const settle = async (rule: SignInRule, confirmOnlyMe: boolean, outcome: RuleChange): Promise<boolean> => {
    if ('need' in outcome) {
      setWaiting({ accountId, rule, confirmOnlyMe, need: outcome.need })
      return false
    }
    setWaiting('onlySetter' in outcome ? { accountId, rule, confirm: true } : undefined)
    if ('refused' in outcome)
      setRefused(outcome.refused || t('organizationAccess.failed', 'That could not be changed. Try again.'))
    await read()
    return true
  }

  const changeRule = async (rule: SignInRule, confirmOnlyMe = false) => {
    setBusy(true)
    setRefused(undefined)
    setWaiting(undefined)
    await settle(rule, confirmOnlyMe, await setSignInRule(accountId, rule, confirmOnlyMe))
    setBusy(false)
  }

  // Continue: the upgrade opened, and the change made again each time the person is back, until it is no longer refused
  // for what this sign-in lacks.
  const upgrade = async (wait: Extract<Waiting, { need: AccessNeed }>) => {
    setBusy(true)
    const opened = await continueUpgrade(wait.need, async () =>
      settle(wait.rule, wait.confirmOnlyMe, await setSignInRule(wait.accountId, wait.rule, wait.confirmOnlyMe))
    )
    if (!opened) setWaiting({ ...wait, failed: true })
    setBusy(false)
  }

  const cancel = () => {
    stopWatchingUpgrade()
    setWaiting(undefined)
  }

  if (!access) return null
  const shown = waiting?.accountId === accountId ? waiting : undefined
  const orgName = organization.name || t('accessUpgrade.thisOrganization', 'This organization')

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
        onChange={rule => changeRule(rule as SignInRule)}
      />
      {shown && 'confirm' in shown && (
        <Dialog open onClose={cancel} maxWidth="xs" fullWidth data-only-setter={shown.rule}>
          <DialogTitle>{t('organizationAccess.onlySetterTitle', 'Only you could meet this rule')}</DialogTitle>
          <DialogContent>
            <Typography variant="body2">
              {t('organizationAccess.onlySetterBody', {
                org: orgName,
                defaultValue:
                  'No other owner or admin of {{org}} could meet this sign-in rule yet: only you, setting it. Everyone else who reaches {{org}} may be locked out until they can.',
              })}
            </Typography>
          </DialogContent>
          <DialogActions>
            <Button onClick={cancel} disabled={busy}>
              {t('common.cancel', 'Cancel')}
            </Button>
            <Button
              variant="contained"
              color="warning"
              disabled={busy}
              onClick={() => changeRule(shown.rule, true)}
              data-only-setter-confirm
            >
              {t('organizationAccess.onlySetterConfirm', 'Set it anyway')}
            </Button>
          </DialogActions>
        </Dialog>
      )}
      {shown && 'need' in shown && (
        <Dialog open onClose={cancel} maxWidth="xs" fullWidth data-rule-upgrade={shown.need.code}>
          <DialogTitle>
            <AccessLockLabel code={shown.need.code} org={orgName} />
          </DialogTitle>
          <DialogContent>
            <Typography variant="body2" gutterBottom>
              {shown.need.code === 'SSO_REQUIRED'
                ? t('organizationAccess.ruleUpgradeSso', {
                    org: orgName,
                    defaultValue:
                      'Your own sign-in must meet this rule too: it needs {{org}}’s SSO. Continue opens it; sign in there, then come back here and the rule is set.',
                  })
                : t(
                    'organizationAccess.ruleUpgradeStepUp',
                    'Your own sign-in must meet this rule too: it needs a stronger sign-in. Continue opens it; confirm it is you there, then come back here and the rule is set.'
                  )}
            </Typography>
            {shown.failed && (
              <Typography variant="body2" color="error">
                {t('accessUpgrade.failed', 'Could not open the sign-in. Try again.')}
              </Typography>
            )}
          </DialogContent>
          <DialogActions>
            <Button onClick={cancel} disabled={busy}>
              {t('common.cancel', 'Cancel')}
            </Button>
            <Button variant="contained" disabled={busy} onClick={() => upgrade(shown)} data-rule-upgrade-continue>
              {t('accessUpgrade.continue', 'Continue')}
            </Button>
          </DialogActions>
        </Dialog>
      )}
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
              : t(
                  'organizationAccess.identityNone',
                  'Not linked: link your verified domain and identity provider to use SSO'
                )
          }
        />
        {/* Not linked (never, or a link that ended): Link. Only an admin of the company's organization on the sign-in
            service can make it, and anybody else is told so — said where any refusal is (run). */}
        {!linked && (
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
  // A link is made only by an admin of both organizations, active at once — there is no request for the other side to
  // approve. Offered: the other organizations this person may administer; graphql decides, and its refusal is said where
  // any refusal is (run). The choice is one still offered, or none.
  const candidates = others.filter(m => !access.children.some(c => c.id === m.account.id))
  const chosen = candidates.some(m => m.account.id === parent) ? parent : ''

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
            secondary={t(
              'organizationAccess.parentActive',
              'Its identity provider signs your members in; its minimum rule applies'
            )}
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
            <Stack spacing={0.5}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <TextField
                  select
                  size="small"
                  label={t('organizationAccess.useParent', 'Use another organization’s sign-in')}
                  value={chosen}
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
                  disabled={busy || !chosen}
                  onClick={() => run(() => linkChild(accountId, chosen))}
                  data-link-parent
                >
                  {t('organizationAccess.link', 'Link')}
                </Button>
              </Stack>
              <Typography variant="caption" color="textSecondary">
                {t('organizationAccess.linkParentNote', 'Only an admin of both organizations can link them.')}
              </Typography>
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
            secondary={t('organizationAccess.childActive', 'Uses this organization’s sign-in')}
          />
          <ListItemSecondaryAction>
            <Button
              size="small"
              color="error"
              disabled={busy}
              onClick={() => run(() => unlinkChild(accountId, child.id))}
            >
              {t('organizationAccess.unlink', 'Unlink')}
            </Button>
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
