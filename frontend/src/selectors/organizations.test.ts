import { describe, it, expect, vi } from 'vitest'

vi.mock('../models/backend', () => ({ NOTICE_VERSION_ID: 'notice' }))
vi.mock('../services/browser', () => ({ default: {}, getLocalStorage: vi.fn() }))
vi.mock('../models/plans', () => ({ REMOTEIT_PRODUCT_ID: 'remoteit' }))
vi.mock('../models/organization', () => ({ defaultState: { id: '', name: '' } }))

import { selectOrganizationOptions, selectUserLimitsLookup, selectChatLicensed } from './organizations'

const member = (id: string, name: string) => ({ account: { id, email: `${id}@example.com` }, name, roleName: 'Member' })

describe('selectOrganizationOptions', () => {
  it('names and sorts every membership, and disables orgs whose details have not loaded', () => {
    const state: any = {
      accounts: { membership: [member('org-h', 'Cat Demo'), member('org-g', 'Beta')] },
      organization: { accounts: { 'org-g': { id: 'org-g', name: 'Beta' } } },
    }

    expect(selectOrganizationOptions(state).map(o => [o.name, o.disabled])).toEqual([
      ['Beta', false],
      ['Cat Demo', true],
    ])
  })
})

describe('selectUserLimitsLookup', () => {
  const state = (limitsOverride = {}): any => ({
    auth: { user: { id: 'me' } },
    user: { id: 'me', email: 'me@example.com' },
    accounts: { activeId: 'org', membership: [member('org', 'Acme')] },
    organization: {
      accounts: {
        me: { id: 'me', limits: [{ name: 'ai-agent', value: true }] },
        org: { id: 'org', limits: [{ name: 'tagging', value: true }] },
      },
    },
    ui: { limitsOverride },
  })

  it("reads the signed-in user's own limits while an organization is active", () => {
    expect(selectUserLimitsLookup(state())).toEqual({ 'ai-agent': true })
  })

  it("applies the user's Test page overrides while an organization is active", () => {
    expect(selectUserLimitsLookup(state({ 'ai-agent': false }))['ai-agent']).toBe(false)
  })

  it("has no limits without a signed-in user, rather than the active account's", () => {
    expect(selectUserLimitsLookup({ ...state(), auth: {} })).toEqual({})
  })
})

describe('selectChatLicensed', () => {
  const agent = [{ name: 'ai-agent', value: true }]
  const none = [{ name: 'tagging', value: true }]
  const state = ({ own = none, org = none, activeId = 'org', limitsOverride = {} } = {}): any => ({
    auth: { user: { id: 'me' } },
    user: { id: 'me', email: 'me@example.com' },
    accounts: { activeId, membership: [member('org', 'Acme')] },
    organization: {
      accounts: {
        me: { id: 'me', limits: own },
        org: { id: 'org', limits: org },
        other: { id: 'other', limits: agent },
      },
    },
    ui: { limitsOverride },
  })

  it('a licensed user in an unlicensed organization has it', () => {
    expect(selectChatLicensed(state({ own: agent }))).toBe(true)
  })

  it("an unlicensed user in a licensed organization has it — the organization's plan covers its members", () => {
    expect(selectChatLicensed(state({ org: agent }))).toBe(true)
  })

  it("with no organization active, only the user's own counts", () => {
    expect(selectChatLicensed(state({ own: agent, activeId: '' }))).toBe(true)
    expect(selectChatLicensed(state({ org: agent, activeId: '' }))).toBe(false)
    expect(selectChatLicensed(state({ org: agent, activeId: 'me' }))).toBe(false)
  })

  it('an active account the user is not a member of grants nothing — the agent would not count it', () => {
    expect(selectChatLicensed(state({ activeId: 'other' }))).toBe(false)
  })

  it("a Test page override switches off the user's own grant, never the organization's", () => {
    expect(selectChatLicensed(state({ own: agent, limitsOverride: { 'ai-agent': false } }))).toBe(false)
    expect(selectChatLicensed(state({ own: agent, org: agent, limitsOverride: { 'ai-agent': false } }))).toBe(true)
  })

  it('has nothing without a signed-in user', () => {
    expect(selectChatLicensed({ ...state({ own: agent, org: agent }), auth: {} })).toBe(false)
  })
})
