import i18n from '../i18n'
import { State } from '../store'
import { createModel } from '@rematch/core'
import { getDevices } from '../selectors/devices'
import { selectActiveAccountId } from '../selectors/accounts'
import { graphQLCreateOrganization, graphQLLeaveMembership } from '../services/graphQLMutation'
import { graphQLBasicRequest, refusalOf } from '../services/graphQL'
import { AxiosResponse } from 'axios'
import { devicesReadAlone, mergeDevice } from './devices'
import type { AccessCode, AccessNeed } from '../services/accessNeeds'
import { RootModel } from '.'
import {
  CONNECTIONS_ACCOUNT,
  FORGET_ACCOUNTS,
  LET_IN_ACCOUNTS,
  accountReached,
  forgetAccounts,
  forgetsAccounts,
  requestStarted,
  startOf,
} from './accountScope'

export type IAccountsState = {
  membership: IMembership[]
  activeId?: string // user.id
  standaloneOrganizations?: boolean
  pendingOrganizationClosures?: PendingOrganizationClosure[]
  /** Accounts this sign-in does not meet the sign-in rule of (services/accessNeeds), by id. */
  locks?: ILookup<AccessNeed>
  /** A locked account the person opened: asked about it (AccessUpgradeDialog). */
  prompt?: string
  /** How many times an account was let in (letIn): a read made before one is not one made since
   *  (hooks/useAccountLocked useLetIn). */
  letIn?: number
}

// graphql's `login { access { status } }`, as the code its refusals carry.
const ACCESS_STATUS: ILookup<AccessCode> = { sso_required: 'SSO_REQUIRED', step_up_required: 'STEP_UP_REQUIRED' }

export type PendingOrganizationClosure = { organizationId: string; name: string }

function membershipFrom(data): IMembership {
  const { account, name, standalone } = data.organization
  return {
    created: new Date(data.created),
    roleId: data.customRole.id,
    roleName: data.customRole.name,
    license: data.license || 'UNKNOWN',
    account: { ...account, email: account.email || '' },
    name,
    // Older servers use the same query, and every login-backed organization has an account email.
    standalone: standalone ?? account.email == null,
  }
}

// Membership reads made: only the latest one's answer is taken.
let membershipReads = 0

// Where the locks stand (settleLocks): when the newest access read applied started, and each account's newest refusal
// since.
let accessAt = 0
const refusedAt = new Map<string, number>()
// When each account was last forgotten (left, unjoined, another role): a refusal from a request made before puts no lock
// back.
const forgottenAt = new Map<string, number>()
// The access read each account was last read again for (let in, or recovered from a refusal it outdates).
const recovered = new Map<string, number>()

const accountsState: IAccountsState = {
  membership: [],
  activeId: undefined,
}

