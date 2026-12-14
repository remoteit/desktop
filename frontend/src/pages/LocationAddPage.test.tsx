import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { create, setProxy, setExit, reload, push, account } = vi.hoisted(() => ({
  create: vi.fn(async (_set: any) => ({} as any)),
  setProxy: vi.fn(async (_location: string, _on: boolean, _options?: any) => ({ id: 'L1' } as any)),
  setExit: vi.fn(async (_location: string, _on: boolean, _confirm?: boolean) => ({ id: 'L1' } as any)),
  reload: vi.fn(async () => undefined),
  push: vi.fn(),
  account: { id: 'ACCOUNT' },
}))
vi.mock('react-redux', () => ({ useSelector: (select: any) => select({}) }))
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: () => account.id }))
vi.mock('react-router-dom', () => ({ useHistory: () => ({ push }) }))
vi.mock('../services/graphQLLocations', () => ({
  graphQLCreateLocation: create,
  graphQLSetLocationProxy: setProxy,
  graphQLSetLocationExit: setExit,
  isRefused: (value: any) => !!value && typeof value === 'object' && 'reason' in value,
}))
// The list beside the form is the store's (hooks/useAccountStore.ts): here, its being read again.
// The list read again before the new location opens (services/locationChanges).
vi.mock('../services/locationChanges', () => ({ locationsRead: reload }))
// Internet or Local network is its own (ProxyKindChoice.tsx): here, what it shows and a way to choose Local network.
vi.mock('../components/ProxyKindChoice', () => ({
  ProxyKindChoice: ({ local, onChange }: any) => (
    <button data-kind={local ? 'local' : 'internet'} onClick={() => onChange(true)} />
  ),
}))
vi.mock('../components/ListItemCheckbox', () => ({
  ListItemCheckbox: ({ label, checked, disabled, onClick }: any) => (
    <button
      data-check={label}
      data-checked={checked ? 'yes' : 'no'}
      disabled={disabled}
      onClick={() => onClick(!checked)}
    />
  ),
}))
vi.mock('../components/Container', () => ({
  Container: ({ header, children }: any) => (
    <div>
      <div data-header>{header}</div>
      {children}
    </div>
  ),
}))
vi.mock('../components/Title', () => ({ Title: ({ children }: any) => <span data-title>{children}</span> }))
vi.mock('../components/Gutters', () => ({ Gutters: ({ children }: any) => <>{children}</> }))
vi.mock('../components/FormField', () => ({ FormField: ({ children }: any) => <div>{children}</div> }))
vi.mock('../components/Notice', () => ({
  Notice: ({ children, severity = 'info' }: any) => <div data-notice={severity}>{children}</div>,
}))
vi.mock('react-i18next', () => {
  const fill = (text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? '')
  return { useTranslation: () => ({ t: (_key: string, a: any, b?: any) => (typeof a === 'string' ? fill(a, b) : '') }) }
})

import { LocationAddPage } from './LocationAddPage'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const MADE = { id: 'L1', name: 'Office', label: 'office' }

let root: Root | undefined
async function render() {
  if (root) await act(async () => root!.unmount())
  document.body.innerHTML = ''
  const container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => root!.render(<LocationAddPage />))
}
const $ = (selector: string) => document.body.querySelector(selector) as HTMLElement | null
const field = (name: string) => $(`[data-${name}] input`) as HTMLInputElement
const helper = (name: string) => $(`[data-${name}] .MuiFormHelperText-root`)?.textContent
const createButton = () => $('[data-create]') as HTMLButtonElement
const click = (element: Element | null) => act(async () => (element as HTMLElement).click())

