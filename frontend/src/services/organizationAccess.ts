import { graphQLBasicRequest, graphQLRequestWithErrors, graphQLRequestWithReason, refusalOf } from './graphQL'
import { AccessNeed, accessNeedsOf } from './accessNeeds'

/* An organization's sign-in rule and the company identity behind it (multi-account design, "Org sign-in rule",
   "Company identity in Permitteer", "Child orgs"; contract §2.7). Read on their own, silently, so an API without them
   leaves the settings page as it was: undefined then, and the section is not shown. */

export type SignInRule = 'NONE' | 'MFA' | 'PASSKEY' | 'SSO'
export const SIGN_IN_RULES: SignInRule[] = ['NONE', 'MFA', 'PASSKEY', 'SSO']
export type ExternalLevel = 'MFA' | 'PASSKEY'

export type OrganizationRef = { id: string; name: string; status?: string }
export type ExternalMember = { email: string; level: ExternalLevel; until?: string }

export type OrganizationAccess = {
  rule: SignInRule
  acceptedIdentityOrgs: OrganizationRef[]
  identityLink?: { status: string; permitteerOrgId?: string }
  externalMembers: ExternalMember[]
  parent?: OrganizationRef
  children: OrganizationRef[]
}

const ruleOf = (value: unknown): SignInRule => {
  const rule = typeof value === 'string' ? (value.toUpperCase() as SignInRule) : 'NONE'
  return SIGN_IN_RULES.includes(rule) ? rule : 'NONE'
}
const levelOf = (value: unknown): ExternalLevel =>
  typeof value === 'string' && value.toUpperCase() === 'MFA' ? 'MFA' : 'PASSKEY'
const refs = (list: unknown): OrganizationRef[] =>
  Array.isArray(list)
    ? list
        .filter(o => typeof o?.id === 'string')
        .map(o => ({ id: o.id, name: o.name || o.id, ...(o.status && { status: o.status }) }))
    : []

const ACCESS_FIELDS = `
  signInRule
  acceptedIdentityOrgs { id name }
  identityLink { status permitteerOrgId }
  externalMembers { user { email } level until }
  parent { id name }
  children { id name }`

/** The organization's rule and identity, or undefined from an API without them. */
export async function readOrganizationAccess(accountId: string): Promise<OrganizationAccess | undefined> {
  const result = await graphQLBasicRequest(
    `query OrganizationAccess($accountId: String) { login { account(id: $accountId) { organization {${ACCESS_FIELDS} } } } }`,
    { accountId },
    true
  )
  if (result === 'ERROR') return undefined
  const org = result.data?.data?.login?.account?.organization
  if (!org || !('signInRule' in org)) return undefined
  const access: OrganizationAccess = {
    rule: ruleOf(org.signInRule),
    acceptedIdentityOrgs: refs(org.acceptedIdentityOrgs),
    identityLink: org.identityLink?.status
      ? {
          status: String(org.identityLink.status).toLowerCase(),
          permitteerOrgId: org.identityLink.permitteerOrgId || undefined,
        }
      : undefined,
    externalMembers: (Array.isArray(org.externalMembers) ? org.externalMembers : [])
      .filter((m: any) => typeof m?.user?.email === 'string')
      .map((m: any) => ({ email: m.user.email, level: levelOf(m.level), ...(m.until && { until: m.until }) })),
    parent: refs(org.parent ? [org.parent] : [])[0],
    children: refs(org.children),
  }
  // Which links are still waiting for the parent's approval: a field of its own, so an API without it still shows the
  // rest (every link then reads as made).
  const states = await graphQLBasicRequest(
    `query OrganizationLinkStates($accountId: String) { login { account(id: $accountId) { organization { parent { id status } children { id status } } } } }`,
    { accountId },
    true
  )
  if (states !== 'ERROR') {
    const o = states.data?.data?.login?.account?.organization
    if (access.parent && o?.parent?.status) access.parent.status = String(o.parent.status).toLowerCase()
    for (const child of refs(o?.children))
      if (child.status) {
        const known = access.children.find(c => c.id === child.id)
        if (known) known.status = String(child.status).toLowerCase()
      }
  }
  return access
}

// A change, in graphql's words where it refuses ('' where it says none); undefined where it went through.
async function change(query: string, variables: ILookup<any>): Promise<string | undefined> {
  return refusalOf(await graphQLRequestWithReason(query, variables))
}

/** How a rule change went (graphql's guards, contract §2.7): set; refused in graphql's words; refused because only the
 *  person setting it could meet it yet (ONLY_SETTER_MEETS_RULE), until asked again with confirmOnlyMe; or refused
 *  because this sign-in does not meet the new rule itself — what it needs and the upgrade that adds it, to retry from. */
export type RuleChange =
  | { set: true }
  | { refused: string }
  | { onlySetter: true }
  | { need: AccessNeed }

export async function setSignInRule(accountId: string, rule: SignInRule, confirmOnlyMe = false): Promise<RuleChange> {
  const result = await graphQLRequestWithErrors(
    `mutation SetOrganizationSignInRule($accountId: String!, $rule: SignInRule!, $confirmOnlyMe: Boolean) {
      setOrganizationSignInRule(accountId: $accountId, rule: $rule, confirmOnlyMe: $confirmOnlyMe)
    }`,
    { accountId, rule, ...(confirmOnlyMe && { confirmOnlyMe: true }) },
    { changeNeeds: true }
  )
  if (result === 'ERROR') return { refused: '' }
  if (!('reason' in result)) return { set: true }
  if (result.errors.some(error => error.extensions?.code === 'ONLY_SETTER_MEETS_RULE')) return { onlySetter: true }
  const [need] = accessNeedsOf(result.errors)
  return need ? { need } : { refused: result.reason }
}

/** Links the organization to its company identity in Permitteer: its verified domain and identity provider. */
export const linkIdentity = (accountId: string) =>
  change(`mutation LinkOrganizationIdentity($accountId: String!) { linkOrganizationIdentity(accountId: $accountId) }`, {
    accountId,
  })

export const setExternalMember = (accountId: string, email: string, level: ExternalLevel, until?: string) =>
  change(
    `mutation SetExternalMember($accountId: String!, $email: String!, $level: ExternalMemberLevel!, $until: DateTime) {
      setExternalMember(accountId: $accountId, email: $email, level: $level, until: $until)
    }`,
    { accountId, email, level, until: until || null }
  )

export const removeExternalMember = (accountId: string, email: string) =>
  change(
    `mutation RemoveExternalMember($accountId: String!, $email: String!) {
      removeExternalMember(accountId: $accountId, email: $email)
    }`,
    { accountId, email }
  )

/** This organization asks to be a child of another: pending until that one's admin approves. */
export const linkChild = (accountId: string, parentAccountId: string) =>
  change(
    `mutation LinkChildOrganization($accountId: String!, $parentAccountId: String!) {
      linkChildOrganization(accountId: $accountId, parentAccountId: $parentAccountId)
    }`,
    { accountId, parentAccountId }
  )

/** A parent's admin approves a child's request. */
export const approveChild = (accountId: string, childId: string) =>
  change(
    `mutation ApproveChildOrganization($accountId: String!, $childId: String!) {
      approveChildOrganization(accountId: $accountId, childId: $childId)
    }`,
    { accountId, childId }
  )

/** A link ended, from the child (`childId` itself) or the parent. */
export const unlinkChild = (accountId: string, childId: string) =>
  change(
    `mutation UnlinkChildOrganization($accountId: String!, $childId: String!) {
      unlinkChildOrganization(accountId: $accountId, childId: $childId)
    }`,
    { accountId, childId }
  )
