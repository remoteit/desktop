import { createModel } from '@rematch/core'
import {
  graphQLSetOrganization,
  graphQLRemoveOrganization,
  graphQLSetMembers,
  graphQLRemoveMembers,
  graphQLAddCustomer,
  graphQLRemoveCustomer,
  graphQLSetIdentityProvider,
  graphQLCreateRole,
  graphQLUpdateRole,
  graphQLRemoveRole,
} from '../services/graphQLMutation'
import { getAccountIds } from './accounts'
import { graphQLFetchOrganizations, graphQLFetchGuests, graphQLGetResellerReportUrl } from '../services/graphQLRequest'
import { selectOrganization, selectOrganizationReseller } from '../selectors/organizations'
import { selectActiveAccountId } from '../selectors/accounts'
import { AxiosResponse } from 'axios'
import { RootModel } from '.'
import { accountReached, forgetsAccounts, newestReads } from './accountScope'
import { State } from '../store'
import i18n from '../i18n'
import { selectDeviceSessionsSetting } from '../hooks/useDeviceSessions'

export const PERMISSION: ILookup<{
  name: string
  description: string
  icon: string
  system?: boolean
  user?: boolean
  hidden?: boolean
  deviceSessions?: boolean
}> = {
  VIEW: { name: 'View', description: 'See devices and their current state', icon: 'eye', system: true },
  CONNECT: { name: 'Connect', description: 'Connect to device services', icon: 'arrow-right' },
  SCRIPTING: { name: 'Script', description: 'View and run device scripts', icon: 'scripting', hidden: false },
  MANAGE: {
    name: 'Manage',
    // Registering a device needs MANAGE, not ADMIN - the API gates it on
    // canManage(). See selectCanRegister in selectors/organizations.
    description: 'Register, edit, delete, transfer and share devices and networks',
    icon: 'pencil',
  },
  ADMIN: {
    name: 'Administer',
    description: 'Manage organization tags, scripts and members. View logs.',
    icon: 'user-pen',
    user: true,
  },
  // Exit nodes (device sessions): only by this explicit grant — connect access does not give it. Shown and sent only
  // where the device-session API is on (deviceSessionPermissions).
  EXIT: {
    name: 'Exit node',
    description: 'Send their traffic out through the devices — use them as exit nodes',
    icon: 'arrow-right-from-bracket',
    deviceSessions: true,
  },
}

// The permissions this client deals in: the device-session ones only with device sessions on — an API without them
// refuses a role that names one, even to revoke it.
export const deviceSessionPermissions = (deviceSessions: boolean) =>
  (Object.keys(PERMISSION) as IPermission[]).filter(p => deviceSessions || !PERMISSION[p].deviceSessions)

export const DEFAULT_ROLE: IOrganizationRole = {
  id: '',
  name: '',
  tag: { operator: 'ANY', values: [] },
  permissions: ['VIEW', 'CONNECT'],
  access: 'NONE',
}

export const DEFAULT_RESELLER: IReseller = {
  name: '',
  email: '',
  logoUrl: '',
  plans: [],
  customers: [],
}

export const SYSTEM_ROLES: IOrganizationRole[] = [
  {
    id: 'OWNER',
    name: 'Owner',
    system: true,
    permissions: ['VIEW', 'MANAGE', 'CONNECT', 'SCRIPTING', 'ADMIN'],
    disabled: true,
    access: 'ALL',
  },
  {
    id: 'GUEST',
    name: 'Guest',
    system: true,
    permissions: ['VIEW', 'CONNECT'],
    disabled: true,
    access: 'NONE',
  },
]

export type IOrganizationState = {
  id: string
  name: string
  created?: Date
  reseller: null | IReseller
  licenses: ILicense[]
  limits: ILimit[]
  guests: IGuest[]
  members: IOrganizationMember[]
  roles: IOrganizationRole[]
  domain?: string
  identityProvider?: {
    type: string
    clientId: string
    issuer: string
  }
  providers: null | IOrganizationProvider[]
  verificationCNAME?: string
  verificationValue?: string
  verified: boolean
  guestsLoaded: boolean
}

export const defaultState: IOrganizationState = {
  id: '',
  name: '',
  domain: undefined,
  reseller: null,
  identityProvider: undefined,
  providers: null,
  verificationCNAME: undefined,
  verificationValue: undefined,
  verified: false,
  created: undefined,
  members: [],
  roles: [...SYSTEM_ROLES],
  licenses: [],
  limits: [],
  guests: [],
  guestsLoaded: false,
}

// Each account's details, and its guests, as the newest read of them said (accountScope newestReads).
const detailReads = newestReads()
const guestReads = newestReads()

type IOrganizationAccountState = {
  initialized: boolean
  updating: boolean
  accounts: ILookup<IOrganizationState>
}

