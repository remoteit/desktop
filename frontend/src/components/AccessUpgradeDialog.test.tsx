import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A locked account, opened: what it needs, and Continue — which opens the upgrade (services/accessNeeds).

const { store, accounts, continueUpgrade } = vi.hoisted(() => ({
  store: { state: {} as any },
  accounts: { set: vi.fn(), fetchAccess: vi.fn() },
  continueUpgrade: vi.fn(),
}))
vi.mock('react-redux', () => ({
  useSelector: (select: (s: any) => unknown) => select(store.state),
  useDispatch: () => ({ accounts }),
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, text: any, values?: any) => {
      const template = typeof text === 'string' ? text : text?.defaultValue ?? ''
      const vars = typeof text === 'object' ? text : values
      return template.replace(/{{(\w+)}}/g, (_: string, k: string) => vars?.[k] ?? '')
    },
  }),
}))
vi.mock('../store', () => ({}))
vi.mock('../services/accessNeeds', () => ({ continueUpgrade }))

import { AccessUpgradeDialog } from './AccessUpgradeDialog'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const URL = 'https://login.test/upgrade?sid=s1'
const withPrompt = (code: string, account?: string, prompt: string | null = 'ACME') =>
  (store.state = {
    accounts: {
      prompt,
      locks: { ACME: { code, accountId: 'ACME', account, url: URL } },
      membership: [{ account: { id: 'ACME' }, name: 'Acme' }],
    },
    organization: { accounts: {} },
  })

let root: Root
let container: HTMLElement
const render = () => act(() => root.render(<AccessUpgradeDialog />))
const text = () => document.body.textContent || ''
const click = (selector: string) =>
  act(async () => {
    document.body.querySelector<HTMLButtonElement>(selector)!.click()
  })

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  accounts.set.mockReset()
  accounts.fetchAccess.mockReset()
  continueUpgrade.mockReset().mockResolvedValue(true)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  document.body.innerHTML = ''
})

describe('AccessUpgradeDialog', () => {
  it('asks nothing while no locked account is opened', async () => {
    withPrompt('SSO_REQUIRED', 'evan@acme.test', null)
    await render()
    expect(document.body.querySelector('[data-access-upgrade]')).toBeNull()
  })

  it('names the org’s SSO and the account it must show, and Continue opens the upgrade', async () => {
    withPrompt('SSO_REQUIRED', 'evan@acme.test')
    await render()
    expect(text()).toContain('Sign in with Acme SSO')
    expect(text()).toContain('Acme requires its own sign-in for evan@acme.test.')
    await click('[data-access-continue]')
    expect(continueUpgrade).toHaveBeenCalledWith({
      code: 'SSO_REQUIRED',
      accountId: 'ACME',
      account: 'evan@acme.test',
      url: URL,
    })
    expect(accounts.set).toHaveBeenCalledWith({ prompt: undefined })
  })

  it('says a stronger sign-in is needed', async () => {
    withPrompt('STEP_UP_REQUIRED')
    await render()
    expect(text()).toContain('Needs a stronger sign-in')
    expect(text()).toContain('a second factor or a passkey')
  })

  it('says so where nothing opened, and stays', async () => {
    continueUpgrade.mockResolvedValue(false)
    withPrompt('SSO_REQUIRED')
    await render()
    await click('[data-access-continue]')
    expect(text()).toContain('Could not open the sign-in. Try again.')
    expect(accounts.set).not.toHaveBeenCalled()
  })

  it('reads every org’s state again when the page is looked at again, while one is locked', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    withPrompt('SSO_REQUIRED', undefined, null)
    await render()
    window.dispatchEvent(new Event('focus'))
    expect(accounts.fetchAccess).not.toHaveBeenCalled() // not again at once
    now.mockReturnValue(1_020_000)
    window.dispatchEvent(new Event('focus'))
    expect(accounts.fetchAccess).toHaveBeenCalledOnce()
    now.mockRestore()
  })
})
