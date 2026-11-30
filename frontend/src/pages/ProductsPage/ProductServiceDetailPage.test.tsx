import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach, afterEach, MockInstance } from 'vitest'

vi.mock('../../services/browser', () => ({ default: {}, getLocalStorage: vi.fn(), setLocalStorage: vi.fn() }))
vi.mock('../../components/Icon', () => ({ Icon: () => null }))
vi.mock('../../components/ServiceFormApplications', () => ({ ServiceFormApplications: () => null }))

import { Provider } from 'react-redux'
import { Router, Route } from 'react-router-dom'
import { createMemoryHistory, MemoryHistory } from 'history'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import { store, dispatch } from '../../store'
import { jssTheme } from '../../styling/theme'
import { ProductServiceDetailPage } from './ProductServiceDetailPage'

Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  ResizeObserver: class {
    observe() {}
    disconnect() {}
  },
})

const theme = createTheme(jssTheme(false))
const https: IApplicationType = {
  id: 8,
  name: 'HTTPS',
  port: 443,
  scheme: 'https',
  description: '',
  proxy: false,
  protocol: 'TCP',
}
const web = { id: 's1', name: 'Web', type: { id: 8, name: 'HTTPS' }, host: '10.0.0.1', port: 443, enabled: true }
const product = { id: 'p1', name: 'Demo', platform: null, status: 'NEW', created: '', updated: '', services: [web] }

describe('ProductServiceDetailPage', () => {
  let root: Root
  let container: HTMLDivElement
  let history: MemoryHistory
  let updateService: MockInstance

  const show = (service = web) => {
    dispatch.products.rootSet({
      default: { initialized: true, fetching: false, all: [{ ...product, services: [service] }], selected: [] },
    } as any)
    act(() =>
      root.render(
        <Provider store={store}>
          <ThemeProvider theme={theme}>
            <Router history={history}>
              <Route path="/products/:productId/:serviceId">
                <ProductServiceDetailPage />
              </Route>
            </Router>
          </ThemeProvider>
        </Provider>
      )
    )
  }

  const input = (value: string) => [...container.querySelectorAll('input')].find(i => i.value === value)!
  const type = (field: HTMLInputElement, value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
  const submit = () =>
    act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

  beforeEach(() => {
    vi.spyOn(dispatch.applicationTypes, 'fetchAll').mockResolvedValue(undefined)
    updateService = vi.spyOn(dispatch.products, 'updateService')
    dispatch.applicationTypes.set({ all: [https] })
    history = createMemoryHistory({ initialEntries: ['/products/p1/s1'] })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.restoreAllMocks()
  })

  it('edits the service in the service form and moves to the replacement', async () => {
    updateService.mockResolvedValue({ ...web, id: 's2', host: '10.0.0.2' })
    show()

    expect(input('Web')).toBeDefined()
    expect(input('443')).toBeDefined()
    expect(container.textContent).toContain('Service ID')
    type(input('10.0.0.1'), '10.0.0.2')
    await submit()

    expect(updateService).toHaveBeenCalledWith({
      productId: 'p1',
      serviceId: 's1',
      input: { name: 'Web', type: '8', host: '10.0.0.2', port: 443, enabled: true },
    })
    expect(history.location.pathname).toBe('/products/p1/s2')
  })

  it('says so and stays when the save fails', async () => {
    updateService.mockResolvedValue(null)
    show()

    type(input('10.0.0.1'), '10.0.0.2')
    await submit()

    expect(container.textContent).toContain('Failed to save service')
    expect(history.location.pathname).toBe('/products/p1/s1')
    expect(container.querySelector('button[type="submit"]')!.textContent).toBe('Save')
  })

  it('only lists the details when the API withholds the target', () => {
    show({ ...web, host: null, port: null } as any)

    expect(container.querySelector('form')).toBeNull()
    expect(container.textContent).toContain('Details')
  })

  it('only lists the details of a service whose type it does not know', () => {
    show({ ...web, type: null } as any)

    expect(container.querySelector('form')).toBeNull()
    expect(container.textContent).toContain('Details')
  })

  it('lists the details when the service types do not load', async () => {
    dispatch.applicationTypes.set({ all: [] })
    show()
    await act(async () => {})

    expect(container.querySelector('form')).toBeNull()
    expect(container.textContent).toContain('Details')
  })
})