const defaultAccountState: IOrganizationAccountState = {
  initialized: false,
  updating: false,
  accounts: {},
}

export default createModel<RootModel>()({
  state: { ...defaultAccountState },
  effects: dispatch => ({
    async fetch(_: void, state) {
      const ids: string[] = getAccountIds(state)
      const active = selectActiveAccountId(state)
      const current = new Map(ids.map(id => [id, detailReads(id)]))
      const result = await graphQLFetchOrganizations(ids)
      if (result === 'ERROR') return
      // An account forgotten meanwhile, or read again since: what this read says of it is no longer so (accountScope).
      const read = await dispatch.organization.parse({ result, ids })
      const accounts = Object.fromEntries(Object.entries(read).filter(([id]) => current.get(id)?.()))
      console.log('ORGANIZATION FETCH', accounts)
      // Each account read, into the details as they are now: one that failed keeps what was read of it before.
      await dispatch.organization.setAccounts(accounts)
      // Said read by the read whose answer of the account looked at stands: one superseded for it leaves that to the
      // newer — read with no details of it yet, the organization page would take it for an account with none.
      if (!ids.includes(active) || current.get(active)?.()) await dispatch.organization.set({ initialized: true })
    },

    async fetchGuests(accountId: string) {
      const current = guestReads(accountId)
      const result = await graphQLFetchGuests(accountId)
      if (!current()) return
      if (result === 'ERROR') {
        // Without guestsLoaded, OrganizationGuestList shows its spinner until remount.
        await dispatch.organization.setActive({ guestsLoaded: true, id: accountId })
        return
      }
      const guests = parseGuests(result)
      console.log('LOAD GUESTS', accountId, guests)
      await dispatch.organization.setActive({ guests, guestsLoaded: true, id: accountId })
    },

    async parse({ result, ids }: { result: AxiosResponse<any>; ids: string[] }) {
      const data = result.data?.data?.login
      let orgs: IOrganizationAccountState['accounts'] = {}
      ids.forEach((id, index) => {
        if (!data?.[`_${index}`]) return
        const { organization, licenses, limits } = data[`_${index}`]
        orgs[id] = parseOrganization(organization)
        orgs[id].licenses = licenses?.map(l => parseLicense(l))
        orgs[id].limits = limits
      })
      return orgs
    },

    async setOrganization({ accountId, ...params }: IOrganizationSettings & { accountId: string }, state) {
      const organization = selectOrganization(state, accountId)
      await dispatch.organization.setActive({ ...params, id: accountId })
      // The account asked for, not its details' id: an organization whose details are missing (locked, or not read
      // yet) would otherwise be read by graphql as the person's own, and changed or created there.
      const result = await graphQLSetOrganization({ ...params, accountId })
      if (result !== 'ERROR') {
        if (!organization.id && accountId === state.auth.user?.id)
          dispatch.ui.set({
            successMessage: i18n.t('notices:organization.created', {
              defaultValue: 'Your organization has been created.',
            }),
          })
      }
      await dispatch.organization.fetch()
    },

    async setIdentityProvider(params: IIdentityProviderSettings & { accountId: string }) {
      dispatch.organization.set({ updating: true })
      const result = await graphQLSetIdentityProvider(params)
      if (result !== 'ERROR') {
        dispatch.ui.set({
          successMessage: params.enabled ? `${params.type} enabled.` : `${params.type} disabled.`,
        })
      } else {
        dispatch.ui.set({
          errorMessage: i18n.t('notices:organization.updateFailed', {
            type: params.type,
            defaultValue: '{{type}} update failed, please validate your form data.',
          }),
        })
      }
      await dispatch.organization.fetch()
      dispatch.organization.set({ updating: false })
    },

    async setMembers({ members, accountId }: { members: IOrganizationMember[]; accountId: string }, state) {
      const organization = selectOrganization(state, accountId)
      let updated = [...organization.members]

      members.forEach(m => {
        const index = updated.findIndex(u => u.user.email === m.user.email)
        if (index > -1) updated[index] = m
        else updated.push(m)
      })
      await dispatch.organization.setActive({ members: updated, id: accountId })

      const action = updated.length > organization.members.length ? 'added' : 'updated'
      const member = members[0]
      const result = await graphQLSetMembers(
        members.map(member => member.user.email),
        organization.id,
        member.roleId,
        member.license
      )
      if (result !== 'ERROR') {
        dispatch.ui.set({
          successMessage:
            members.length > 1
              ? `${members.length} members have been ${action}.`
              : `The member “${members[0].user.email}” has been ${action}.`,
        })
      }
      dispatch.organization.fetch()
    },

    async removeMember({ member, accountId }: { member: IOrganizationMember; accountId: string }, state) {
      const organization = selectOrganization(state, accountId)
      const result = await graphQLRemoveMembers([member.user.email], organization.id)
      if (result !== 'ERROR') {
        dispatch.organization.dropMember({ id: accountId, email: member.user.email })
        dispatch.ui.set({
          successMessage: i18n.t('notices:organization.removedNamed', {
            name: member.user?.email,
            defaultValue: 'Successfully removed “{{name}}”.',
          }),
        })
        dispatch.organization.fetch()
      }
    },

    async removeOrganization(accountId: string) {
      const result = await graphQLRemoveOrganization()
      if (result !== 'ERROR') {
        dispatch.organization.clearActive(accountId)
        dispatch.ui.set({
          successMessage: i18n.t('notices:organization.removed', {
            defaultValue: 'Your organization has been removed.',
          }),
        })
      }
    },

    async setRole({ role, accountId }: { role: IOrganizationRole; accountId: string }, state) {
      let roles = [...selectOrganization(state, accountId).roles]
      const index = roles.findIndex(r => r.id === role.id)
      const permissions = deviceSessionPermissions(selectDeviceSessionsSetting(state))
      const data = {
        id: role.id,
        name: role.name,
        grant: role.permissions,
        revoke: permissions.filter(p => !role.permissions.includes(p)),
        tag: role.tag,
        access: role.access,
        accountId,
      }

      let result
      if (index > -1) {
        roles[index] = role
        result = await graphQLUpdateRole(data)
      } else {
        result = await graphQLCreateRole(data)
        if (result !== 'ERROR') role.id = result?.data?.data?.createRole?.id
        roles.push(role)
        dispatch.ui.set({ redirect: `/organization/roles/${role.id}` })
      }

      if (result === 'ERROR') {
        dispatch.organization.fetch()
        return
      }

      dispatch.ui.set({
        successMessage: index > -1 ? `Successfully updated ${role.name}.` : `Successfully added ${role.name}.`,
      })

      await dispatch.organization.setActive({ roles, id: accountId })
    },

    async removeRole({ role, accountId }: { role: IOrganizationRole; accountId: string }, state) {
      let roles = [...selectOrganization(state, accountId).roles]
      const index = roles.findIndex(r => r.id === role.id)
      if (index > -1) roles.splice(index, 1)
      const result = await graphQLRemoveRole(role.id, accountId)

      if (result === 'ERROR') {
        dispatch.organization.fetch()
        return
      }

      dispatch.ui.set({
        successMessage: i18n.t('notices:organization.removedNamed', {
          name: role.name,
          defaultValue: 'Successfully removed “{{name}}”.',
        }),
      })
      dispatch.organization.setActive({ roles, id: accountId })
    },

    async clearActive(accountId: string) {
      dispatch.organization.dropAccount(accountId)
    },

    async setReseller({ accountId, ...params }: Partial<IReseller> & { accountId: string }, state) {
      const previousReseller = selectOrganizationReseller(state, accountId) || { ...DEFAULT_RESELLER }
      const reseller = { ...previousReseller, ...params }
      dispatch.organization.setActive({ reseller, id: accountId })
      await dispatch.organization.setOrganization({ ...params, accountId })
    },

    async addCustomer({ id, emails }: { id: string; emails: string[] }) {
      const result = await graphQLAddCustomer(emails, id)
      if (result === 'ERROR') return

      if (!result?.data?.data?.addCustomer) {
        dispatch.ui.set({
          errorMessage:
            'One of the customers couldn’t be added. \
            Users must not have an existing subscription or belong to another reseller.',
        })
        return
      }

      await dispatch.ui.set({
        successMessage:
          emails.length > 1
            ? `Successfully added ${emails.length} customers.`
            : `Successfully added “${emails[0]}” as a customer.`,
      })

      await dispatch.organization.fetch()
    },

    async removeCustomer({ id, emails }: { id: string; emails: string[] }) {
      const result = await graphQLRemoveCustomer(emails, id)
      if (result === 'ERROR') return

      if (!result?.data?.data?.removeCustomer) {
        dispatch.ui.set({
          errorMessage: i18n.t('notices:organization.customerRemoveError', {
            defaultValue: 'There was a problem removing a customer. Please contact support if the issue persists',
          }),
        })
        return
      }

      await dispatch.ui.set({
        successMessage:
          emails.length > 1
            ? `Successfully removed ${emails.length} customers.`
            : `Successfully removed “${emails[0]}” as a customer.`,
      })

      await dispatch.organization.fetch()
    },

    async resellerReportUrl(accountId: string): Promise<string | undefined> {
      const response = await graphQLGetResellerReportUrl(accountId)
      console.log('RESPONSE', response)
      if (response === 'ERROR') {
        dispatch.ui.set({
          errorMessage: i18n.t('notices:organization.resellerReportError', {
            defaultValue: 'Failed to get reseller report URL',
          }),
        })
        return
      }
      const result = response?.data?.data?.login?.account?.organization?.reseller
      console.log('RESELLER REPORT URL', result.reportUrl)
      return result?.reportUrl
    },

    // An account's details: to that account, while it is reached (accountScope).
    async setActive(params: Partial<IOrganizationState> & { id: string }, state) {
      const { id } = params
      if (!accountReached(state, id)) return
      dispatch.organization.putAccount({ id, organization: { ...selectOrganization(state, id), ...params } })
    },

    // Accounts' details as read: each to its account, while it is reached.
    async setAccounts(accounts: ILookup<IOrganizationState>, state) {
      for (const id in accounts)
        if (accountReached(state, id)) dispatch.organization.putAccount({ id, organization: accounts[id] })
    },
  }),
  reducers: {
    ...forgetsAccounts('organization'),
    putAccount(
      state: IOrganizationAccountState,
      { id, organization }: { id: string; organization: IOrganizationState }
    ) {
      state.accounts = { ...state.accounts, [id]: organization }
      return state
    },
    dropAccount(state: IOrganizationAccountState, id: string) {
      const { [id]: _, ...accounts } = state.accounts
      state.accounts = accounts
      return state
    },
    // A member gone from an account's details already read; nothing where they were not.
    dropMember(state: IOrganizationAccountState, { id, email }: { id: string; email: string }) {
      const organization = state.accounts[id]
      if (!organization) return state
      const members = organization.members.filter(m => m.user.email !== email)
      state.accounts = { ...state.accounts, [id]: { ...organization, members } }
      return state
    },
    set(state: IOrganizationAccountState, params: Partial<IOrganizationAccountState>) {
      Object.keys(params).forEach(key => (state[key] = params[key]))
      return state
    },
    reset(state: IOrganizationAccountState) {
      state = { ...defaultAccountState }
      return state
    },
  },
})

