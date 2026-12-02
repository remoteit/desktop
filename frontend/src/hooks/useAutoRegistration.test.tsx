import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'

/* A registration code is asked for the selected account, not its organization's details' id: a locked organization's
   details, or those not read yet, are missing, and the device would be registered to the person's own account. */

const h = vi.hoisted(() => ({ accountId: 'ORG', createRegistration: vi.fn() }))

vi.mock('../store', () => ({}))
vi.mock('../services/browser', () => ({ windowOpen: vi.fn() }))
vi.mock('../platforms', () => ({ platforms: { findType: () => 1 } }))
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: Object.assign(() => h.accountId, { active: true }) }))
// What selectOrganization gives while the selected organization's details are missing: the default, with no id.
vi.mock('../selectors/organizations', () => ({ selectOrganization: () => ({ id: '', name: '' }) }))
vi.mock('react-redux', () => ({
  useDispatch: () => ({ devices: { createRegistration: h.createRegistration }, ui: { set: vi.fn() } }),
  useSelector: (select: any) => (select.active ? h.accountId : select({ ui: { fetching: false }, user: { id: 'ME' } })),
}))

import { useAutoRegistration } from './useAutoRegistration'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const Probe: React.FC = () => {
  useAutoRegistration({ serviceTypes: [28] })
  return null
}

beforeEach(() => {
  h.createRegistration.mockReset().mockResolvedValue({ registrationCode: 'CODE', registrationCommand: 'cmd' })
})

describe('useAutoRegistration', () => {
  it('asks the code for the selected organization, its details unread', async () => {
    const root = createRoot(document.createElement('div'))
    await act(async () => root.render(<Probe />))
    expect(h.createRegistration).toHaveBeenCalledWith(expect.objectContaining({ accountId: 'ORG' }))
    expect(h.createRegistration).not.toHaveBeenCalledWith(expect.objectContaining({ accountId: 'ME' }))
    await act(async () => root.unmount())
  })
})
