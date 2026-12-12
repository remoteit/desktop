import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { accountLocations, moveUsers, moveEndpoints } = vi.hoisted(() => ({
  accountLocations: vi.fn(async (_accountId: string) => ({ own: [], shared: [] } as any)),
  moveUsers: vi.fn(async (_from: string, _to: string, _apply: boolean) => ({ users: 0, applied: false } as any)),
  moveEndpoints: vi.fn(
    async (_from: string, _to: string, _apply: boolean) => ({ addresses: [], applied: false } as any)
  ),
}))
vi.mock('../services/graphQLLocations', () => ({
  graphQLAccountLocations: accountLocations,
  graphQLMoveLocationUsers: moveUsers,
  graphQLMoveLocationEndpoints: moveEndpoints,
  isRefused: (value: any) => !!value && typeof value === 'object' && 'reason' in value,
}))
vi.mock('./Confirm', () => ({
  Confirm: ({ title, action, disabled, children, onConfirm }: any) => (
    <div data-confirm>
      <div data-title>{title}</div>
      {children}
      <button data-action disabled={disabled} onClick={onConfirm}>
        {action}
      </button>
    </div>
  ),
}))
vi.mock('./Notice', () => ({ Notice: ({ children }: any) => <div data-notice>{children}</div> }))
vi.mock('./LoadingMessage', () => ({ LoadingMessage: () => <div data-loading /> }))
// The location to move to: its choices, and choosing one.
vi.mock('@mui/material', async importOriginal => ({
  ...(await importOriginal<typeof import('@mui/material')>()),
  TextField: ({ children, onChange }: any) => (
    <div data-move-to>
      {React.Children.map(children, (child: any) => (
        <button data-to={child.props.value} onClick={() => onChange({ target: { value: child.props.value } })}>
          {child.props.children}
        </button>
      ))}
    </div>
  ),
}))
vi.mock('react-i18next', () => {
  const fill = (text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? '')
  return {
    useTranslation: () => ({
      t: (_key: string, a: any, b?: any) =>
        typeof a === 'string' ? fill(a, b) : fill(a.count === 1 ? a.defaultValue_one : a.defaultValue_other, a),
    }),
  }
})

import { LocationMoveDialog, MoveWhat } from './LocationMoveDialog'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const OFFICE = { id: 'L1', name: 'Office', owner: { id: 'ACCOUNT', email: 'me@example.com' } }
const others = {
  own: [
    { id: 'L1', name: 'Office', exit: {}, proxy: {} },
    { id: 'L2', name: 'Lab', exit: {}, proxy: null },
    { id: 'L3', name: 'Cloud', exit: null, proxy: {} },
  ],
  shared: [{ id: 'S1', name: 'Pat’s', exit: {}, proxy: {} }],
}

let root: Root | undefined
async function render(what: MoveWhat) {
  const onMoved = vi.fn()
  if (root) await act(async () => root!.unmount())
  document.body.innerHTML = ''
  const container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () =>
    root!.render(<LocationMoveDialog location={OFFICE as any} what={what} onClose={vi.fn()} onMoved={onMoved} />)
  )
  return onMoved
}
const $ = (selector: string) => document.body.querySelector(selector) as HTMLElement | null
const targets = () => [...document.body.querySelectorAll('[data-to]')].map(button => button.getAttribute('data-to'))
const click = (element: Element | null) => act(async () => (element as HTMLElement).click())
const action = () => $('[data-action]') as HTMLButtonElement

beforeEach(() => {
  accountLocations.mockReset().mockResolvedValue(others)
  moveUsers.mockReset().mockResolvedValue({ users: 3, applied: false })
  moveEndpoints.mockReset().mockResolvedValue({
    addresses: [
      { endpoint: 'E1', kind: 'tcp', from: 'office-acme.r3proxy.com:30001', to: 'cloud-acme.r3proxy.com:30001' },
      { endpoint: 'E2', kind: 'https', from: 'https://pi-acme.r3proxy.com', to: 'https://pi-acme.r3proxy.com' },
    ],
    applied: false,
  })
})

describe('moving what a location holds', () => {
  it('its users: to another of its account’s with its exit on; how many said first, then moved', async () => {
    const onMoved = await render('users')
    expect(accountLocations).toHaveBeenCalledWith('ACCOUNT')
    expect($('[data-title]')?.textContent).toBe('Move the devices routing through Office')
    expect(targets()).toEqual(['L2'])
    expect(action().disabled).toBe(true)
    await click($('[data-to="L2"]'))
    expect(moveUsers).toHaveBeenCalledWith('L1', 'L2', false)
    expect($('[data-move-preview]')?.textContent).toBe('3 devices will route through Lab.')
    await click(action())
    expect(moveUsers).toHaveBeenLastCalledWith('L1', 'L2', true)
    expect(onMoved).toHaveBeenCalled()
  })

  it('its public addresses: to one with its proxy server on; each address before and after said first', async () => {
    await render('endpoints')
    expect(targets()).toEqual(['L3'])
    await click($('[data-to="L3"]'))
    expect(moveEndpoints).toHaveBeenCalledWith('L1', 'L3', false)
    expect($('[data-move-preview]')?.textContent).toBe(
      'cloud-acme.r3proxy.com:30001was office-acme.r3proxy.com:30001https://pi-acme.r3proxy.comkeeps its address'
    )
    expect($('[data-web-addresses]')?.textContent).toContain('made again on the other location at its next visit')
  })

  it('a move refused is said in graphql’s words, with nothing to confirm', async () => {
    moveUsers.mockResolvedValue({ reason: 'Lab’s exit has no device carrying it' })
    const onMoved = await render('users')
    await click($('[data-to="L2"]'))
    expect($('[data-notice]')?.textContent).toBe('Lab’s exit has no device carrying it')
    expect(action().disabled).toBe(true)
    expect(onMoved).not.toHaveBeenCalled()
  })

  it('none to move to, or the account’s locations not read: said', async () => {
    accountLocations.mockResolvedValue({ own: [others.own[0]], shared: [] })
    await render('users')
    expect($('[data-move-none]')?.textContent).toBe('You have no other location with its exit on.')
    accountLocations.mockResolvedValue('ERROR')
    await render('endpoints')
    expect($('[data-notice]')?.textContent).toBe('Couldn’t load your other locations. Try again.')
  })
})