function parseGuests(result: AxiosResponse<any>) {
  const guest = result.data?.data?.login?.account?.guest || []
  const parsed: IOrganizationState['guests'] = guest.map(g => ({
    id: g.user.id,
    email: g.user.email || g.user.id,
    deviceIds: g.devices.map(d => d.id),
    networkIds: g.networks.map(n => n.id),
  }))
  return parsed
}

export function parseOrganization(data: any): IOrganizationState {
  if (!data) return { ...defaultState }
  return {
    ...defaultState,
    ...data,
    // verified: true, // for development
    // identityProvider { // for development
    //   type:
    //   clientId
    //   issuer
    // },
    created: new Date(data.created),
    reseller: data.reseller && {
      ...DEFAULT_RESELLER,
      ...data.reseller,
      customers: data.reseller.licenses.map((l): ICustomer => {
        const { user, ...license } = l
        return {
          id: user.id,
          email: user.email,
          created: user.created,
          reseller: user.reseller.email,
          license: parseLicense(license),
          limits: user.limits,
        }
      }),
    },
    members: [
      ...data.members.map(m => ({
        ...m,
        roleId: m.customRole.id,
        roleName: m.customRole.name,
        created: new Date(m.created),
        user: {
          email: m.user.email || '',
          id: m.user.id || '',
        },
      })),
    ],
    roles: [...defaultState.roles, ...data.roles],
  }
}

