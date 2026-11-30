import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach, afterEach, MockInstance } from 'vitest'

vi.mock('../../services/browser', () => ({ default: {}, getLocalStorage: vi.fn(), setLocalStorage: vi.fn() }))
vi.mock('../../components/Icon', () => ({ Icon: () => null }))
vi.mock('../../components/ServiceFormApplications', () => ({ ServiceFormApplications: () => null }))
vi.mock('../../services/graphQLDeviceProducts', async importOriginal => ({
  ...(await importOriginal<typeof import('../../services/graphQLDeviceProducts')>()),
  graphQLAddDeviceProductService: vi.fn(),
}))

import { Provider } from 'react-redux'
import { Router, Route } from 'react-router-dom'
import { createMemoryHistory, MemoryHistory } from 'history'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import { store, dispatch } from '../../store'
import { selectActiveAccountId } from '../../selectors/accounts'
import { graphQLAddDeviceProductService } from '../../services/graphQLDeviceProducts'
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

  const show = (service = web, path = '/products/p1/s1', updating: string[] = []) => {
    history = createMemoryHistory({ initialEntries: [path] })
    dispatch.products.rootSet({
      default: {
        initialized: true,
        fetching: false,
        all: [{ ...product, services: [service] }],
        selected: [],
        updating,
      },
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
  const configure = () =>
    [...container.querySelectorAll('[role="button"], a, li')].find(
      item => item.textContent?.trim() === 'Service configuration'
    ) as HTMLElement | undefined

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
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.restoreAllMocks()
    dispatch.products.reset()
  })

  it('lists the details, with a link to configure the service', () => {
    show()

    expect(container.querySelector('form')).toBeNull()
    expect(container.textContent).toContain('10.0.0.1')
    act(() => configure()!.click())
    expect(history.location.pathname).toBe('/products/p1/s1/edit')
    expect(input('10.0.0.1')).toBeDefined()
  })

  it('edits the service in the service form and moves to the replacement', async () => {
    updateService.mockResolvedValue({ ...web, id: 's2', host: '10.0.0.2' })
    show(web, '/products/p1/s1/edit')

    expect(input('Web')).toBeDefined()
    expect(input('443')).toBeDefined()
    type(input('10.0.0.1'), '10.0.0.2')
    await submit()

    expect(updateService).toHaveBeenCalledWith({
      productId: 'p1',
      serviceId: 's1',
      input: { name: 'Web', type: '8', host: '10.0.0.2', port: 443, enabled: true },
    })
    expect(history.location.pathname).toBe('/products/p1/s2/edit')
  })

  it('says so and stays when the save fails', async () => {
    updateService.mockResolvedValue(null)
    show(web, '/products/p1/s1/edit')

    type(input('10.0.0.1'), '10.0.0.2')
    await submit()

    expect(container.textContent).toContain('Failed to save service')
    expect(history.location.pathname).toBe('/products/p1/s1/edit')
    expect(container.querySelector('button[type="submit"]')!.textContent).toBe('Save')
  })

  it('moves the details to the replacement when Cancel is pressed during the save', async () => {
    let finish: (service: unknown) => void = () => {}
    updateService.mockReturnValue(new Promise(resolve => (finish = resolve)))
    show(web, '/products/p1/s1/edit')

    type(input('10.0.0.1'), '10.0.0.2')
    await submit()
    act(() => [...container.querySelectorAll('button')].find(b => b.textContent === 'Cancel')!.click())
    await act(async () => finish({ ...web, id: 's2', host: '10.0.0.2' }))

    expect(history.location.pathname).toBe('/products/p1/s2')
  })

  it('keeps the form and Remove disabled while an edit of the service runs', () => {
    show(web, '/products/p1/s1/edit', ['s1'])

    expect(input('10.0.0.1').disabled).toBe(true)
    expect(container.querySelector<HTMLButtonElement>('[aria-label="Remove Service"] button')!.disabled).toBe(true)
  })

  it('keeps a reopened form from saving again while the first save runs', async () => {
    let added: (response: 'ERROR') => void = () => {}
    vi.mocked(graphQLAddDeviceProductService).mockReturnValueOnce(new Promise<'ERROR'>(resolve => (added = resolve)))
    show(web, '/products/p1/s1/edit')
    act(() =>
      dispatch.products.rootSet({ [selectActiveAccountId(store.getState())]: store.getState().products.default })
    )

    type(input('10.0.0.1'), '10.0.0.2')
    await submit()
    act(() => [...container.querySelectorAll('button')].find(b => b.textContent === 'Cancel')!.click())
    act(() => configure()!.click())

    expect(input('10.0.0.1').disabled).toBe(true)
    await act(async () => added('ERROR'))
    expect(input('10.0.0.1').disabled).toBe(false)
    expect(graphQLAddDeviceProductService).toHaveBeenCalledTimes(1)
  })

  it('clears a failed save when the form is left', async () => {
    updateService.mockResolvedValue(null)
    show(web, '/products/p1/s1/edit')

    type(input('10.0.0.1'), '10.0.0.2')
    await submit()
    act(() => [...container.querySelectorAll('button')].find(b => b.textContent === 'Cancel')!.click())
    act(() => configure()!.click())

    expect(container.textContent).not.toContain('Failed to save service')
  })

  it('takes the old id, as Back does after a save, to the service that replaced it', async () => {
    updateService.mockImplementation(async ({ productId, serviceId }) => {
      const service = { ...web, id: 's2', host: '10.0.0.2' }
      dispatch.products.replaceService({ accountId: 'default', productId, serviceId, service })
      return service
    })
    show(web, '/products/p1/s1/edit')

    type(input('10.0.0.1'), '10.0.0.2')
    await submit()
    act(() => history.push('/products/p1/s1'))

    expect(history.location.pathname).toBe('/products/p1/s2')
    expect(container.textContent).toContain('10.0.0.2')
  })

  it('goes back to the details on Cancel', () => {
    show(web, '/products/p1/s1/edit')

    act(() => [...container.querySelectorAll('button')].find(b => b.textContent === 'Cancel')!.click())
    expect(history.location.pathname).toBe('/products/p1/s1')
  })

  it('offers no configuration when the API withholds the target', () => {
    show({ ...web, host: null, port: null } as any, '/products/p1/s1/edit')

    expect(history.location.pathname).toBe('/products/p1/s1')
    expect(container.querySelector('form')).toBeNull()
    expect(configure()).toBeUndefined()
    expect(container.textContent).toContain('Service Type')
  })

  it('offers no configuration for a service whose type it does not know', () => {
    show({ ...web, type: null } as any, '/products/p1/s1/edit')

    expect(history.location.pathname).toBe('/products/p1/s1')
    expect(configure()).toBeUndefined()
    expect(container.textContent).toContain('10.0.0.1')
  })

  it('offers no configuration when the service types do not load', async () => {
    dispatch.applicationTypes.set({ all: [] })
    show(web, '/products/p1/s1/edit')
    await act(async () => {})

    expect(history.location.pathname).toBe('/products/p1/s1')
    expect(configure()).toBeUndefined()
    expect(container.textContent).toContain('10.0.0.1')
  })
})
