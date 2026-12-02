import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { joins, dispatch } = vi.hoisted(() => ({
  joins: {
    readJoins: vi.fn(),
    unjoin: vi.fn(),
    setJoinNotifications: vi.fn(),
    openJoinPage: vi.fn(),
  },
  dispatch: { accounts: { fetch: vi.fn() }, organization: { fetch: vi.fn() } },
}))
vi.mock('../services/joins', () => joins)
vi.mock('react-redux', () => ({ useDispatch: () => dispatch }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, text: string, values?: any) =>
      text.replace(/{{(\w+)}}/g, (_: string, k: string) => values?.[k] ?? ''),
  }),
}))
vi.mock('../store', () => ({}))
vi.mock('../components/Container', () => ({
  Container: ({ header, children }: any) => (
    <div>
      {header}
      {children}
    </div>
  ),
}))
vi.mock('../components/Title', () => ({ Title: ({ children }: any) => <span>{children}</span> }))
vi.mock('../components/Icon', () => ({ Icon: () => null }))

import { JoinedAccountsPage } from './JoinedAccountsPage'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const ACME = {
  id: 'j1',
  email: 'evan@acme.test',
  suspended: false,
  organizations: [
    { id: 'ACME', name: 'Acme' },
    { id: 'KIDS', name: 'Acme Kids' },
  ],
  status: 'active',
  notifications: 'BOTH',
}

let root: Root
let container: HTMLElement
const render = () => act(async () => root.render(<JoinedAccountsPage />))
const text = () => document.body.textContent || ''
const button = (label: string) =>
  [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === label)!

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  Object.values(joins).forEach(f => f.mockReset())
  Object.values(dispatch).forEach(m => Object.values(m).forEach(f => f.mockReset()))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  document.body.innerHTML = ''
})

describe('JoinedAccountsPage', () => {
  it('lists each joined account, what it reaches and its state, and offers to join another', async () => {
    joins.readJoins.mockResolvedValue({
      joined: [ACME, { ...ACME, id: 'j2', email: 'evan@lab.test', organizations: [], suspended: true }],
      joinedTo: null,
    })
    await render()
    expect(text()).toContain('evan@acme.test')
    expect(text()).toContain('Reaches Acme, Acme Kids')
    expect(text()).toContain('Active')
    expect(text()).toContain('Suspended: prove it is yours again')
    expect(text()).toContain('Reaches no organization')
    await act(async () => button('Join an account').click())
    expect(joins.openJoinPage).toHaveBeenCalledWith()
    await act(async () => button('Prove again').click())
    expect(joins.openJoinPage).toHaveBeenLastCalledWith('evan@lab.test', 'j2')
  })

  it('unjoins once confirmed, and reads the list and the switcher again', async () => {
    joins.readJoins.mockResolvedValue({ joined: [ACME], joinedTo: null })
    joins.unjoin.mockResolvedValue(true)
    await render()
    joins.readJoins.mockResolvedValue({ joined: [], joinedTo: null })
    await act(async () => button('Unjoin').click())
    expect(text()).toContain('Unjoin evan@acme.test?')
    expect(joins.unjoin).not.toHaveBeenCalled()
    const confirm = [...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
      b => b.textContent?.trim() === 'Unjoin'
    )!
    await act(async () => confirm.click())
    expect(joins.unjoin).toHaveBeenCalledWith('j1')
    expect(joins.readJoins).toHaveBeenCalledTimes(2)
    expect(dispatch.accounts.fetch).toHaveBeenCalled()
  })

  it('says the account it is joined to, masked, and offers no join', async () => {
    joins.readJoins.mockResolvedValue({ joined: [], joinedTo: { id: 'j9', maskedEmail: 'e•••@p•••.com' } })
    await render()
    expect(text()).toContain('e•••@p•••.com')
    expect(text()).toContain('This account is joined to another')
    expect(button('Join an account')).toBeUndefined()
  })

  it('says so where the joins could not be read', async () => {
    joins.readJoins.mockResolvedValue(undefined)
    await render()
    expect(text()).toContain('Joined accounts could not be read.')
  })

  it('reads them again when the page is looked at again, and the switcher where a join was made', async () => {
    joins.readJoins.mockResolvedValue({ joined: [], joinedTo: null })
    await render()
    await act(async () => window.dispatchEvent(new Event('focus')))
    expect(joins.readJoins).toHaveBeenCalledTimes(2)
    expect(dispatch.accounts.fetch).not.toHaveBeenCalled()

    // Back from joining on Permitteer's page.
    joins.readJoins.mockResolvedValue({ joined: [ACME], joinedTo: null })
    await act(async () => window.dispatchEvent(new Event('focus')))
    expect(dispatch.accounts.fetch).toHaveBeenCalledTimes(1)
    expect(dispatch.organization.fetch).toHaveBeenCalledTimes(1)
  })

  it('reads the organizations only once the memberships are in, so a newly reached one is asked for', async () => {
    const order: string[] = []
    let landed: () => void = () => {}
    dispatch.accounts.fetch.mockImplementation(
      () => new Promise<void>(resolve => (landed = () => (order.push('memberships'), resolve())))
    )
    dispatch.organization.fetch.mockImplementation(() => order.push('organizations'))
    joins.readJoins.mockResolvedValue({ joined: [], joinedTo: null })
    await render()
    joins.readJoins.mockResolvedValue({ joined: [ACME], joinedTo: null })
    await act(async () => window.dispatchEvent(new Event('focus')))
    expect(dispatch.organization.fetch).not.toHaveBeenCalled()
    await act(async () => landed())
    expect(order).toEqual(['memberships', 'organizations'])
  })
})
