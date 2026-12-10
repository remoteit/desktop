import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'

/* An organization is created only as the person's own account. Another account selected with its details missing
   (locked, or not read yet) is an organization already: Create is not offered there, as it would rename it. */

const h = vi.hoisted(() => ({ accountId: 'ME', setOrganization: vi.fn() }))

vi.mock('../store', () => ({}))
vi.mock('react-router-dom', () => ({ Redirect: () => null, useHistory: () => ({ push: vi.fn() }) }))
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: Object.assign(() => h.accountId, { active: true }) }))
vi.mock('../selectors/organizations', () => ({ selectOrganization: () => ({ id: '' }) }))
vi.mock('../components/Body', () => ({ Body: ({ children }: any) => <div>{children}</div> }))
vi.mock('react-redux', () => ({
  useDispatch: () => ({ organization: { setOrganization: h.setOrganization } }),
  useSelector: (select: any) =>
    select.active
      ? h.accountId
      : select({ auth: { user: { id: 'ME', email: 'me@x' } }, organization: { initialized: true } }),
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_k: string, text: string) => text }) }))

import { OrganizationEmptyPage } from './OrganizationEmptyPage'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const render = async () => {
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () => root.render(<OrganizationEmptyPage />))
  return root
}
const create = () => [...document.body.querySelectorAll('button')].find(b => b.textContent === 'Create')

beforeEach(() => {
  document.body.innerHTML = ''
  h.setOrganization.mockReset().mockResolvedValue(undefined)
})

describe('OrganizationEmptyPage', () => {
  it("the person's own account: Create makes their organization there", async () => {
    h.accountId = 'ME'
    const root = await render()
    await act(async () => create()!.closest('form')!.requestSubmit())
    expect(h.setOrganization).toHaveBeenCalledWith({ name: "me's org", accountId: 'ME' })
    await act(async () => root.unmount())
  })

  it('another account selected, its details missing: no Create', async () => {
    h.accountId = 'ORG'
    const root = await render()
    expect(create()).toBeUndefined()
    expect(document.body.textContent).toContain('This organization could not be read.')
    await act(async () => root.unmount())
  })
})
