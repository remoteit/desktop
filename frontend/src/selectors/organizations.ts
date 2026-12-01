import { createSelector } from 'reselect'
import { REMOTEIT_PRODUCT_ID } from '../models/plans'
import { CHAT_FEATURE } from '../constants'
import { byName } from '../helpers/utilHelper'
import { State } from '../store'
import {
  getUser,
  getUserId,
  getMemberships,
  getOrganizations,
  getPlans,
  getLimitsOverride,
  getPlansTests,
  optionalCustomerId,
  optionalSecondParam,
} from './state'
import { selectActiveAccountId, isUserAccount, selectActiveUser } from './accounts'
import { defaultState, canMemberView, DEFAULT_ROLE } from '../models/organization'
import { selectMembership } from './accounts'

export const selectOrganization = createSelector(
  [selectActiveAccountId, getOrganizations, selectMembership, getUser],
  (accountId, organizations, myMembership, user) => {
    const organization = organizations[accountId] || defaultState
    const membership: IOrganizationMember = { ...myMembership, user, organizationId: organization.id }
    return {
      ...organization,
      membership,
    }
  }
)

export const selectOrganizationOptions = createSelector(
  [getMemberships, getOrganizations],
  (memberships, organizations) =>
    memberships
      .map(m => {
        const org = organizations[m.account.id] || defaultState
        return {
          id: m.account.id,
          email: m.account.email,
          name: org.name || m.name,
          roleId: m.roleId,
          roleName: m.roleName,
          disabled: !org.id,
        }
      })
      .sort(byName)
)

export const selectOrganizationName = createSelector(
  [selectOrganization],
  (organization): string => organization.name || 'Unknown'
)

export const selectOrganizationReseller = createSelector([selectOrganization], organization => {
  return organization.reseller
})

export const selectResellerRef = createSelector([selectOrganizationReseller, getUser], (reseller, user) => {
  return reseller || user.reseller
})

export const selectCustomer = createSelector(
  [selectOrganizationReseller, optionalSecondParam],
  (reseller, customerId) => {
    return reseller?.customers.find(c => c.id === customerId)
  }
)

export const selectRole = createSelector([selectOrganization, selectMembership], (organization, membership) => {
  return organization.roles?.find(r => r.id === membership.roleId) || DEFAULT_ROLE
})

export const selectMembersWithAccess = createSelector(
  [selectOrganization, optionalSecondParam],
  (organization, instance?: IInstance) =>
    organization.members.filter(m => canMemberView(organization.roles, m, instance)) || []
)

export const selectRemoteitPlans = createSelector([getPlans], plans => {
  return plans.filter(p => p.product.id === REMOTEIT_PRODUCT_ID)
})

export const selectLicenses = createSelector(
  [getPlansTests, selectOrganization, optionalCustomerId],
  (tests, organization, customerId): ILicense[] => {
    if (tests.license) return tests.licenses
    if (organization.reseller && customerId) {
      const customer = organization.reseller.customers.find(c => c.id === customerId)
      return customer ? [customer.license] : []
    }
    return organization.licenses
  }
)

export const selectRemoteitLicense = createSelector(
  [selectLicenses],
  (licenses): ILicense | null => licenses.find(l => l.plan.product.id === REMOTEIT_PRODUCT_ID) || null
)

export const selectPlan = createSelector([selectRemoteitPlans, selectRemoteitLicense], (plans, license) => {
  return plans.find(plan => plan.id === license?.plan?.id)
})

export const selectLimits = createSelector([selectOrganization], (organization): ILimit[] => {
  return organization.limits || []
})

export const selectLimit = createSelector(
  [selectLimits, optionalSecondParam],
  (limits, limitName): ILimit | undefined => limits.find(limit => limit.name === limitName)
)

/* Every feature gate in the app reads this: the account's licensed limits, with the
   Test page's overrides applied on top. Overrides are a PERSONAL-account tool — an
   organization's real entitlements are never faked, so what you see on an org is what
   its license actually grants. */
