import axios, { AxiosResponse } from 'axios'
import { createModel } from '@rematch/core'
import { API_URL, DEVELOPER_KEY, LANGUAGES } from '../constants'
import {
  graphQLNotificationSettings,
  graphQLSetAttributes,
  graphQLLeaveReseller,
  graphQLUpdateAccount,
} from '../services/graphQLMutation'
import { graphQLUser } from '../services/graphQLRequest'
import { RootModel } from '.'
import i18n, { LanguageMode } from '../i18n'
import { apiAuthorized } from '../services/remoteit'
import { store } from '../store'
import { inOrder } from '../helpers/inOrder'
import { latestWins } from '../helpers/latestWins'
import { getTimeZone } from '../helpers/dateHelper'
import { oidcIsSupportTab } from '../services/oidc'

type IUserState = {
  id: string
  email: string
  created: Date | null
  notificationSettings: INotificationSetting
  reseller: IResellerRef | null
  language: string
  timezone: string | null
  attributes: ILookup<any>
  admin: boolean
}

const settingsWrites = inOrder(() => store.getState().auth.user?.id)
const settingsTicket = latestWins()
const timezoneTicket = latestWins()
// user.fetch runs on every cloud sync, so a fill that fails must not retry on each one
const timezoneFilled = new Set<string>()
// A fetch that overlapped a write read the value it replaces: keep the written one
const trackedWrites = () => {
  let saving = 0
  let saved = 0
  return {
    run: <T>(write: () => Promise<T>) => {
      saving++
      return settingsWrites(write).finally(() => {
        saving--
        saved++
      })
    },
    mark: () => saved,
    overlapped: (mark: number) => saving > 0 || mark !== saved,
  }
}
const timezoneWrites = trackedWrites()
const attributeWrites = trackedWrites()
let attributeWritePending: { attributes: ILookup<any>; write: Promise<unknown> } | undefined

const defaultState: IUserState = {
  id: '',
  email: '',
  created: new Date(0),
  notificationSettings: {},
  reseller: null,
  language: 'en',
  timezone: null,
  attributes: {},
  admin: false,
}

export default createModel<RootModel>()({
  state: { ...defaultState },
  effects: dispatch => ({
    async fetch(_: void, state) {
      const account = state.auth.user?.id
      if (!account) return
      const timezoneMark = timezoneWrites.mark()
      const attributesMark = attributeWrites.mark()
      const result = await graphQLUser(account)
      if (result === 'ERROR') return
      const data = await dispatch.user.parse(result)
      if (data) {
        const overlapped = timezoneWrites.overlapped(timezoneMark)
        const attributesOverlapped = attributeWrites.overlapped(attributesMark)
        const current = store.getState().user
        dispatch.user.set({
          ...data,
          ...(overlapped ? { timezone: current.timezone } : {}),
          ...(attributesOverlapped ? { attributes: current.attributes } : {}),
        })
        if (!attributesOverlapped) {
          // The account is the source of truth for the app-language override, so it
          // wins across devices. Absent override (null/undefined) means follow the OS.
          dispatch.ui.setLanguage((data.attributes?.language ?? 'system') as LanguageMode)
          dispatch.ui.syncGuides(data.attributes?.guides)
        }
        // A support tab runs on the operator's device, whose zone is not the account owner's.
        if (!overlapped && !data.timezone && !oidcIsSupportTab() && !timezoneFilled.has(account)) {
          timezoneFilled.add(account)
          dispatch.user.set({ timezone: getTimeZone() })
          timezoneWrites.run(() => graphQLUpdateAccount(getTimeZone(), true)).catch(() => {})
        }
      }
    },
    async setTimezone(timezone: string) {
      const isLatest = timezoneTicket.take()
      dispatch.user.set({ timezone })
      const result = await timezoneWrites.run(() => graphQLUpdateAccount(timezone))
      if (result === 'ERROR')
        await settingsWrites(async () => {
          if (isLatest()) await dispatch.user.fetch()
        })
    },
    async parse(result: AxiosResponse<any>) {
      const data = result.data?.data?.login?.account
      console.log('USER DATA', data)
      // No account in the payload (a failed or foreign-stage query) is NOT a user: writing
      // `{created: Invalid Date}` into state persisted as `created: null` (redux-persist
      // serialises an invalid date to null), and every later boot crashed on it before the
      // next login could overwrite it. Return nothing, so nothing is set.
      if (!data) return undefined
      const created = data.created ? new Date(data.created) : undefined
      return {
        ...data,
        // Only a VALID date replaces the one in state; an absent or unparseable value leaves
        // it alone (the default is the epoch, which every reader already treats as "unknown").
        ...(created && !isNaN(created.getTime()) ? { created } : {}),
        attributes: data.attributes?.$remoteit,
      }
    },
    async leaveReseller() {
      const result = await graphQLLeaveReseller()
      if (result === 'ERROR') {
        dispatch.ui.set({
          errorMessage: i18n.t('notices:user.leaveResellerError', { defaultValue: 'Failed to leave reseller' }),
        })
        return
      }
      await dispatch.user.fetch()
      await dispatch.organization.fetch()
    },
    async setAttribute(attribute: ILookup<any>, state) {
      dispatch.user.set({ attributes: { ...state.user.attributes, ...attribute } })
      // The API keeps every key it is not sent, so only changes go: resending this device's whole copy
      // put its stale values over newer ones saved from another device.
      if (attributeWritePending) {
        Object.assign(attributeWritePending.attributes, attribute)
        return attributeWritePending.write
      }
      const attributes = { ...attribute }
      const write = attributeWrites.run(() => {
        attributeWritePending = undefined
        return graphQLSetAttributes(attributes)
      })
      const pending = (attributeWritePending = { attributes, write })
      await write.finally(() => {
        if (attributeWritePending === pending) attributeWritePending = undefined
      })
    },
    // Persists the app-language override to the account (cloud) and applies it now.
    // 'system' clears the override so the app follows the OS language everywhere.
    async setAppLanguage(language: string) {
      dispatch.user.setAttribute({ language: language === 'system' ? null : language })
      dispatch.ui.setLanguage(language as LanguageMode)
    },
    async updateNotificationSettings(metadata: INotificationSetting) {
      const isLatest = settingsTicket.take()
      // Stored before the request: a second switch flipped while it is in flight builds on this one, not the stale store
      dispatch.user.set({ notificationSettings: metadata })
      const result = await settingsWrites(() => graphQLNotificationSettings(metadata))
      // Only the newest write refetches: a later one resends this snapshot's switches, and a refetch ahead of it
      // would overwrite its optimistic state with nothing to restore it
      if (result === 'ERROR')
        settingsWrites(async () => {
          if (isLatest()) await dispatch.user.fetch()
        }).catch(error => console.warn('USER REFETCH FAILED', error))
    },
    async changeLanguage(language: string) {
      const url = `${API_URL}/user/language/`
      await apiAuthorized('POST', url, auth =>
        axios.post(
          url,
          { language },
          { headers: { 'Content-Type': 'application/json', developerKey: DEVELOPER_KEY, ...auth } }
        )
      )
      dispatch.ui.set({
        successMessage: i18n.t('notices:user.languageChanged', {
          language: LANGUAGES[language],
          defaultValue: 'Language changed to {{language}}',
        }),
      })
      dispatch.user.set({ language })
    },
  }),
  reducers: {
    reset(state: IUserState) {
      state = { ...defaultState }
      return state
    },
    set(state: IUserState, params: Partial<IUserState>) {
      Object.keys(params).forEach(key => (state[key] = params[key]))
      return state
    },
  },
})
