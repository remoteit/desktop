import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import { MemoryRouter } from 'react-router-dom'
import { createStore } from 'redux'
import { expect, it, vi } from 'vitest'

vi.mock('../store', () => ({}))
vi.mock('../selectors/organizations', () => ({ selectOrganization: () => ({ id: '' }) }))
vi.mock('../selectors/accounts', () => ({ selectActiveUser: () => ({ email: 'pat@example.com' }) }))
vi.mock('../components/Body', () => ({ Body: ({ children }: any) => <div>{children}</div> }))
vi.mock('../components/Gutters', () => ({ Gutters: ({ children }: any) => <div>{children}</div> }))

import { OrganizationEmptyPage } from './OrganizationEmptyPage'

it('reads what it shows without a selector that returns a new object each time', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const store = createStore(() => ({
    auth: { user: { email: 'own@example.com' } },
    organization: { initialized: true },
  }))
  const container = document.createElement('div')
  const root = createRoot(container)
  const previousActEnvironment = (globalThis as any).IS_REACT_ACT_ENVIRONMENT
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  try {
    await act(async () => {
      root.render(
        <Provider store={store}>
          <MemoryRouter>
            <OrganizationEmptyPage />
          </MemoryRouter>
        </Provider>
      )
    })
    expect(container.querySelector('input')?.value).toBe("pat's org")
    expect(warn.mock.calls.flat().join(' ')).not.toMatch(/returned a different result/)
  } finally {
    await act(async () => root.unmount())
    ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = previousActEnvironment
    warn.mockRestore()
  }
})
