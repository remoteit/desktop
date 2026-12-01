import axios from 'axios'
import { createModel } from '@rematch/core'
import { ZENDESK_URL } from '../constants'
import { RootModel } from '.'
import { apiError } from '../helpers/apiHelper'
import { fullVersion } from '../helpers/versionHelper'
import browser from '../services/browser'
import i18n from '../i18n'

type FeedbackParams = { [key: string]: any }

export type IFeedbackState = {
  subject: string
  body: string
  data: string
  snackbar?: string
}

const defaultState: IFeedbackState = {
  subject: '',
  body: '',
  data: '',
  snackbar: undefined,
}

export default createModel<RootModel>()({
  state: { ...defaultState },
  effects: dispatch => ({
    async sendFeedback(_: void, state) {
      const { subject, body, data, snackbar } = state.feedback
      const { user } = state.auth
      try {
        const env = await dispatch.backend.environment()
        let finalBody = body
        if (data) finalBody += '\n\n-- data\n\n' + JSON.stringify(data, null, 4)
        finalBody += '\n\n--\n\n' + fullVersion(browser)
        finalBody += '\n\n' + env + '\n\n' + navigator.userAgent
        if (finalBody.trim().length === 0) return
        await createZendeskTicket({
          subject,
          body: finalBody,
          name: user?.email,
          email: user?.email,
        })
        dispatch.ui.set({ successMessage: snackbar || 'Thank you. Your message was sent!' })
        dispatch.feedback.reset()
      } catch (error) {
        dispatch.ui.set({
          errorMessage: i18n.t('notices:feedback.sendError', {
            defaultValue: 'Sending message encountered an error. Please try again.',
          }),
        })
        await apiError(error)
      }
    },
  }),
  reducers: {
    reset(state: IFeedbackState) {
      state = { ...defaultState }
      return state
    },
    set(state: IFeedbackState, params: FeedbackParams) {
      Object.keys(params).forEach(key => (state[key] = params[key]))
      return state
    },
  },
})

async function createZendeskTicket(params: FeedbackParams) {
  const result = await axios.post(
    `${ZENDESK_URL}requests.json`,
    {
      request: {
        subject: params.subject,
        comment: {
          body: params.body,
        },
        requester: {
          name: params.name,
          email: params.email,
        },
        custom_fields: [{ version: fullVersion(browser) }],
      },
    },
    {
      headers: {
        'Content-Type': 'application/json',
      },
    }
  )
  console.log('FEEDBACK RESULT', result)
}
