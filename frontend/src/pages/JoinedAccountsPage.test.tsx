import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { joins, dispatch, grant, renew } = vi.hoisted(() => ({
  // The app's sign-in, as hooks/useShellGrant says it: current unless a case says otherwise.
  grant: { stale: false, renewing: false, renewals: 0 } as {
    stale: boolean
    renewing: boolean
    renewals: number
    problem?: string
  },
  renew: vi.fn(),
  joins: {
    readJoins: vi.fn(),
    unjoin: vi.fn(),
    setJoinNotifications: vi.fn(),
    openJoinPage: vi.fn(),
  },
  dispatch: { accounts: { fetch: vi.fn() }, organization: { fetch: vi.fn() } },
}))
vi.mock('../services/joins', () => joins)
vi.mock('../hooks/useShellGrant', () => ({ useShellGrant: () => ({ ...grant }) }))
vi.mock('../hooks/useMobile', () => ({ useMobile: () => false }))
vi.mock('../services/shellGrant', () => ({ renewShellGrant: renew }))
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
// Its colours are the app theme's, which nothing here provides.
vi.mock('../components/Notice', () => ({
  Notice: ({ children, button }: any) => (
    <div>
      {children}
      {button}
    </div>
  ),
}))

import { JoinedAccountsPage } from './JoinedAccountsPage'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const ACME = {
  id: 'j1',
  email: 'evan@acme.test',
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
  Object.assign(grant, { stale: false, renewing: false, renewals: 0, problem: undefined })
  renew.mockReset()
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
      joined: [ACME, { ...ACME, id: 'j2', email: 'evan@lab.test', organizations: [], status: 'needs-sign-in' }],
      joinedTo: null,
    })
    await render()
    expect(text()).toContain('evan@acme.test')
    expect(text()).toContain('Reaches Acme, Acme Kids')
    expect(text()).toContain('Active')
    expect(text()).toContain('Needs its sign-in on this device')
    expect(text()).not.toContain('Suspended')
    expect(text()).toContain('Reaches no organization')
    await act(async () => button('Join an account').click())
    expect(joins.openJoinPage).toHaveBeenCalledWith()
    expect(button('Prove again')).toBeUndefined()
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

  it('points at updating the app’s sign-in where that is why they were refused, and reads again once it is', async () => {
    grant.stale = true
    joins.readJoins.mockResolvedValue('refused')
    await render()
    expect(text()).toContain('Joined accounts need this app’s sign-in updated')
    expect(text()).not.toContain('Try again later')
    await act(async () => button('Update sign-in').click())
    expect(renew).toHaveBeenCalledTimes(1)

    // Renewed: no longer stale, and the list read again with the new sign-in.
    joins.readJoins.mockResolvedValue({ joined: [ACME], joinedTo: null })
    Object.assign(grant, { stale: false, renewals: 1 })
    await render()
    expect(joins.readJoins).toHaveBeenCalledTimes(2)
    expect(text()).toContain('evan@acme.test')
    expect(button('Update sign-in')).toBeUndefined()
  })

  it('says only that they could not be read where the sign-in is current, or the read failed otherwise', async () => {
    joins.readJoins.mockResolvedValue('refused')
    await render()
    expect(text()).toContain('Joined accounts could not be read. Try again later.')
    expect(button('Update sign-in')).toBeUndefined()

    grant.stale = true
    joins.readJoins.mockResolvedValue(undefined)
    await act(async () => window.dispatchEvent(new Event('focus')))
    expect(text()).toContain('Joined accounts could not be read. Try again later.')
    expect(button('Update sign-in')).toBeUndefined()
  })

  it('shows the latest read, not one made before it that answers after', async () => {
    let early: (answer: any) => void = () => {}
    joins.readJoins.mockReturnValueOnce(new Promise(resolve => (early = resolve)))
    await render()
    joins.readJoins.mockResolvedValue({ joined: [ACME], joinedTo: null })
    await act(async () => window.dispatchEvent(new Event('focus')))
    expect(text()).toContain('evan@acme.test')
    await act(async () => early(undefined))
    expect(text()).toContain('evan@acme.test')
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
