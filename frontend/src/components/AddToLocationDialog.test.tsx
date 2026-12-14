import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { calls, api } = vi.hoisted(() => {
  const calls: string[] = []
  const log =
    <T,>(name: string, answer: (...args: any[]) => T) =>
    (...args: any[]) => {
      calls.push(name)
      return Promise.resolve(answer(...args))
    }
  return {
    calls,
    api: {
      accountLocations: vi.fn(),
      create: vi.fn(),
      add: vi.fn(),
      remove: vi.fn(),
      proxy: vi.fn(),
      exit: vi.fn(),
      log,
    },
  }
})
vi.mock('../services/graphQLLocations', () => ({
  graphQLAccountLocations: (...args: any[]) => api.accountLocations(...args),
  graphQLCreateLocation: (...args: any[]) => api.create(...args),
  graphQLAddLocationDevice: (...args: any[]) => api.add(...args),
  graphQLDeleteLocation: (...args: any[]) => api.remove(...args),
  graphQLSetLocationProxy: (...args: any[]) => api.proxy(...args),
  graphQLSetLocationExit: (...args: any[]) => api.exit(...args),
  isRefused: (value: unknown) => !!value && typeof value === 'object' && 'reason' in (value as object),
}))
vi.mock('./Confirm', () => ({
  Confirm: ({ title, action, disabled, children, onConfirm }: any) => (
    <div data-dialog>
      <h2>{title}</h2>
      {children}
      <button data-confirm disabled={disabled} onClick={onConfirm}>
        {action}
      </button>
    </div>
  ),
}))
vi.mock('./LoadingMessage', () => ({ LoadingMessage: () => <div data-loading /> }))
vi.mock('./Notice', () => ({
  Notice: ({ severity, children }: any) => <div data-notice={severity}>{children}</div>,
}))
vi.mock('./ProxyKindChoice', () => ({
  ProxyKindChoice: ({ local, onChange }: any) => (
    <button data-proxy-kind={local ? 'local' : 'internet'} onClick={() => onChange(!local)} />
  ),
}))
// A text field as an input; a choice as a button for each of its options.
vi.mock('@mui/material', async () => {
  const actual: any = await vi.importActual('@mui/material')
  return {
    ...actual,
    TextField: ({ select, label, value, children, onChange, helperText }: any) =>
      select ? (
        <div data-choose={label}>
          {React.Children.map(children, (child: any) => (
            <button data-pick={child.props.value} onClick={() => onChange({ target: { value: child.props.value } })}>
              {child.props.children}
            </button>
          ))}
        </div>
      ) : (
        <>
          <input data-field={label} value={value} onChange={onChange} />
          {helperText && <span data-helper>{helperText}</span>}
        </>
      ),
  }
})
vi.mock('react-i18next', () => {
  const fill = (text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? '')
  return {
    useTranslation: () => ({
      t: (_key: string, a: any, b?: any) =>
        typeof a === 'string' ? fill(a, b) : fill(a.count === 1 ? a.defaultValue_one : a.defaultValue_other, a),
    }),
  }
})

import { AddToLocationDialog } from './AddToLocationDialog'
import { nameTooLong } from '../helpers/locationWords'
import { member } from '../test/locationMember'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const MAC = { id: 'MAC', name: 'Office Mac', ownerId: 'ACCOUNT' }
const location = (id: string, name: string, more: any = {}) => ({
  id,
  name,
  manage: true,
  proxy: null,
  exit: null,
  settings: { lan: false },
  ...more,
})
const find = (selector: string) => document.body.querySelector(selector) as HTMLElement
const confirm = () => find('[data-confirm]') as HTMLButtonElement
const click = (selector: string) => act(async () => find(selector).click())
const pickMode = (mode: 'existing' | 'new') => click(`input[value="${mode}"]`)

