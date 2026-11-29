import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Whoever creates an organization owns it: with several signed in here the dialog asks which, starting on the page's
// own person; with one it says who.

// The store's state is a new object whenever it changes (the selector it is read with is memoized by it): each test's
// is its own.
const { store, accounts } = vi.hoisted(() => ({
  store: { state: {} as any },
  accounts: { createOrganization: vi.fn() },
}))
const signedIn = (signIns: object) =>
  (store.state = { user: { email: 'a@x.test' }, auth: { user: { email: 'a@x.test' } }, accounts: { signIns } })
vi.mock('react-redux', () => ({
  useSelector: (select: (s: any) => unknown) => select(store.state),
  useDispatch: () => ({ accounts }),
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, text: string, values?: any) =>
      text.replace(/{{(\w+)}}/g, (_: string, k: string) => values?.[k] ?? ''),
  }),
}))
vi.mock('../store', () => ({}))

import { CreateOrganizationDialog } from './CreateOrganizationDialog'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let container: HTMLElement
const render = () => act(() => root.render(<CreateOrganizationDialog onClose={vi.fn()} />))
const owner = () => document.body.querySelector<HTMLElement>('[aria-haspopup="listbox"]')
const type = async (value: string) => {
  const input = document.body.querySelector<HTMLInputElement>('input:not([aria-hidden])')!
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const submit = () =>
  act(async () => {
    document.body.querySelector<HTMLButtonElement>('button[type="submit"]')!.click()
  })

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  signedIn({})
  accounts.createOrganization.mockReset().mockResolvedValue(undefined)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  document.body.innerHTML = ''
})

describe('CreateOrganizationDialog owner', () => {
  it('with one signed in, says who will own it and creates it as them', async () => {
    render()
    expect(owner()).toBeNull()
    expect(document.body.textContent).toContain('Owner: a@x.test')
    await type('Field ops')
    await submit()
    expect(accounts.createOrganization).toHaveBeenCalledWith(expect.objectContaining({ name: 'Field ops', owner: '' }))
  })

  it('with several signed in, starts on the page’s own person', async () => {
    signedIn({ b: { sub: 'b', id: 'B', email: 'b@x.test', membership: [] } })
    render()
    expect(owner()?.textContent).toBe('a@x.test')
    await type('Field ops')
    await submit()
    expect(accounts.createOrganization).toHaveBeenCalledWith(expect.objectContaining({ owner: '' }))
  })

  it('creates it as the account chosen, as a new request', async () => {
    signedIn({ b: { sub: 'b', id: 'B', email: 'b@x.test', membership: [] } })
    accounts.createOrganization.mockResolvedValueOnce('Try again')
    render()
    await type('Field ops')
    await submit()
    await act(async () => {
      owner()!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    })
    const option = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')].find(
      o => o.textContent === 'b@x.test'
    )
    await act(async () => option!.click())
    expect(owner()?.textContent).toBe('b@x.test')
    await submit()
    const [first, second] = accounts.createOrganization.mock.calls.map(([args]) => args)
    expect(second).toMatchObject({ name: 'Field ops', owner: 'b' })
    expect(second.submissionId).not.toBe(first.submissionId)
  })
})