export const selectLimitsLookup = createSelector(
  [selectLimits, isUserAccount, getLimitsOverride],
  (baseLimits, isUserAccount, limitsOverride): ILookup<ILimit['value']> => {
    const result: ILookup<ILimit['value']> = {}
    // Built FROM the limits the API returned: a name no license has mentioned is simply
    // absent (falsy), and there is nothing for a Test page override to attach to.
    baseLimits.forEach(l => (result[l.name] = l.value))
    if (isUserAccount)
      Object.keys(result).forEach(name => {
        if (limitsOverride[name] !== undefined) result[name] = limitsOverride[name]
      })
    return result
  }
)

const NO_LIMITS: ILookup<ILimit['value']> = {}

export const selectUserLimitsLookup = (state: State): ILookup<ILimit['value']> => {
  const userId = getUserId(state)
  // An empty id would fall through selectActiveAccountId to the active account's limits
  return userId ? selectLimitsLookup(state, userId) : NO_LIMITS
}

/* Whether this user has the Remote.It Agent: `ai-agent` in their own limits (an add-on granted to a
   person, so it works in every account) or in the limits of the organization they are working in (its
   plan covers its members). That organization is the one the chat sends with each turn (resolveChatOrg:
   the active account, when it is a membership), and the agent decides on the same pair (ai-agent
   docs/license-gate.md), so the chat never shows for a turn the agent refuses. Test Settings overrides
   fake only the user's own grant; an organization's is never faked. */
export const selectChatLicensed = (state: State): boolean => {
  const userId = getUserId(state)
  if (!userId) return false
  if (selectUserLimitsLookup(state)[CHAT_FEATURE]) return true
  const accountId = selectActiveAccountId(state)
  if (accountId === userId || !getMemberships(state).some(m => m.account.id === accountId)) return false
  return !!selectLimitsLookup(state, accountId)[CHAT_FEATURE]
}

export type IFeature = { name: string; value: boolean }

/* The boolean features the Test page lists: exactly the ones the signed-in user's license
   mentions. A feature no license carries has no row — it is granted (Admin → Add-ons for
   the add-ons), not switched on here. */
export const selectFeatures = createSelector([selectLimits], (limits): IFeature[] =>
  limits.filter(l => typeof l.value === 'boolean').map(l => ({ name: l.name, value: l.value as boolean }))
)

export const selectLicensesWithLimits = createSelector([selectLicenses, selectLimits], (licenses, limits) => {
  return {
    licenses: licenses.map(license => ({
      ...license,
      limits: limits.filter(limit => limit.license?.id === license.id),
    })),
    limits: limits.filter(limit => !limit.license),
  }
})

export const selectPermissions = createSelector(
  [selectMembership, selectOrganization],
  (membership, organization): IPermission[] => {
    return organization.roles.find(r => r.id === membership.roleId)?.permissions || []
  }
)

// Registration requires MANAGE, matching what the API enforces: graphql-api
// gates User.registrationCode/registrationCommand and RegistrationService on
// canManage() -> RolePermission.MANAGE.
//
// It is tempting to read the Roles screen's ADMIN blurb ("...and device
// registrations") as meaning ADMIN is required — it is not. A short-lived
// REGISTER permission existed in 2022 and was withdrawn (graphql-api ece69b36
// "revert REGISTER permission"), which is also why some copy used to ask for a
// non-existent "register permission".
export const selectCanRegister = createSelector([selectPermissions], (permissions): boolean =>
  permissions.includes('MANAGE')
)

export const selectOwner = createSelector(
  [selectActiveUser, selectRemoteitLicense],
  (user, license): IOrganizationMember | undefined => {
    return {
      created: user.created || new Date(),
      roleId: 'OWNER',
      license: license?.plan.commercial ? 'LICENSED' : 'UNLICENSED',
      organizationId: user.id,
      user: {
        id: user.id,
        email: user.email,
      },
    }
  }
)

export const selectAvailableUsers = createSelector(
  [state => selectLimit(state, undefined, 'org-users')],
  (limit): number => Math.max(limit?.value - limit?.actual || -1, 0)
)
