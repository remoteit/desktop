import { createSelector } from 'reselect'
import { dateSort } from '../helpers/utilHelper'
import { getUserId, getUser, getActiveId, optionalAccountId, getMemberships } from './state'

/*
  A new organization member's personal account is empty, so when they have never
  chosen an account themselves they belong in the organization they joined first.
  Undefined once they have chosen, which includes selecting their own account.
*/
export const selectDefaultAccountId = createSelector([getActiveId, getMemberships], (activeId, memberships) =>
  activeId ? undefined : [...memberships].sort((a, b) => dateSort(b.created, a.created))[0]?.account.id
)

export const selectActiveAccountId = createSelector(
  [optionalAccountId, getActiveId, getUserId],
  (accountId, activeId, userId) => accountId || activeId || userId
)

export const isUserAccount = createSelector(
  [selectActiveAccountId, getUserId],
  (activeAccountId, userId) => activeAccountId === userId
)

/* The membership of the organization the chat works in: the active account when the user belongs to
   it, else none (personal). The chat sends it with each turn, and its licence can give the chat. */
export const selectChatOrgMembership = createSelector(
  [selectActiveAccountId, getMemberships, isUserAccount],
  (accountId, memberships, isUser) => (isUser ? undefined : memberships.find(m => m.account.id === accountId))
)

export const selectActiveUser = createSelector(
  [selectActiveAccountId, getMemberships, getUser],
  (accountId, memberships, user): IUserRef => {
    const membershipOrganizations = memberships.map(m => ({
      id: m.account.id || '',
      email: m.account.email || 'unknown',
      created: m.created,
    }))
    return membershipOrganizations.find(m => m.id === accountId) || user
  }
)

const getThisMembership = createSelector([getUser], user => ({
  roleId: 'OWNER',
  roleName: 'Owner',
  license: 'UNKNOWN',
  created: user.created || new Date(),
  account: {
    id: user.id,
    email: user.email,
  },
}))

export const selectMembership = createSelector(
  [selectActiveAccountId, getMemberships, getThisMembership, isUserAccount],
  (accountId, memberships, thisMembership, isUserAccount): IMembership => {
    if (isUserAccount) return thisMembership
    return (
      memberships.find(m => m.account.id === accountId) ||
      (console.log('CANT FIND THIS MEMBERSHIP', thisMembership.license), thisMembership)
    )
  }
)
