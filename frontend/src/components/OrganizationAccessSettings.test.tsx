import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { api, store, needs } = vi.hoisted(() => ({
  needs: { continueUpgrade: vi.fn(), stopWatchingUpgrade: vi.fn() },
  api: {
    readOrganizationAccess: vi.fn(),
    setSignInRule: vi.fn(),
    linkIdentity: vi.fn(),
    setExternalMember: vi.fn(),
    removeExternalMember: vi.fn(),
    linkChild: vi.fn(),
    unlinkChild: vi.fn(),
  },
  store: { state: {} as any },
}))
vi.mock('../services/organizationAccess', () => api)
vi.mock('../services/accessNeeds', () => needs)
vi.mock('./AccessUpgradeDialog', () => ({ AccessLockLabel: ({ code }: any) => code }))
vi.mock('react-redux', () => ({ useSelector: (select: (s: any) => unknown) => select(store.state) }))
vi.mock('../selectors/organizations', () => ({ selectOrganization: (s: any) => s.organization }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, a: any, b?: any) => {
      const values = typeof a === 'string' ? b : a
      const text: string = typeof a === 'string' ? a : a.defaultValue
      return text.replace(/{{(\w+)}}/g, (_: string, k: string) => values?.[k] ?? '')
    },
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
  api.setSignInRule.mockResolvedValue({ set: true })
  needs.continueUpgrade.mockReset().mockResolvedValue(true)
  needs.stopWatchingUpgrade.mockReset()
  store.state = {
    organization: { id: 'ACME', name: 'Acme', verified: true },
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

  it('a link the sign-in service refuses says why, in its words; an ended link can be made again', async () => {
    api.readOrganizationAccess.mockResolvedValue({ ...ACCESS, identityLink: { status: 'ended' } })
    api.linkIdentity.mockResolvedValueOnce(
      'Not an organization admin: only an admin of Acme Corp links it: ask an admin of Acme Corp to link it, or to make you an admin'
    )
    await render()
    expect(text()).not.toContain('Waiting for')
    await act(async () => button('Link')!.click())
    expect(api.linkIdentity).toHaveBeenCalledWith('ACME')
    expect(text()).toContain('ask an admin of Acme Corp to link it, or to make you an admin')
  })

  const choose = (value: string) =>
    act(async () => {
      rule().value = value
      rule().dispatchEvent(new Event('change', { bubbles: true }))
    })
  const page = () => document.body.textContent || ''
  const inDialog = (selector: string) => document.body.querySelector<HTMLButtonElement>(selector)

  it('sets the rule, and says graphql’s refusal', async () => {
    api.readOrganizationAccess.mockResolvedValue({ ...ACCESS, identityLink: { status: 'active' } })
    api.setSignInRule.mockResolvedValue({ refused: 'Members without a passkey would be locked out' })
    await render()
    expect(rule().querySelector<HTMLOptionElement>('option[value="SSO"]')!.disabled).toBe(false)
    await choose('PASSKEY')
    expect(api.setSignInRule).toHaveBeenCalledWith('ACME', 'PASSKEY', false)
    expect(text()).toContain('Members without a passkey would be locked out')
  })

  it('only the setter could meet it: says so, and sets it once they confirm', async () => {
    api.readOrganizationAccess.mockResolvedValue(ACCESS)
    api.setSignInRule.mockResolvedValueOnce({ onlySetter: true })
    await render()
    await choose('MFA')
    expect(page()).toContain('No other owner or admin of Acme could meet this sign-in rule yet')
    expect(page()).toContain('may be locked out until they can')
    await act(async () => inDialog('[data-only-setter-confirm]')!.click())
    expect(api.setSignInRule).toHaveBeenLastCalledWith('ACME', 'MFA', true)
    expect(inDialog('[data-only-setter]')).toBeNull()
    expect(api.readOrganizationAccess).toHaveBeenCalledTimes(3)
  })

  it('only the setter could meet it, and they cancel: nothing is set', async () => {
    api.readOrganizationAccess.mockResolvedValue(ACCESS)
    api.setSignInRule.mockResolvedValueOnce({ onlySetter: true })
    await render()
    await choose('PASSKEY')
    const cancel = [...document.body.querySelectorAll<HTMLButtonElement>('[data-only-setter] button')].find(
      b => b.textContent === 'Cancel'
    )!
    await act(async () => cancel.click())
    expect(inDialog('[data-only-setter]')).toBeNull()
    expect(api.setSignInRule).toHaveBeenCalledTimes(1)
  })

  it('a rule this sign-in does not meet: the upgrade opened, and the rule set again once it is done', async () => {
    const need = { code: 'STEP_UP_REQUIRED', accountId: 'ACME', need: 'acr:mfa', url: 'https://login.test/upgrade?sid=S' }
    api.readOrganizationAccess.mockResolvedValue(ACCESS)
    api.setSignInRule.mockResolvedValueOnce({ need })
    await render()
    await choose('MFA')
    expect(inDialog('[data-rule-upgrade="STEP_UP_REQUIRED"]')).not.toBeNull()
    expect(page()).toContain('Your own sign-in must meet this rule too')
    // The person comes back still short of it: still asked, still looked for.
    let done: () => Promise<boolean> = async () => false
    needs.continueUpgrade.mockImplementation(async (_need: unknown, check: () => Promise<boolean>) => {
      done = check
      return true
    })
    await act(async () => inDialog('[data-rule-upgrade-continue]')!.click())
    expect(needs.continueUpgrade).toHaveBeenCalledWith(need, expect.any(Function))
    api.setSignInRule.mockResolvedValueOnce({ need })
    await act(async () => expect(await done()).toBe(false))
    expect(inDialog('[data-rule-upgrade]')).not.toBeNull()
    // Upgraded, and now only they could meet it: the upgrade is over, and they are asked that.
    api.setSignInRule.mockResolvedValueOnce({ onlySetter: true })
    await act(async () => expect(await done()).toBe(true))
    expect(api.setSignInRule).toHaveBeenLastCalledWith('ACME', 'MFA', false)
    expect(inDialog('[data-rule-upgrade]')).toBeNull()
    expect(inDialog('[data-only-setter]')).not.toBeNull()
  })

  it('an SSO need says the organization’s SSO; one that cannot open says so; Cancel stops looking', async () => {
    const need = { code: 'SSO_REQUIRED', accountId: 'ACME', need: 'sso:org_1', url: 'https://login.test/upgrade?sid=S' }
    api.readOrganizationAccess.mockResolvedValue({ ...ACCESS, identityLink: { status: 'active' } })
    api.setSignInRule.mockResolvedValueOnce({ need })
    await render()
    await choose('SSO')
    expect(page()).toContain('Continue opens Acme’s SSO')
    needs.continueUpgrade.mockResolvedValue(false)
    await act(async () => inDialog('[data-rule-upgrade-continue]')!.click())
    expect(page()).toContain('Could not open the sign-in')
    const cancel = [...document.body.querySelectorAll<HTMLButtonElement>('[data-rule-upgrade] button')].find(
      b => b.textContent === 'Cancel'
    )!
    await act(async () => cancel.click())
    expect(needs.stopWatchingUpgrade).toHaveBeenCalled()
    expect(inDialog('[data-rule-upgrade]')).toBeNull()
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

  it('a parent lists its children and unlinks one; there is nothing to approve', async () => {
    api.readOrganizationAccess.mockResolvedValue({
      ...ACCESS,
      children: [
        { id: 'KID', name: 'Acme Kids' },
        { id: 'LAB', name: 'Acme Labs' },
      ],
    })
    await render()
    expect(text()).toContain('Uses this organization’s sign-in')
    expect(button('Approve')).toBeUndefined()
    expect(text()).not.toContain('Asks to use')
    const unlinks = [...container.querySelectorAll<HTMLButtonElement>('button')].filter(b => b.textContent === 'Unlink')
    expect(unlinks).toHaveLength(2)
    await act(async () => unlinks[1].click())
    expect(api.unlinkChild).toHaveBeenCalledWith('ACME', 'LAB')
  })

  it('a child says its parent, linked — never waiting — and unlinks', async () => {
    api.readOrganizationAccess.mockResolvedValue({ ...ACCESS, parent: { id: 'BIG', name: 'Big Co' } })
    await render()
    expect(text()).toContain('Uses Big Co’s sign-in')
    expect(text()).toContain('its minimum rule applies')
    expect(text()).not.toContain('Waiting for')
    await act(async () => button('Unlink')!.click())
    expect(api.unlinkChild).toHaveBeenCalledWith('ACME', 'ACME')
  })

  const openParents = async () => {
    await act(async () =>
      container
        .querySelector('[data-link-parent]')!
        .parentElement!.querySelector('[role="combobox"]')!
        .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    )
    return [...document.querySelectorAll<HTMLElement>('[role="option"]')]
  }
  const linkButton = () => container.querySelector<HTMLButtonElement>('[data-link-parent]')!

  it('links to another organization, says a link needs an admin of both, and shows graphql\'s refusal', async () => {
    api.readOrganizationAccess.mockResolvedValue(ACCESS)
    api.linkChild.mockResolvedValueOnce(
      'Not an organization admin: You need to be an admin of both organizations to link them.'
    )
    // A plain member of Big Co is still offered it: graphql, not the picker, says who administers both.
    store.state.accounts.membership = [
      { account: { id: 'ACME' }, name: 'Acme', roleId: 'OWNER' },
      { account: { id: 'BIG' }, name: 'Big Co', roleId: 'MEMBER' },
    ]
    await render()
    expect(text()).toContain('Only an admin of both organizations can link them.')
    expect(linkButton().disabled).toBe(true)
    const options = await openParents()
    expect(options.map(o => o.textContent)).toEqual(['Big Co'])
    await act(async () => options[0].click())
    await act(async () => linkButton().click())
    expect(api.linkChild).toHaveBeenCalledWith('ACME', 'BIG')
    expect(text()).toContain('You need to be an admin of both organizations to link them.')
  })

  it('a choice that drops out of the list is cleared, and does not come back unasked', async () => {
    api.readOrganizationAccess.mockResolvedValue(ACCESS)
    store.state.accounts.membership = [
      { account: { id: 'ACME' }, name: 'Acme' },
      { account: { id: 'BIG' }, name: 'Big Co' },
      { account: { id: 'OPS' }, name: 'Ops Co' },
    ]
    await render()
    const options = await openParents()
    await act(async () => options[0].click())
    expect(linkButton().disabled).toBe(false)
    store.state.accounts.membership = [
      { account: { id: 'ACME' }, name: 'Acme' },
      { account: { id: 'OPS' }, name: 'Ops Co' },
    ]
    await render()
    expect(linkButton().disabled).toBe(true)
    store.state.accounts.membership = [
      { account: { id: 'ACME' }, name: 'Acme' },
      { account: { id: 'BIG' }, name: 'Big Co' },
      { account: { id: 'OPS' }, name: 'Ops Co' },
    ]
    await render()
    expect(linkButton().disabled).toBe(true)
  })
})
