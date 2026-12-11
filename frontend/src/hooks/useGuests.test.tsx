import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi } from 'vitest'

const { fetchGuests, organization } = vi.hoisted(() => ({
  fetchGuests: vi.fn(),
  organization: { guests: [] as IGuest[], guestsLoaded: false },
}))
vi.mock('react-redux', () => ({
  useDispatch: () => ({ organization: { fetchGuests } }),
  useSelector: (select: any) => select({}),
}))
vi.mock('../store', () => ({}))
vi.mock('../selectors/organizations', () => ({ selectOrganization: () => organization }))
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: () => 'ORG' }))

import { useGuests } from './useGuests'
import { forgetAccounts } from '../models/accountScope'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

describe('an organization’s guests, shown', () => {
  it('are read again where a read was voided as the account was let in: it never says it is loaded', async () => {
    const Show = () => <div>{String(useGuests().guestsLoaded)}</div>
    await act(async () => createRoot(document.createElement('div')).render(<Show />))
    expect(fetchGuests).toHaveBeenCalledTimes(1)
    await act(async () => forgetAccounts(['ORG']))
    expect(fetchGuests).toHaveBeenCalledTimes(2)
    expect(fetchGuests).toHaveBeenLastCalledWith('ORG')
  })
})