// Typed as people type: React reads the value set by the input's own setter.
async function type(name: string, value: string) {
  const input = field(name)
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

beforeEach(() => {
  account.id = 'ACCOUNT'
  create.mockReset().mockResolvedValue({ ...MADE })
  setProxy.mockReset().mockResolvedValue({ id: 'L1' })
  setExit.mockReset().mockResolvedValue({ id: 'L1' })
  reload.mockReset().mockResolvedValue(undefined)
  push.mockReset()
})

describe('creating a location', () => {
  it('needs a name; made with its label in the account acting as, then its page opens', async () => {
    await render()
    expect($('[data-title]')?.textContent).toBe('Create location')
    expect(createButton().disabled).toBe(true)
    await type('name', '  Office ')
    await type('label', 'Off-ice 2')
    expect(field('label').value).toBe('office2')
    await click(createButton())
    expect(create).toHaveBeenCalledWith({ name: 'Office', label: 'office2', accountId: 'ACCOUNT' })
    expect(setProxy).not.toHaveBeenCalled()
    expect(setExit).not.toHaveBeenCalled()
    expect(reload).toHaveBeenCalled()
    expect(push).toHaveBeenCalledWith('/locations/L1')
  })

  it('a name over 255 bytes of UTF-8 is said at once, and nothing is asked of graphql', async () => {
    await render()
    // 128 two-byte letters: 128 characters, 256 bytes.
    await type('name', 'é'.repeat(128))
    expect(helper('name')).toBe('Use a shorter name. A name can be at most 255 bytes.')
    expect(createButton().disabled).toBe(true)
    await type('name', 'é'.repeat(127))
    expect(helper('name')).toBeUndefined()
    expect(createButton().disabled).toBe(false)
  })

  it('turns on the roles chosen: a proxy server reached from the local network, and an exit', async () => {
    await render()
    await type('name', 'Office')
    expect($('[data-kind]')).toBeNull()
    await click($('[data-check="Proxy server"]'))
    expect($('[data-kind]')?.getAttribute('data-kind')).toBe('internet')
    await click($('[data-kind]'))
    await click($('[data-check="Exit"]'))
    await click(createButton())
    expect(create).toHaveBeenCalledWith({ name: 'Office', label: undefined, accountId: 'ACCOUNT' })
    expect(setProxy).toHaveBeenCalledWith('L1', true, { local: true })
    expect(setExit).toHaveBeenCalledWith('L1', true)
    expect(push).toHaveBeenCalledWith('/locations/L1')
  })

  it('a create refused is said in graphql’s words, or that it was not made; nothing opens', async () => {
    create.mockResolvedValue({ reason: 'You already have a location labelled office' })
    await render()
    await type('name', 'Office')
    await click(createButton())
    expect($('[data-notice="error"]')?.textContent).toBe('You already have a location labelled office')
    create.mockResolvedValue({ reason: '' })
    await click(createButton())
    expect($('[data-notice="error"]')?.textContent).toBe('Couldn’t create the location. Try again.')
    expect(push).not.toHaveBeenCalled()
  })

  it('a role refused keeps the location made: said in graphql’s words; trying again turns on only what is still off', async () => {
    setExit.mockResolvedValue({ reason: 'Your plan does not include exits' })
    await render()
    await type('name', 'Office')
    await click($('[data-check="Proxy server"]'))
    await click($('[data-check="Exit"]'))
    await click(createButton())
    expect($('[data-notice="error"]')?.textContent).toBe(
      'Location created, but its exit wasn’t turned on. Your plan does not include exits'
    )
    expect(push).not.toHaveBeenCalled()
    expect(field('name').disabled).toBe(true)
    expect(createButton().textContent).toBe('Try again')
    expect($('[data-leave]')?.textContent).toBe('Open location')
    setExit.mockResolvedValue({ id: 'L1' })
    await click(createButton())
    expect(create).toHaveBeenCalledTimes(1)
    expect(setProxy).toHaveBeenCalledTimes(1)
    expect(setExit).toHaveBeenCalledTimes(2)
    expect(push).toHaveBeenCalledWith('/locations/L1')
  })

  it('Open location leaves for the one made; Cancel for the list', async () => {
    setProxy.mockResolvedValue({ reason: '' })
    await render()
    await click($('[data-leave]'))
    expect(push).toHaveBeenLastCalledWith('/locations')
    await type('name', 'Office')
    await click($('[data-check="Proxy server"]'))
    await click(createButton())
    expect($('[data-notice="error"]')?.textContent).toBe(
      'Location created, but its proxy server wasn’t turned on. Try again.'
    )
    await click($('[data-leave]'))
    expect(push).toHaveBeenLastCalledWith('/locations/L1')
  })
})
