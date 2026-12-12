import structuredClone from '@ungap/structured-clone'
import i18n from '../i18n'
import { createModel } from '@rematch/core'
import { AxiosResponse } from 'axios'
import { eachSelectedDevice } from '../helpers/selectedHelper'
import { selectPermissions } from '../selectors/organizations'
import { selectTags } from '../selectors/tags'
import {
  graphQLSetTag,
  graphQLAddDeviceTag,
  graphQLAddNetworkTag,
  graphQLRemoveDeviceTag,
  graphQLRemoveNetworkTag,
  graphQLDeleteTag,
  graphQLRenameTag,
  graphQLMergeTag,
} from '../services/graphQLMutation'
import { graphQLBasicRequest } from '../services/graphQL'
import { State } from '../store'
import { findTagIndex, tagsInclude } from '../helpers/utilHelper'
import { getNextLabel } from './labels'
import { RootModel } from '.'
import { accountReached, forgetsAccounts, newestReads } from './accountScope'

type ITagState = {
  all: { [accountId: string]: ITag[] }
  adding?: boolean
  creating?: boolean
  removing?: boolean
  deleting?: string
  updating?: string
}

const defaultState: ITagState = {
  all: {},
}

// Each account's tags as the newest read of them said (accountScope newestReads).
const reads = newestReads()

