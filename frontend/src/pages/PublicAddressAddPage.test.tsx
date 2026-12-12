import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'

// A new public address is made for a service of the account shown, never for one of an account left meanwhile.
const { choices, offered, create, push, store } = vi.hoisted(() => ({
  choices: vi.fn(async (_accountId?: string): Promise<any> => []),
  offered: vi.fn(async (): Promise<any> => []),
  create: vi.fn(async (_serviceId: string, _set: any): Promise<any> => ({ data: {} })),
  push: vi.fn(),
  store: { active: 'ACCOUNT' },
}))
vi.mock('react-redux', () => ({ useSelector: (select: any) => select(store) }))
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: () => store.active }))
vi.mock('../hooks/useAccountLocked', () => ({ useAccountLocked: () => false }))
vi.mock('react-router-dom', () => ({ useHistory: () => ({ push }), useLocation: () => ({ search: '' }) }))
vi.mock('../services/graphQLProxy', () => ({ graphQLCreateEndpoint: create }))
vi.mock('../services/graphQLLocations', () => ({ graphQLOfferedLocations: offered }))
vi.mock('../services/graphQLPublicAddresses', () => ({ graphQLServiceChoices: choices }))
vi.mock('../services/graphQL', () => ({ graphQLGetErrors: () => undefined }))
vi.mock('../components/LoadingMessage', () => ({ LoadingMessage: () => <div data-loading /> }))
vi.mock('../components/Container', () => ({
  Container: ({ header, children }: any) => (
    <div>
      <div data-header>{header}</div>
      {children}
    </div>
  ),
}))
vi.mock('../components/FormField', () => ({ FormField: ({ children }: any) => <>{children}</>, choiceListSx: {} }))
vi.mock('../components/Title', () => ({ Title: ({ children }: any) => <span data-title>{children}</span> }))
vi.mock('../components/Gutters', () => ({ Gutters: ({ children }: any) => <>{children}</> }))
vi.mock('../components/Notice', () => ({ Notice: ({ children }: any) => <div data-notice>{children}</div> }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_key: string, text: string) => text }) }))

import { PublicAddressAddPage } from './PublicAddressAddPage'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const service = (id: string) => ({ id, name: id, device: { id: 'D', name: 'pi' }, manage: true })
const find = (selector: string) => document.body.querySelector(selector) as HTMLElement | null
const make = () => find('[data-create]') as HTMLButtonElement
const click = (element: Element | null) => act(async () => (element as HTMLElement).click())
// An answer held back until the test lets it go.
function held<T>() {
  let release!: (value: T) => void
  const promise = new Promise<T>(resolve => (release = resolve))
  return { promise, release }
}

let root: Root
const render = () => act(async () => root.render(<PublicAddressAddPage />))

beforeEach(() => {
  choices.mockReset().mockResolvedValue([service('MINE')])
  offered.mockReset().mockResolvedValue([])
  create.mockReset().mockResolvedValue({ data: {} })
  push.mockReset()
  store.active = 'ACCOUNT'
  document.body.innerHTML = ''
  const container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

describe('a new public address', () => {
  it('is made for the service chosen among the account’s', async () => {
    await render()
    expect(choices).toHaveBeenCalledWith('ACCOUNT')
    expect(make().disabled).toBe(true)
    await click(find('[data-service="MINE"]'))
    await click(make())
    expect(create).toHaveBeenCalledExactlyOnceWith('MINE', expect.objectContaining({ access: 'signed-in' }))
    expect(push).toHaveBeenCalledWith('/public-addresses')
  })

  it('another account chosen meanwhile: the services of the one left are gone at once, and none is created for', async () => {
    await render()
    await click(find('[data-service="MINE"]'))
    expect(make().disabled).toBe(false)

    const theirs = held<any>()
    choices.mockReturnValue(theirs.promise)
    store.active = 'OTHER'
    await render()
    // Before the other account's services are read: nothing of the one left to choose, or to create for.
    expect(choices).toHaveBeenLastCalledWith('OTHER')
    expect(find('[data-service="MINE"]')).toBeNull()
    expect(find('[data-loading]')).not.toBeNull()
    expect(make().disabled).toBe(true)
    await click(make())
    expect(create).not.toHaveBeenCalled()

    await act(async () => theirs.release([service('THEIRS')]))
    expect(find('[data-service="MINE"]')).toBeNull()
    expect(make().disabled).toBe(true)
    await click(find('[data-service="THEIRS"]'))
    await click(make())
    expect(create).toHaveBeenCalledExactlyOnceWith('THEIRS', expect.anything())
  })

  it('one being created when another account is chosen is not created again there, or back here, and goes nowhere', async () => {
    const made = held<any>()
    create.mockReturnValue(made.promise)
    await render()
    await click(find('[data-service="MINE"]'))
    await click(make())
    choices.mockResolvedValue([service('THEIRS')])
    store.active = 'OTHER'
    await render()
    await click(find('[data-service="THEIRS"]'))
    expect(make().disabled).toBe(true)
    choices.mockResolvedValue([service('MINE')])
    store.active = 'ACCOUNT'
    await render()
    await click(find('[data-service="MINE"]'))
    expect(make().disabled).toBe(true)
    await act(async () => made.release({ data: {} }))
    expect(make().disabled).toBe(false)
    expect(create).toHaveBeenCalledTimes(1)
    expect(push).not.toHaveBeenCalled()
  })

  it('names no location unless one is chosen: graphql makes it on the nearest pool location', async () => {
    await render()
    await click(find('[data-service="MINE"]'))
    await click(make())
    expect((create.mock.calls[0] as any[])[1].location).toBeUndefined()
  })

  it('is made on a location chosen among those offered with their proxy server on', async () => {
    offered.mockResolvedValue([
      { id: 'L1', name: 'Office', remoteit: false, place: null, proxy: { host: 'gw.example', local: false } },
      { id: 'L2', name: 'Home exit', remoteit: false, place: null, proxy: null },
    ])
    await render()
    expect(offered).toHaveBeenCalledTimes(1)
    await click(find('[data-service="MINE"]'))
    const input = find('[data-location]') as HTMLInputElement
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'L1')
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(document.body.textContent).toContain('Office · gw.example')
    expect(document.body.textContent).not.toContain('Home exit')
    await click(make())
    expect((create.mock.calls[0] as any[])[1].location).toBe('L1')
  })
})
