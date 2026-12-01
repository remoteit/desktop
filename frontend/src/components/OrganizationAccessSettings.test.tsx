import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { api, store } = vi.hoisted(() => ({
  api: {
    readOrganizationAccess: vi.fn(),
    setSignInRule: vi.fn(),
    linkIdentity: vi.fn(),
    setExternalMember: vi.fn(),
    removeExternalMember: vi.fn(),
    linkChild: vi.fn(),
    approveChild: vi.fn(),
    unlinkChild: vi.fn(),
  },
  store: { state: {} as any },
}))
vi.mock('../services/organizationAccess', () => api)
vi.mock('react-redux', () => ({ useSelector: (select: (s: any) => unknown) => select(store.state) }))
vi.mock('../selectors/organizations', () => ({ selectOrganization: (s: any) => s.organization }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, text: string, values?: any) =>
      text.replace(/{{(\w+)}}/g, (_: string, k: string) => values?.[k] ?? ''),
  }),
}))
vi.mock('../store', () => ({}))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./SelectSetting', () => ({
  SelectSetting: ({ value, values, onChange, label }: any) => (
    <select aria-label={label} value={value} onChange={e => onChange(e.target.value)}>
      {values.map((v: any) => (
        <option key={v.key} value={v.key} disabled={v.disabled}>
          {v.name}
        </option>
      ))}
    </select>
  ),
}))

import { OrganizationAccessSettings } from './OrganizationAccessSettings'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const ACCESS = {
  rule: 'NONE',
  acceptedIdentityOrgs: [],
  externalMembers: [],
  children: [],
}

let root: Root
let container: HTMLElement
const render = () => act(async () => root.render(<OrganizationAccessSettings />))
const text = () => container.textContent || ''
const button = (label: string) =>
  [...container.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === label)
const rule = () => container.querySelector<HTMLSelectElement>('select[aria-label="Sign-in rule"]')!

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  Object.values(api).forEach(f => f.mockReset().mockResolvedValue(undefined))
  store.state = {
    organization: { id: 'ACME', verified: true },
    accounts: { membership: [{ account: { id: 'ACME' }, name: 'Acme' }, { account: { id: 'BIG' }, name: 'Big Co' }] },
  }
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('OrganizationAccessSettings', () => {
  it('shows nothing from an API without the rule', async () => {
    await render()
    expect(container.querySelector('[data-organization-access]')).toBeNull()
  })

  it('offers SSO only once the company identity is linked, and links it', async () => {
    api.readOrganizationAccess.mockResolvedValue(ACCESS)
    await render()
    expect(rule().value).toBe('NONE')
    expect(rule().querySelector<HTMLOptionElement>('option[value="SSO"]')!.disabled).toBe(true)
    expect(text()).toContain('Not linked')
    await act(async () => button('Link')!.click())
    expect(api.linkIdentity).toHaveBeenCalledWith('ACME')
    expect(api.readOrganizationAccess).toHaveBeenCalledTimes(2)
  })

  it('sets the rule, and says graphql’s refusal', async () => {
    api.readOrganizationAccess.mockResolvedValue({ ...ACCESS, identityLink: { status: 'active' } })
    api.setSignInRule.mockResolvedValue('Members without a passkey would be locked out')
    await render()
    expect(rule().querySelector<HTMLOptionElement>('option[value="SSO"]')!.disabled).toBe(false)
    await act(async () => {
      rule().value = 'PASSKEY'
      rule().dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(api.setSignInRule).toHaveBeenCalledWith('ACME', 'PASSKEY')
    expect(text()).toContain('Members without a passkey would be locked out')
  })

  it('lists external members, and adds and removes one', async () => {
    api.readOrganizationAccess.mockResolvedValue({
      ...ACCESS,
      externalMembers: [{ email: 'mo@msp.test', level: 'PASSKEY' }],
    })
    await render()
    expect(text()).toContain('mo@msp.test')
    await act(async () => button('Remove')!.click())
    expect(api.removeExternalMember).toHaveBeenCalledWith('ACME', 'mo@msp.test')
    const email = container.querySelector<HTMLInputElement>('[data-external-email]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(email, 'au@audit.test')
      email.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => container.querySelector<HTMLButtonElement>('[data-external-add]')!.click())
    expect(api.setExternalMember).toHaveBeenCalledWith('ACME', 'au@audit.test', 'PASSKEY', undefined)
  })

  it('a parent approves a child that asks, and unlinks one', async () => {
    api.readOrganizationAccess.mockResolvedValue({
      ...ACCESS,
      children: [
        { id: 'KID', name: 'Acme Kids', status: 'pending' },
        { id: 'LAB', name: 'Acme Labs' },
      ],
    })
    await render()
    expect(text()).toContain('Asks to use this organization’s sign-in')
    await act(async () => button('Approve')!.click())
    expect(api.approveChild).toHaveBeenCalledWith('ACME', 'KID')
    await act(async () => button('Unlink')!.click())
    expect(api.unlinkChild).toHaveBeenCalledWith('ACME', 'LAB')
  })

  it('a child says its parent, and the wait for approval', async () => {
    api.readOrganizationAccess.mockResolvedValue({ ...ACCESS, parent: { id: 'BIG', name: 'Big Co', status: 'pending' } })
    await render()
    expect(text()).toContain('Uses Big Co’s sign-in')
    expect(text()).toContain('Waiting for Big Co’s admin to approve')
    await act(async () => button('Unlink')!.click())
    expect(api.unlinkChild).toHaveBeenCalledWith('ACME', 'ACME')
  })
})