export function parseLicense(data): ILicense {
  return {
    ...data,
    // custom: true, // for development
    // plan: {
    //   ...data.plan,
    //   billing: true, // for development
    // },
    created: new Date(data.created),
    updated: new Date(data.updated),
    expiration: data.expiration && new Date(data.expiration),
    subscription: data.subscription && {
      ...data.subscription,
      card: data.subscription.card && {
        ...data.subscription.card,
        expiration: data.subscription.card.expiration && new Date(data.subscription.card.expiration),
      },
    },
  }
}

export function getOwnOrganization(state: State) {
  const id = state.auth.user?.id || ''
  return selectOrganization(state, id)
}

export function canMemberView(roles: IOrganizationRole[], member: IOrganizationMember, instance?: IInstance) {
  if (!instance) return true
  const role = roles.find(r => r.id === member?.roleId)
  return canRoleView(role, instance)
}

export function canRoleView(role?: Partial<IOrganizationRole>, instance?: IInstance) {
  if (instance?.shared) return false
  if (!role?.permissions?.includes('VIEW')) return false
  if (role?.tag && instance?.tags) return canViewByTags(role.tag, instance.tags)
  return true
}

export function canViewByTags(filter: ITagFilter, tags: ITag[]) {
  const names = tags.map(t => t.name)
  if (filter.operator === 'ANY') {
    return filter.values.some(tag => names.includes(tag))
  } else if (filter.operator === 'ALL') {
    return filter.values.every(tag => names.includes(tag))
  }
  return true
}
