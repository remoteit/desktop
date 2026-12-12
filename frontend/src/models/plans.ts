import { writtenNow } from './itemCache'
import i18n from '../i18n'
import { State } from '../store'
import { Duration } from 'luxon'
import { testData } from '../test/licensing'
import { createModel } from '@rematch/core'
import { AxiosResponse } from 'axios'
import {
  graphQLSubscribe,
  graphQLUnsubscribe,
  graphQLUpdateSubscription,
  graphQLCreditCard,
} from '../services/graphQLMutation'
import {
  selectLicensesWithLimits,
  selectRemoteitLicense,
  selectLimits,
  selectLicenses,
} from '../selectors/organizations'
import { selectActiveAccountId } from '../selectors/accounts'
import { graphQLFetchPlans } from '../services/graphQLRequest'
import { getDevices } from '../selectors/devices'
import { RootModel } from '.'
import cloudSync from '../services/CloudSync'
import { newestReads, readSignedIn } from './accountScope'
import { humanizeDuration as humanize } from '../helpers/dateHelper'

type ILicenseLookup = { productId: string; platform?: number }

// The plans as the newest read of them said, while the person who read them is signed in (accountScope newestReads).
const reads = newestReads(readSignedIn)

export const REMOTEIT_PRODUCT_ID = 'b999e047-5532-11eb-8872-063ce187bcd7'
export const AWS_PRODUCT_ID = '55d9e884-05fd-11eb-bda8-021f403e8c27'
// The ai-agent ADD-ON product (graphql-api docs/AI-AGENT-LICENSE.md): a licence for it is the
// user's entitlement to Remote.It AI, granted per user from Admin → Add-ons.
export const AI_AGENT_PRODUCT_ID = '96aa515b-cf6b-40bf-8d04-7972cbbc7c39'
export const PERSONAL_PLAN_ID = 'e147a026-81d7-11eb-afc8-02f048730623'
export const PROFESSIONAL_PLAN_ID = '6b5e1e70-045d-11ec-8a08-02ea65a4da2d'
export const BUSINESS_PLAN_ID = '85ce6edf-9e70-11ec-b51a-0a63867cb0b9'
export const FLEET_PLAN_ID = 'ce579369-9deb-11ee-9f81-0a5b07a7ad3f'
export const ENTERPRISE_PLAN_ID = 'b44f92a6-a7b9-11eb-b094-02a962787033'
export const RESELLER_PLAN_ID = '4c5ea4d8-d10a-11ee-9f81-0a5b07a7ad3f'

export const LicenseLookup: ILicenseLookup[] = [
  {
    productId: REMOTEIT_PRODUCT_ID,
    platform: undefined,
  },
  {
    productId: AWS_PRODUCT_ID,
    platform: 1185,
  },
]

const defaultLicense = LicenseLookup[0]

export const planDetails = {
  [PERSONAL_PLAN_ID]: {
    description: 'For non-commercial usage only',
    features: [
      '5 Devices',
      '7 days of activity logs',
      'Limited API usage',
      'Web/Desktop/Mobile apps',
      'SSO with Google',
    ],
  },
  [PROFESSIONAL_PLAN_ID]: {
    description: 'Basic commercial use plan',
    note: 'when billed annually',
    features: [
      '3 Devices & 1 user per license',
      'Commercial usage',
      'Organization Management (basic roles)',
      'Basic device tagging',
      'Virtual Networks',
      '30 days of activity logs',
      'Limited API usage',
      'Forum support',
    ],
  },
  [BUSINESS_PLAN_ID]: {
    description: 'Simplifies network management',
    note: 'when billed annually',
    features: [
      '10 Devices & 1 user per license',
      'Organization Management including custom roles',
      'Virtual networks with custom roles, enhanced device tagging',
      'Persistent Public URLs without the splash screen',
      'SSO with SAML or select identity providers',
      'Scripting',
      '1 year of activity logs',
      'Unrestricted API usage',
      'Email support',
    ],
  },
  [FLEET_PLAN_ID]: {
    description: 'Device centric business plan',
    note: 'discounted monthly price',
    features: [
      '100 devices per license',
      '5 user accounts',
      'Add additional devices in 100 device increments',
      'Discounted monthly pricing matches annual pricing',
      'Includes all Business Plan features',
    ],
  },
  [RESELLER_PLAN_ID]: {
    description: 'Authorized Remote.It reseller plan',
    caption: 'Partner pricing',
    note: 'For changes, and support:',
    features: [
      '25 Devices',
      '10 user accounts',
      'Customer account management',
      'Exclusive reseller pricing',
      'Exclusive Reseller support',
    ],
  },
  [ENTERPRISE_PLAN_ID]: {
    description: 'Custom plan for large scale deployment',
    features: [
      'Volume based discounts for users and devices',
      'Statement of Work based projects: development, support, deployment & onboarding',
      'Custom activity log retention',
      'Additional support options: Slack, phone',
      'Provision of customer specific environments: custom portals, dedicated proxy, named device URLs, and more',
      'Fixed permanent named endpoint URLs',
      'Support for embedded devices and custom device packages',
      'Large-scale solutions for unique and custom use-cases',
    ],
  },
}