export default createModel<RootModel>()({
  state: { ...defaultState },
  effects: dispatch => ({
    async fetch(accountId: string) {
      const current = reads(accountId)
      const result = await graphQLBasicRequest(
        ` query Tags($account: String) {
            login {
              account(id: $account) {
                tags {
                  name
                  color
                  created
                }
              }
            }
          }`,
        {
          account: accountId,
        }
      )
      if (result === 'ERROR' || !current()) return
      const tags = await dispatch.tags.parse(result)
      // Asked again where it is written: read again, or forgotten, while it was parsed.
      if (tags && current()) dispatch.tags.setTags({ tags, accountId })
    },

    async fetchIfEmpty(accountId: string, state) {
      if (!state.tags.all[accountId]) dispatch.tags.fetch(accountId)
    },

    async parse(result: AxiosResponse<any>) {
      const all = result.data?.data?.login?.account?.tags
      if (!all) return
      const parsed: ITag[] = all.map(t => ({
        name: t.name,
        color: t.color,
        created: new Date(t.created),
      }))
      return parsed
    },

    async addDevice({ tag, device, accountId }: { tag: ITag; device: IDevice; accountId: string }) {
      if (!device) return
      const copy = structuredClone(device)
      copy.tags.push(tag)
      dispatch.accounts.setDevice({ id: copy.id, device: copy, accountId: device.accountId })
      const result = await graphQLAddDeviceTag(copy.id, tag.name, accountId)
      if (result === 'ERROR' || !result?.data?.data?.addTag) {
        dispatch.accounts.setDevice({ id: device.id, device, accountId: device.accountId })
      }
    },

    async addNetwork({ tag, network }: { tag: ITag; network: INetwork }) {
      if (!network) return
      const copy = structuredClone(network)
      copy.tags.push(tag)
      dispatch.networks.setNetwork(copy)
      const result = await graphQLAddNetworkTag(copy.id, tag.name)
      if (result === 'ERROR' || !result?.data?.data?.addNetworkTag) {
        dispatch.networks.setNetwork(network)
      }
    },

    async addSelected(
      { tag, selected, accountId }: { tag: ITag; selected: IDevice['id'][]; accountId: string },
      state
    ) {
      dispatch.tags.set({ adding: true })
      let add: IDevice['id'][] = []
      eachSelectedDevice(state, accountId, selected, device => {
        const index = findTagIndex(device.tags, tag.name)
        if (index === -1) {
          device.tags.push(tag)
          add.push(device.id)
          dispatch.accounts.setDevice({ id: device.id, device, accountId })
        }
      })
      const result = await graphQLAddDeviceTag(add, tag.name, accountId)
      if (result !== 'ERROR')
        dispatch.ui.set({
          successMessage: i18n.t('notices:tag.added', {
            tag: tag.name,
            count: add.length,
            defaultValue_one: '{{tag}} added to {{count}} device.',
            defaultValue_other: '{{tag}} added to {{count}} devices.',
          }),
        })
      dispatch.tags.set({ adding: false })
    },

    async removeDevice({ tag, device, accountId }: { tag: ITag; device: IDevice; accountId: string }) {
      const copy: IDevice = removeTag(device, tag)
      dispatch.accounts.setDevice({ id: copy.id, device: copy, accountId: device.accountId })
      const result = await graphQLRemoveDeviceTag(device.id, tag.name, accountId)
      if (result === 'ERROR' || !result?.data?.data?.removeTag) {
        dispatch.accounts.setDevice({ id: device.id, device, accountId: device.accountId })
      }
    },

    async removeNetwork({ tag, network }: { tag: ITag; network: INetwork }) {
      const copy = removeTag(network, tag)
      dispatch.networks.setNetwork(copy)
      const result = await graphQLRemoveNetworkTag(copy.id, tag.name)
      if (result === 'ERROR' || !result?.data?.data?.removeNetworkTag) {
        dispatch.networks.setNetwork(network)
      }
    },

    async removeSelected(
      { tag, selected, accountId }: { tag: ITag; selected: IDevice['id'][]; accountId: string },
      state
    ) {
      let count = 0
      dispatch.tags.set({ removing: true })
      eachSelectedDevice(state, accountId, selected, device => {
        const index = findTagIndex(device.tags, tag.name)
        if (index !== -1) {
          count++
          device.tags.splice(index, 1)
          dispatch.accounts.setDevice({ id: device.id, device, accountId })
        }
      })
      const result = await graphQLRemoveDeviceTag(selected, tag.name, accountId)
      if (result !== 'ERROR')
        dispatch.ui.set({
          successMessage: `${tag.name} removed from ${count} device${count > 1 ? 's' : ''}.`,
        })
      dispatch.tags.set({ removing: false })
    },

    // Each change is made to the account's tags as they are when its answer comes (the reducers below), never to a
    // copy read before it: tags read meanwhile stay.
    async create({ tag, accountId }: { tag: ITag; accountId: string }, state) {
      dispatch.tags.set({ creating: true })
      tag.color = tag.color || getNextLabel(state)
      const result = await graphQLSetTag({ name: tag.name, color: tag.color }, accountId)
      if (result !== 'ERROR') dispatch.tags.putTag({ tag, accountId })
      dispatch.tags.set({ creating: false })
    },

    async update({ tag, accountId }: { tag: ITag; accountId: string }) {
      dispatch.tags.set({ updating: tag.name })
      const result = await graphQLSetTag({ name: tag.name, color: tag.color }, accountId)
      if (result === 'ERROR') {
        dispatch.tags.set({ updating: undefined })
        return
      }
      dispatch.tags.putTag({ tag, accountId })
      dispatch.tags.set({ updating: undefined })
      dispatch.devices.fetchList({ accountId })
    },

    async rename({ tag, name, accountId }: { tag: ITag; name: string; accountId: string }, state) {
      dispatch.tags.set({ updating: tag.name })
      const found = findTagIndex(selectTags(state, accountId), name)
      if (found >= 0 && tag.name.toLowerCase() !== name.toLowerCase()) {
        // merge
        const result = await graphQLMergeTag(tag.name, name, accountId)
        if (result === 'ERROR') {
          dispatch.tags.set({ updating: undefined })
          return
        }
        dispatch.tags.dropTag({ name: tag.name, accountId })
        dispatch.ui.set({
          noticeMessage: i18n.t('notices:tag.merged', {
            name,
            defaultValue: 'Tag merged into existing tag ‘{{name}}.’',
          }),
        })
      } else {
        // rename
        const result = await graphQLRenameTag(tag.name, name, accountId)
        if (result === 'ERROR' || !result?.data?.data?.renameTag) {
          dispatch.ui.set({
            errorMessage: i18n.t('notices:tag.renameError', {
              name,
              defaultValue: 'Your tag ({{name}}) could not be renamed.',
            }),
          })
          dispatch.tags.set({ updating: undefined })
          return
        }
        dispatch.tags.renameTag({ from: tag.name, to: name, accountId })
      }
      dispatch.tags.set({ updating: undefined })
      dispatch.devices.fetchList({ accountId })
    },

    async delete({ tag, accountId }: { tag: ITag; accountId: string }) {
      dispatch.tags.set({ deleting: tag.name })
      const result = await graphQLDeleteTag(tag.name, accountId)
      if (result === 'ERROR') {
        dispatch.tags.set({ deleting: undefined })
        return
      }
      dispatch.tags.dropTag({ name: tag.name, accountId })
      dispatch.tags.set({ deleting: undefined })
      dispatch.devices.fetchList({ accountId })
    },

    // An account's tags: to that account, while it is reached (accountScope).
    async setTags({ tags, accountId }: { tags: ITag[]; accountId: string }, state) {
      if (!accountReached(state, accountId)) return
      tags = tags.sort((a, b) => (b.created?.getTime() || 0) - (a.created?.getTime() || 0))
      dispatch.tags.putAccount({ accountId, tags })
    },
  }),
  reducers: {
    ...forgetsAccounts('tags'),
    putAccount(state: ITagState, { accountId, tags }: { accountId: string; tags: ITag[] }) {
      state.all = { ...state.all, [accountId]: tags }
      return state
    },
    // These change only an account's tags already read: they never make a list.
    putTag(state: ITagState, { accountId, tag }: { accountId: string; tag: ITag }) {
      const tags = state.all[accountId]
      if (!tags) return state
      const index = findTagIndex(tags, tag.name)
      state.all = {
        ...state.all,
        [accountId]: index >= 0 ? tags.map((t, i) => (i === index ? tag : t)) : [...tags, tag],
      }
      return state
    },
    renameTag(state: ITagState, { accountId, from, to }: { accountId: string; from: string; to: string }) {
      const tags = state.all[accountId]
      if (!tags) return state
      state.all = { ...state.all, [accountId]: tags.map(t => (tagsInclude([t], from) ? { ...t, name: to } : t)) }
      return state
    },
    dropTag(state: ITagState, { accountId, name }: { accountId: string; name: string }) {
      const tags = state.all[accountId]
      if (!tags) return state
      state.all = { ...state.all, [accountId]: tags.filter(t => !tagsInclude([t], name)) }
      return state
    },
    reset(state: ITagState) {
      state = { ...defaultState }
      return state
    },
    set(state: ITagState, params: Partial<ITagState>) {
      Object.keys(params).forEach(key => (state[key] = params[key]))
      return state
    },
  },
})

function removeTag<T extends IInstance>(original: T, tag: ITag): T {
  const copy = structuredClone(original)
  copy.tags = copy.tags.filter(t => !tagsInclude([t], tag.name))
  return copy
}

export function canEditTags(state: State, accountId?: string) {
  const permissions = selectPermissions(state, accountId)
  return !!permissions.includes('ADMIN')
}