async function type(input: HTMLInputElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function open() {
  const handlers = { onClose: vi.fn(), onDone: vi.fn() }
  const container = document.createElement('div')
  document.body.appendChild(container)
  await act(async () => createRoot(container).render(<AddToLocationDialog device={MAC} {...handlers} />))
  await act(async () => {})
  return handlers
}

beforeEach(() => {
  document.body.innerHTML = ''
  calls.length = 0
  api.accountLocations.mockReset().mockResolvedValue({
    own: [
      location('L1', 'Home', { proxy: { local: false }, exit: { dormant: false } }),
      location('L2', 'Office', { exit: { dormant: false }, settings: { lan: true } }),
      location('L3', 'Theirs', { manage: false }),
    ],
    shared: [location('S1', 'Shared')],
  })
  api.create.mockReset().mockImplementation(api.log('create', ({ name }: any) => location('LNEW', name)))
  api.add.mockReset().mockImplementation(api.log('add', (_location: string, id: string) => member(id)))
  api.remove.mockReset().mockImplementation(api.log('delete', () => true))
  api.proxy.mockReset().mockImplementation(api.log('proxy', () => ({ id: 'LNEW' })))
  api.exit.mockReset().mockImplementation(api.log('exit', () => ({ id: 'LNEW' })))
})

describe('adding a device to a location', () => {
  it('offers the account’s own locations you manage, each with its roles', async () => {
    await open()
    expect(api.accountLocations).toHaveBeenCalledWith('ACCOUNT')
    expect(find('h2').textContent).toBe('Add Office Mac to a location')
    const picks = [...document.body.querySelectorAll('[data-pick]')].map(pick => pick.textContent)
    expect(picks).toEqual(['Home · Proxy server and exit', 'Office · Exit'])
    expect(confirm().disabled).toBe(true)
  })

  it('one chosen: the device added to it, and handed on', async () => {
    const { onDone, onClose } = await open()
    await click('[data-pick="L1"]')
    await act(async () => confirm().click())
    expect(api.add).toHaveBeenCalledWith('L1', 'MAC')
    expect(api.create).not.toHaveBeenCalled()
    expect(onDone).toHaveBeenCalledWith(member('MAC'), { id: 'L1', name: 'Home' }, undefined)
    expect(onClose).toHaveBeenCalled()
  })

  it('one whose exit’s users reach its members’ networks says the device opens its own', async () => {
    await open()
    await click('[data-pick="L2"]')
    expect(find('[data-lan-warning]').textContent).toContain('Adding Office Mac opens its network to them.')
  })

  it('a new one, by name: made, the device added, then each role asked for turned on', async () => {
    const { onDone } = await open()
    await pickMode('new')
    const name = find('[data-field="Name"]') as HTMLInputElement
    expect(name.value).toBe('Office Mac')
    await type(name, 'Lab')
    await click('[data-role="proxy"] input')
    await click('[data-proxy-kind]')
    await click('[data-role="exit"] input')
    await act(async () => confirm().click())
    expect(calls).toEqual(['create', 'add', 'proxy', 'exit'])
    expect(api.create).toHaveBeenCalledWith({ name: 'Lab', accountId: 'ACCOUNT' })
    expect(api.proxy).toHaveBeenCalledWith('LNEW', true, { local: true })
    expect(api.exit).toHaveBeenCalledWith('LNEW', true)
    expect(onDone).toHaveBeenCalledWith(member('MAC'), { id: 'LNEW', name: 'Lab' }, undefined)
  })

  it('a name over 255 bytes is refused here, before anything is sent', async () => {
    await open()
    await pickMode('new')
    await type(find('[data-field="Name"]') as HTMLInputElement, 'é'.repeat(128))
    expect(find('[data-helper]').textContent).toContain('too long')
    expect(confirm().disabled).toBe(true)
    expect(nameTooLong('é'.repeat(127))).toBe(false)
    expect(nameTooLong('a'.repeat(256))).toBe(true)
  })

  it('a new one whose add is refused is deleted again, and graphql’s refusal said as it is', async () => {
    api.add.mockImplementation(api.log('add', () => ({ reason: 'it cannot serve a location (a client only)' })))
    const { onDone } = await open()
    await pickMode('new')
    await act(async () => confirm().click())
    expect(calls).toEqual(['create', 'add', 'delete'])
    expect(api.remove).toHaveBeenCalledWith('LNEW')
    expect(find('[data-notice="error"]').textContent).toBe('it cannot serve a location (a client only)')
    expect(onDone).not.toHaveBeenCalled()
  })

  it('a refused make, or a refused add to one of yours, deletes nothing', async () => {
    api.create.mockImplementation(api.log('create', () => ({ reason: 'the name is taken' })))
    await open()
    await pickMode('new')
    await act(async () => confirm().click())
    expect(find('[data-notice="error"]').textContent).toBe('the name is taken')
    document.body.innerHTML = ''
    calls.length = 0
    api.add.mockImplementation(api.log('add', () => ({ reason: '' })))
    await open()
    await click('[data-pick="L1"]')
    await act(async () => confirm().click())
    expect(calls).toEqual(['add'])
    expect(find('[data-notice="error"]').textContent).toBe('Couldn’t add the device. Try again.')
  })

  it('a role refused leaves the device added, said as a warning', async () => {
    api.exit.mockImplementation(api.log('exit', () => ({ reason: 'your plan has no exits' })))
    const { onDone } = await open()
    await pickMode('new')
    await click('[data-role="exit"] input')
    await act(async () => confirm().click())
    expect(onDone).toHaveBeenCalledWith(
      member('MAC'),
      { id: 'LNEW', name: 'Office Mac' },
      'The exit wasn’t turned on: your plan has no exits'
    )
  })

  it('an account with no location of yours starts with a new one', async () => {
    api.accountLocations.mockResolvedValue({ own: [], shared: [] })
    await open()
    expect(find('[data-field="Name"]')).not.toBeNull()
    expect((find('input[value="existing"]') as HTMLInputElement).disabled).toBe(true)
  })
})