export default createModel<RootModel>()({
  state: { ...accountsState },
  effects: dispatch => ({
    /** The memberships read again. An account reached now with another role is read again too — but by a full sync
     *  that read them (`syncing`: CloudSync.core), which reads everything after them anyway. */
    async fetch({ syncing }: { syncing?: boolean } = {}) {
      void dispatch.accounts.fetchOrganizationClosures()
      const read = ++membershipReads
      const result = await graphQLBasicRequest(
        ` query Accounts {
              login {
                membership {
                  created
                  customRole {
                    id
                    name
                  }
                  license
                  organization {
                    name
                    account {
                      id
                      email
                      picture
                    }
                  }
                }
              }
            }`
      )
      // Only the latest read's memberships: an older one answering after would look like the change back.
      if (result === 'ERROR' || read !== membershipReads) return
      const changed: string[] = await dispatch.accounts.parse(result)
      if (syncing || !changed.length) return
      await Promise.all(changed.map(id => dispatch.accounts.reopen(id)))
      // Every account's sessions are read at once: those of one forgotten for its role are read again however it is shown.
      void dispatch.sessions.fetch()
    },
    /** Answers the accounts reached now with another role: forgotten, to be read again. */
    async parse(gqlResponse: AxiosResponse<any>, state): Promise<string[]> {
      const gqlData = gqlResponse.data?.data?.login
      console.log('MEMBERSHIPS', gqlData)
      if (!gqlData) return []
      const membership = gqlData.membership || []
      const memberships: IMembership[] = membership.map(membershipFrom)
      // Only an organization the user has left is stale - their own id means they
      // deliberately selected their personal account, which selectDefaultAccountId reads.
      const activeId = state.accounts.activeId
      const userId = state.auth.user?.id || state.user.id
      const stale = !!activeId && activeId !== userId && !memberships.some(m => m.account.id === activeId)
      if (stale) dispatch.ui.set({ selected: [], selectionAnchor: undefined })
      // Accounts no longer reached (an organization left, a join ended): what was read of them goes, so a device only they
      // reached is never shown from the cache without asking again. So does what was read of one reached now with
      // another role — through another joined sign-in, or changed by an admin: it was read with the access it had, and
      // is read again.
      const left = state.accounts.membership
        .map(m => m.account.id)
        .filter(id => id !== userId && !memberships.some(m => m.account.id === id))
      const changed = state.accounts.membership
        .filter(before => memberships.some(m => m.account.id === before.account.id && m.roleId !== before.roleId))
        .map(m => m.account.id)
      dispatch.accounts.set({ membership: memberships, ...(stale ? { activeId: undefined } : {}) })
      if (left.length || changed.length) await dispatch.accounts.forget([...left, ...changed])
      void dispatch.accounts.fetchAccess()
      return changed
    },
    /** Every org's state for this sign-in (graphql `login { access }`): the locks, said again. Nothing from an API
     *  without it. Answers whether it was read: a caller acting on what no lock says (pruning) acts only on one. */
    async fetchAccess(): Promise<boolean> {
      const result = await graphQLBasicRequest(
        '{ login { access { organizationId status via as proofUntil url } } }',
        {},
        true
      )
      if (result === 'ERROR') return false
      const access = result.data?.data?.login?.access
      if (!Array.isArray(access)) return false
      // Loaded when used: the sign-in's module is no part of the store's.
      const { oidcUpgradeURL } = await import('../services/oidc')
      const locks: ILookup<AccessNeed> = {}
      for (const each of access) {
        const code = ACCESS_STATUS[each?.status]
        const url = oidcUpgradeURL(each?.url)
        if (code && url && typeof each.organizationId === 'string')
          locks[each.organizationId] = { code, accountId: each.organizationId, account: each.as || undefined, url }
      }
      // Placed by the attempt that answered (a dropped read is sent again: post).
      await dispatch.accounts.settleLocks({ locks, at: startOf(result), whole: true })
      return true
    },
    /** Refusals that said an account needs more of this sign-in: locked, beside those known. `at`: when the refused
     *  request started (accountScope startOf). */
    async lock({ needs, at }: { needs: AccessNeed[]; at: number }) {
      const locks: ILookup<AccessNeed> = {}
      needs.forEach(need => (locks[need.accountId] = { ...locks[need.accountId], ...need }))
      await dispatch.accounts.settleLocks({ locks, at, whole: false })
    },
    /** The one way the locks change: an answer placed by when its request started — the whole of them (`whole`:
     *  fetchAccess), or some locked (a refusal). One older than what is known already changes nothing: an access read
     *  out while a newer one cleared a lock never puts it back, nor clears one a newer refusal set; a refusal older than
     *  the newest access read never locks again what it cleared. Each account no longer locked is let in. */
    async settleLocks({ locks, at, whole }: { locks: ILookup<AccessNeed>; at: number; whole: boolean }, state) {
      const known = state.accounts.locks || {}
      if (at < accessAt) {
        // A refusal older than the newest access read, for an account that read found open: no lock — but what was
        // refused was read before the account was open, and is read again once (letIn), as for any account let in.
        // Once an access read: one recovery for every refusal it outdates, none where that read let the account in.
        const open = whole
          ? []
          : Object.keys(locks).filter(id => !known[id] && accountReached(state, id) && recovered.get(id) !== accessAt)
        open.forEach(id => recovered.set(id, accessAt))
        if (open.length) await dispatch.accounts.letIn(open)
        return
      }
      let next: ILookup<AccessNeed>
      if (whole) {
        accessAt = at
        next = { ...locks }
        // A refusal newer than this read still stands; one older is what this read says now.
        for (const [id, refused] of [...refusedAt]) {
          if (refused <= at) refusedAt.delete(id)
          else if (known[id]) next[id] = known[id]
        }
      } else {
        next = { ...known }
        // Each account's newest refusal says what it needs: an older one answering after it changes nothing — nor one
        // made before its account was left (forgotten): it puts no lock back.
        for (const id of Object.keys(locks)) {
          if (at < (refusedAt.get(id) || 0) || at < (forgottenAt.get(id) || 0)) continue
          next[id] = { ...known[id], ...locks[id] }
          refusedAt.set(id, at)
        }
      }
      const letIn = Object.keys(known).filter(id => !next[id])
      if (whole) letIn.forEach(id => recovered.set(id, at))
      dispatch.accounts.set({ locks: next })
      if (letIn.length) await dispatch.accounts.letIn(letIn)
    },
    /** Accounts let in — however: an upgrade made here, in another tab, or by the menu app on the same session. What
     *  was read of each while it was locked is no answer: it goes from every cache beside the store, and each read of it
     *  still out lands nowhere (forgetAccounts: its generation changes, so what is shown of it reads again). The store
     *  keeps no refusal — a refused read writes nothing — so its slices stay, settings and all, and are read again in
     *  place: each account reopened (everything, where it is the one looked at; until then its details may never have
     *  been read, and the switcher cannot open it), every account's sessions, and the devices of saved connections — of
     *  which those it left out while locked come back; none is pruned for it, a lock elsewhere may still hide one. */
    async letIn(accountIds: string[], state) {
      forgetAccounts(accountIds)
      // Every list of theirs needs reading again (models/lists), and none is loading: the one looked at is read again
      // now by its reopen — another, should the person switch first, wherever it is next looked at.
      dispatch({ type: LET_IN_ACCOUNTS, payload: accountIds })
      const active = selectActiveAccountId(state)
      dispatch.accounts.countLetIn()
      await Promise.all(accountIds.map(id => dispatch.accounts.reopen(id)))
      // The one looked at was read again whole (reopen: sessions and connections with it).
      if (accountIds.includes(active)) return
      void dispatch.sessions.fetch()
      void dispatch.connections.fetch({ prune: false })
    },
    /** An account opened: asked about where it is locked. */
    async open(accountId: string, state) {
      await dispatch.accounts.select(accountId)
      if (state.accounts.locks?.[accountId]) dispatch.accounts.set({ prompt: accountId })
    },
    /** An account that is open now: read again — everything, where it is the one looked at. */
    async reopen(accountId: string, state) {
      if (state.accounts.prompt === accountId) dispatch.accounts.set({ prompt: undefined })
      if (selectActiveAccountId(state) !== accountId) return void dispatch.organization.fetch()
      const { default: cloudSync } = await import('../services/CloudSync')
      await cloudSync.all({ prune: false })
    },
    async fetchOrganizationClosures() {
      const result = await graphQLBasicRequest('{ pendingOrganizationClosures { organizationId name } }', {}, true)
      if (result === 'ERROR') return
      const pending = result.data?.data?.pendingOrganizationClosures
      if (!Array.isArray(pending)) return
      dispatch.accounts.set({
        standaloneOrganizations: true,
        pendingOrganizationClosures: pending,
      })
    },
    async createOrganization({
      name,
      submissionId,
    }: {
      name: string
      submissionId: string
    }): Promise<string | undefined> {
      const result = await graphQLCreateOrganization(name, submissionId)
      if (result === 'ERROR' || 'reason' in result) return refusalOf(result) ?? ''
      const data = result.data?.data?.createOrganization
      if (!data) return ''
      const member = membershipFrom(data)
      // A member first: an account's details are written only while it is reached (accountScope).
      dispatch.accounts.addMembership(member)
      await dispatch.organization.setActive({ id: member.account.id, name: member.name })
      void dispatch.organization.fetch()
    },
    async organizationClosed(id: string, state) {
      const active = selectActiveAccountId(state) === id
      dispatch.accounts.removeMembership(id)
      // Gone from the memberships here, so no later read finds it left: what was read of it goes now.
      await dispatch.accounts.forget([id])
      if (active) await dispatch.accounts.select(state.user.id)
      void dispatch.accounts.fetchOrganizationClosures()
      void dispatch.organization.fetch()
      return active
    },
    /*
      The one way to switch accounts - every account scoped list has to be re-fetched
      or it keeps showing the previous account's data. Callers own their navigation.
    */
    async select(accountId: string, state) {
      await dispatch.logs.reset()
      if (accountId !== selectActiveAccountId(state))
        await dispatch.ui.set({ selected: [], selectionAnchor: undefined })
      await dispatch.accounts.set({ activeId: accountId })
      dispatch.networks.fetchIfEmpty(accountId)
      dispatch.devices.fetchIfEmpty(accountId)
      dispatch.files.fetchIfEmpty(accountId)
      dispatch.tags.fetchIfEmpty(accountId)
      dispatch.products.fetchIfEmpty(accountId)
      dispatch.partnerStats.fetchIfEmpty(accountId)
    },
    async leaveMembership(id: string, state) {
      const { membership } = state.accounts
      const result = await graphQLLeaveMembership(id)
      if (result !== 'ERROR') {
        dispatch.accounts.set({ membership: membership.filter(m => m.account.id !== id) })
        // Gone from the memberships here, so no later read finds it left: what was read of it goes now.
        await dispatch.accounts.forget([id])
        await dispatch.accounts.select(state.user.id)
        dispatch.ui.set({
          successMessage: i18n.t('notices:organization.left', {
            defaultValue: 'You have successfully left the organization.',
          }),
        })
      }
    },
    async setDevices({ devices, accountId }: { devices: IDevice[]; accountId: string }) {
      await dispatch.devices.set({ all: devices, accountId })
    },
    /*
       Takes new list of devices and merges the existing into them
       -- forgets any existing devices that are not in the new devices
       -- used when new device list query is made
    */
    async truncateMergeDevices(
      { devices, accountId, since }: { devices?: IDevice[]; accountId: string; since?: number },
      state
    ) {
      if (!devices) return
      const all = getDevices(state, accountId)
      const mergedDevices = devices.map(device => {
        const overwrite = all.find(o => o.id === device.id)
        if (!overwrite) return device
        // Read whole on its own since the list was asked for: that read is newer, kept as it is.
        // Its visibility the list's: the list lists it.
        if (since !== undefined && devicesReadAlone.since(`${accountId}/${device.id}`, since))
          return { ...overwrite, hidden: device.hidden }
        return mergeDevice(overwrite, device)
      })
      // Devices held hidden (read on their own: a device's page, a network's) the list does not list stay: out of the
      // list either way, and a page showing one keeps what its own read found.
      // Not the devices of saved connections: that list is every one it holds, and says which are gone.
      // Kept, but to be read again before shown in detail (loaded no more): the list no longer vouches for them.
      const held =
        accountId === CONNECTIONS_ACCOUNT
          ? []
          : all
              .filter(device => device.hidden && !devices.some(read => read.id === device.id))
              .map(device => ({ ...device, loaded: false }))

      await dispatch.accounts.setDevices({ devices: [...mergedDevices, ...held], accountId })
    },
    /*     
      Keeps the existing devices and device list order and merges in newly loaded device data
      -- For adding hidden device data or fully loaded device data
    */
    async mergeDevices({ devices, accountId }: { devices?: IDevice[]; accountId: string }, state) {
      if (!devices || !devices.length) return
      const all = getDevices(state, accountId)
      const devicesMap = new Map(devices.map(device => [device.id, device]))

      let mergedDevices: IDevice[] = all.map(overwrite => {
        const device = devicesMap.get(overwrite.id)
        if (device) {
          return mergeDevice(overwrite, device)
        } else {
          return overwrite
        }
      })

      const append: IDevice[] = devices.filter(k => !all.find(ow => ow.id === k.id))
      if (append.length) console.log('APPENDING DEVICES IN MERGE', { mergeDevice, append })

      await dispatch.accounts.setDevices({ devices: [...mergedDevices, ...append], accountId })
    },
    /* 
      Used when loading more devices from device list 
    */
    async appendUniqueDevices({ devices, accountId }: { devices?: IDevice[]; accountId: string }, state) {
      if (!devices?.length) return
      const devicesMap = new Map(devices.map(device => [device.id, device]))
      const existingDevices = getDevices(state, accountId).filter(ed => !devicesMap.has(ed.id))

      await dispatch.accounts.setDevices({
        devices: [...existingDevices, ...devices],
        accountId,
      })
    },
    async setDevice(
      {
        id,
        accountId,
        device,
        prepend,
        suppressAdd,
      }: { id: string; accountId: string; device?: IDevice; prepend?: boolean; suppressAdd?: boolean },
      state
    ) {
      const previousDevices = getDevices(state, accountId)
      let updated = false
      // Held hidden (read for a network, out of the list as filtered): not counted in the total yet.
      let wasHidden = false

      const devices = previousDevices
        .map(d => {
          if (d.id === id) {
            updated = true
            wasHidden = !!d.hidden
            // Kept hidden as it was, unless it is put at the top of the list as new: shown, as it is counted.
            return device ? { ...device, hidden: prepend ? device.hidden : d.hidden } : null
          }
          return d
        })
        .filter((d): d is IDevice => !!d)

      // Add if new (unless suppressed because it doesn't match the active filter). One put at the top as new — added, or
      // shown from hidden — is counted then, once: a second read of it finds it listed and shown.
      if (!updated && device && !suppressAdd) prepend ? devices.unshift(device) : devices.push(device)
      if (device && !suppressAdd && prepend && (!updated || wasHidden)) dispatch.devices.incrementTotal(accountId)
      await dispatch.accounts.setDevices({ devices, accountId })
    },
    /* 
      Remove all references to a device for cleanup after device is deleted
     */
    async removeDevice(id: string) {
      await dispatch.accounts.removeDevices({ ids: [id] })
    },
    /** Several devices out of every list (but those of the accounts in `keep`): one reducer of the lists as they are
     *  when it runs, so removals side by side never count down from the same total, nor put back each other's. */
    async removeDevices(params: { ids: string[]; keep?: string[]; only?: string[] }) {
      dispatch.devices.withoutDevices(params)
    },
    /** Drop what was read of these accounts — in the store and every cache beside it — and every read of them still
     *  out (accountScope). */
    async forget(accountIds: string[]) {
      const at = requestStarted()
      accountIds.forEach(id => forgottenAt.set(id, at))
      forgetAccounts(accountIds)
      dispatch({ type: FORGET_ACCOUNTS, payload: accountIds })
      // The devices of saved connections went with them (ACCOUNT_STATE): read again, for what is reached now — a
      // connection to a device only these accounts reached is dropped as no list has it.
      void dispatch.connections.fetch()
    },
    /** Take a device out of these accounts' lists alone (a share with them ended). Answers whether another account
     *  here still lists it — its owner's, another it is shared with — so its connections and networks stay. */
    async removeDeviceFrom({ id, accountIds }: { id: string; accountIds: string[] }, state): Promise<boolean> {
      const accounts = getAccountIds(state)
      let kept = false
      for (const accountId in state.devices) {
        const all = state.devices[accountId].all
        if (!accountIds.includes(accountId)) {
          kept ||= accounts.includes(accountId) && all.some(d => d.id === id)
          continue
        }
        const filtered = all.filter(d => d.id !== id)
        if (filtered.length !== all.length) {
          await dispatch.accounts.setDevices({ devices: filtered, accountId })
          if (!all.find(d => d.id === id)?.disabled)
            await dispatch.devices.set({ total: state.devices[accountId].total - 1, accountId })
        }
      }
      return kept
    },
  }),
  reducers: {
    ...forgetsAccounts('accounts'),
    addMembership(state: IAccountsState, member: IMembership) {
      state.membership = [...state.membership.filter(existing => existing.account.id !== member.account.id), member]
      return state
    },
    removeMembership(state: IAccountsState, id: string) {
      state.membership = state.membership.filter(member => member.account.id !== id)
      state.pendingOrganizationClosures = state.pendingOrganizationClosures?.filter(
        closure => closure.organizationId !== id
      )
      return state
    },
    reset(state: IAccountsState) {
      state = { ...accountsState }
      return state
    },
    /** An account let in: counted from the state as it is now, not as an access read began with it. */
    countLetIn(state: IAccountsState) {
      state.letIn = (state.letIn || 0) + 1
      return state
    },
    set(state: IAccountsState, params: Partial<IAccountsState>) {
      Object.keys(params).forEach(key => (state[key] = params[key]))
      return state
    },
  },
})

export function accountFromDevice(state: State, ownerId: string, access: string[]) {
  const userId = state.auth.user?.id || state.user.id
  const orgIds = state.accounts.membership.map(m => m.account.id)
  orgIds.push(userId) // add current user to accounts

  // My device
  if (userId === ownerId) return ownerId
  // Org device
  if (orgIds.includes(ownerId)) return ownerId
  // Shared device
  const sharedId = orgIds.find(a => access.includes(a))
  if (sharedId) return sharedId
  // Default
  return userId
}

export function getAccountIds(state: State) {
  let ids = state.accounts.membership.map(m => m.account.id)
  state.auth.user && ids.unshift(state.auth.user.id)
  return ids
}
