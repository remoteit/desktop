import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../../services/browser', () => ({ default: {}, getLocalStorage: vi.fn(), setLocalStorage: vi.fn() }))
vi.mock('../../components/Icon', () => ({ Icon: () => null }))

import { Provider } from 'react-redux'
import { Router, Route } from 'react-router-dom'
import { createMemoryHistory } from 'history'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import { store, dispatch } from '../../store'
import { jssTheme } from '../../styling/theme'
import { ProductSettingsPage } from './ProductSettingsPage'

Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  ResizeObserver: class {
    observe() {}
    disconnect() {}
  },
})

const theme = createTheme(jssTheme(false))
const product = {
  id: 'p1',
  name: 'Demo',
  platform: { id: 1213, name: 'Raspberry Pi' },
  status: 'NEW',
  created: '2026-11-01T00:00:00Z',
  updated: '2026-11-30T00:00:00Z',
  registrationCode: 'CODE-1',
  registrationCommand: 'R3_REGISTRATION_CODE="CODE-1" sh install.sh',
  registrationCodes: [{ code: 'CODE-1', created: '2026-11-30T00:00:00Z', revoked: null }],
  services: [],
}

describe('ProductSettingsPage tabs', () => {
  let root: Root
  let container: HTMLDivElement

  const show = (path: string) => {
    act(() =>
      root.render(
        <Provider store={store}>
          <ThemeProvider theme={theme}>
            <Router history={createMemoryHistory({ initialEntries: [path] })}>
              <Route path="/products/:productId">
                <ProductSettingsPage />
              </Route>
            </Router>
          </ThemeProvider>
        </Provider>
      )
    )
    return container.textContent || ''
  }

  beforeEach(() => {
    vi.spyOn(dispatch.products, 'fetchSingle').mockResolvedValue(null)
    vi.spyOn(dispatch.products, 'refreshCodes').mockResolvedValue(undefined)
    dispatch.products.rootSet({
      default: { initialized: true, fetching: false, all: [product], selected: [] },
    } as any)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    dispatch.products.reset()
    vi.restoreAllMocks()
  })

  it('opens on the registration command', () => {
    const text = show('/products/p1')
    expect(text).toContain('Use this command to register devices')
    expect(text).not.toContain('Codes in use')
    expect(text).not.toContain('Product ID')
  })

  it('lists the details on the Details tab', () => {
    const text = show('/products/p1/details')
    expect(text).toContain('Product ID')
    expect(text).not.toContain('Use this command to register devices')
  })

  it('lists the codes on the Codes tab', () => {
    const text = show('/products/p1/codes')
    expect(text).toContain('Codes in use')
    expect(text).toContain('CODE-1')
    expect(text).not.toContain('Use this command to register devices')
  })
})