type IPlans = {
  initialized: boolean
  plans: IPlan[]
  updating?: string
  purchasing?: string
  informed: boolean
  tests: {
    license: boolean
    limit: boolean
    unlicensed: boolean
    licenses: ILicense[]
    limits: ILimit[]
  }
}

const defaultState: IPlans = {
  initialized: false,
  plans: [],
  updating: undefined,
  purchasing: undefined,
  informed: false,
  tests: testData,
}

export default createModel<RootModel>()({
  state: { ...defaultState },
  effects: dispatch => ({
    async restore(_: void) {
      dispatch.plans.set({ purchasing: undefined, updating: undefined })
    },

    async fetch(_: void, state) {
      const current = reads(state.auth.user?.id || '')
      const result = await graphQLFetchPlans()
      if (result === 'ERROR' || !current()) return
      await dispatch.plans.parse(result)
    },

    async parse(gqlResponse: AxiosResponse<any>) {
      const data = gqlResponse.data?.data
      await dispatch.plans.set({
        plans: data.plans,
        updating: undefined,
        initialized: true,
      })
    },

    async subscribe(form: IPurchase) {
      dispatch.plans.set({ purchasing: form.planId })
      const result = await graphQLSubscribe(form)

      if (result === 'ERROR' || !result?.data?.data?.createSubscription) {
        dispatch.ui.set({
          errorMessage: i18n.t('notices:plan.checkoutFailed', {
            defaultValue: 'Checkout failed, please contact support.',
          }),
        })
        dispatch.plans.set({ purchasing: undefined })
        return
      }

      const checkout = result?.data?.data?.createSubscription
      console.log('PURCHASE', checkout)
      if (checkout?.url) window.location.href = checkout.url
      else {
        dispatch.ui.set({
          errorMessage: i18n.t('notices:plan.purchaseError', { defaultValue: 'Error purchasing license' }),
        })
        dispatch.plans.set({ purchasing: undefined })
      }
    },

    async updateSubscription(form: IPurchase) {
      if (!form.priceId) {
        dispatch.ui.set({
          errorMessage: i18n.t('notices:plan.missingPrice', { defaultValue: 'Plan selection missing price' }),
        })
        return
      }
      dispatch.plans.set({ purchasing: form.planId })
      const result = await graphQLUpdateSubscription(form)
      if (result !== 'ERROR') {
        const success = result?.data?.data?.updateSubscription
        if (!success) {
          dispatch.ui.set({
            errorMessage: i18n.t('notices:plan.updateFailed', {
              defaultValue: 'Subscription update failed, please contact support.',
            }),
          })
        }
      }
      // event should come from ws and cause the update, otherwise:
      setTimeout(() => cloudSync.all(), 20 * 1000)
      console.log('UPDATE SUBSCRIPTION', form)
      dispatch.plans.set({ purchasing: undefined })
    },

    async unsubscribe({ planId, licenseId, accountId }: IPurchase & { accountId: string }) {
      dispatch.plans.set({ purchasing: planId })
      const result = await graphQLUnsubscribe(licenseId)
      if (result === 'ERROR' || !result?.data?.data?.cancelSubscription) {
        dispatch.ui.set({
          errorMessage: i18n.t('notices:plan.cancelFailed', {
            defaultValue: 'Subscription cancellation failed, please contact support.',
          }),
        })
        dispatch.plans.set({ purchasing: undefined })
        return
      }
      dispatch.devices.fetchList({ accountId })
      dispatch.plans.set({ purchasing: undefined })
      console.log('UNSUBSCRIBE')
    },

    async updateCreditCard({ last, accountId }: { last?: string; accountId?: string }) {
      dispatch.plans.set({ updating: last || accountId })
      const result = await graphQLCreditCard(accountId)
      if (result !== 'ERROR') {
        const card = result?.data?.data?.updateCreditCard
        console.log('UPDATE CREDIT CARD', card)
        if (card?.url) {
          window.location.href = card.url
          return
        }
      }
      dispatch.plans.set({ updating: undefined })
    },

    async updated(event: { owner?: IUserRef; planName?: string; quantity?: number }, state) {
      const isOwnPlan = event.owner?.id === state.user.id
      const planName = event.planName?.toLowerCase()
      const accountId = selectActiveAccountId(state)
      await cloudSync.call(
        [dispatch.plans.fetch, dispatch.organization.fetch, () => dispatch.devices.fetchList({ accountId })],
        true
      )
      dispatch.plans.set({ purchasing: undefined, updating: undefined })
      dispatch.ui.set({
        successMessage: isOwnPlan
          ? i18n.t('notices:plan.subscriptionUpdatedYours', {
              plan: planName,
              defaultValue: 'Your {{plan}} subscription updated.',
            })
          : i18n.t('notices:plan.subscriptionUpdatedOther', {
              email: event.owner?.email,
              plan: planName,
              defaultValue: "{{email}}'s {{plan}} subscription updated.",
            }),
      })
    },

    async testServiceLicensing(_: void, state) {
      const states: ILicenseTypes[] = [
        'UNKNOWN',
        'EVALUATION',
        'LICENSED',
        'UNLICENSED',
        'NON_COMMERCIAL',
        'EXEMPT',
        'LEGACY',
      ]
      const accountId = selectActiveAccountId(state)
      const devices = getDevices(state, accountId)
      const updated = devices.map((device, index) => ({
        ...device,
        services: device.services.map(service => ({
          ...service,
          license: states[index % 6],
        })),
      }))
      dispatch.devices.write({ accountId, devices: updated, at: writtenNow() })
    },
  }),
  reducers: {
    reset(state: IPlans) {
      state = { ...defaultState }
      return state
    },
    set(state: IPlans, params: Partial<IPlans>) {
      Object.keys(params).forEach(key => (state[key] = params[key]))
      return state
    },
  },
})

export function isPersonal(state: State) {
  const license = selectRemoteitLicense(state)
  return license?.plan.id === PERSONAL_PLAN_ID
}

export function getInformed(state: State) {
  return state.plans.tests.limit ? false : state.plans.informed
}

export function lookupLicenseProductId(instance?: IInstance) {
  let lookup = LicenseLookup.find(l => l.platform === (instance as IDevice)?.targetPlatform)
  if (!lookup) lookup = defaultLicense
  return lookup.productId
}

export function selectFullLicense(state: State, { productId, license }: { productId?: string; license?: ILicense }) {
  license = license || selectLicenses(state).find(l => l.plan.product.id === productId)
  const limits = selectLimits(state)
  const informed = getInformed(state)

  const serviceLimit = limits.find(l => l.name === 'aws-services')
  const evaluationLimit = limits.find(l => l.name === 'aws-evaluation')

  if (!license) return {}
  let noticeType: string = license.subscription?.status || ''
  let warnDate = new Date()
  warnDate.setDate(warnDate.getDate() + 3) // warn 3 days in advance

  if (license.expiration && warnDate > license.expiration && license.plan.name === 'TRIAL')
    noticeType = 'EXPIRATION_WARNING'
  if (serviceLimit?.value !== null && serviceLimit?.actual > serviceLimit?.value) noticeType = 'LIMIT_EXCEEDED'
  if (!license.valid) noticeType = 'EXPIRED'

  return {
    noticeType,
    license,
    informed,
    limits,
    serviceLimit,
    evaluationLimit,
  }
}

export function selectOwnLicenses(state: State) {
  return selectLicensesWithLimits(state, state.auth.user?.id)
}

export function selectLicenseIndicator(state: State) {
  const accountId = selectActiveAccountId(state)
  const informed = getInformed(state)
  if (informed) return 0
  let indicators = 0
  const { licenses } = selectLicensesWithLimits(state, accountId)
  for (var license of licenses) {
    const { noticeType } = selectFullLicense(state, { license })
    if (noticeType && noticeType !== 'ACTIVE') indicators++
  }
  return indicators
}

export function limitDays(value?: string) {
  return value ? Duration.fromISO(value).as('days') : 0
}

export function humanizeDays(value?: string) {
  const milliseconds = limitDays(value) * 8.64e7
  return humanize(milliseconds, { round: true, largest: 1 })
}

export function deviceUserTotal(quantity: number, plan?: IPlan) {
  const defaults = { devices: null, users: null }
  if (!plan) return defaults
  const users = plan.limits?.find(l => l.name === 'org-users')
  const devices = plan.limits?.find(l => l.name === 'iot-devices')
  if (!users || !devices) return defaults
  return { devices: devices.value + quantity * devices.scale, users: users.value + quantity * users.scale }
}
