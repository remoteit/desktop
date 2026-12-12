import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONNECTION } from '@common/constants'

// The question before a connection whose address anyone who has it can open, held by what connects it
// (models/connections connect) for whatever asked: a page, a row, a chip, a request on arrival.
const { ui, dispatch } = vi.hoisted(() => {
  const ui = { publicAddressAsked: undefined as { connection: IConnection; name: string } | undefined }
  return {
    ui,
    dispatch: {
      ui: { set: vi.fn((values: object) => void Object.assign(ui, values)) },
      connections: { connect: vi.fn() },
      networks: { join: vi.fn() },
    },
  }
})
vi.mock('react-redux', () => ({ useDispatch: () => dispatch, useSelector: (select: any) => select({ ui }) }))
vi.mock('react-i18next', async importOriginal => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({
    t: (_key: string, text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? ''),
  }),
}))
vi.mock('./Confirm', () => ({
  Confirm: ({ open, title, action, onConfirm, onDeny, children }: any) =>
    open ? (
      <div data-testid="confirm">
        <h2>{title}</h2>
        <p>{children}</p>
        <button data-testid="deny" onClick={onDeny} />
        <button data-testid="confirm-action" onClick={onConfirm}>
          {action}
        </button>
      </div>
    ) : null,
}))

import { PublicAddressConfirm } from './PublicAddressConfirm'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const connection: IConnection = { ...DEFAULT_CONNECTION, id: 'S1', typeID: 8, connectOnReady: true }
let container: HTMLDivElement
let root: Root
beforeEach(() => {
  vi.clearAllMocks()
  ui.publicAddressAsked = undefined
  dispatch.connections.connect.mockResolvedValue(undefined)
  container = document.createElement('div')
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
})
const render = () => act(async () => root.render(<PublicAddressConfirm />))
const click = (id: string) => act(async () => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click())

describe('a connection whose address anyone who has it can open', () => {
  it('nothing is asked until one is asked for', async () => {
    await render()
    expect(container.textContent).toBe('')
  })

  it('is asked about by name, and started on the yes: listed with its network, the question gone', async () => {
    ui.publicAddressAsked = { connection, name: 'Web' }
    await render()
    expect(container.querySelector('h2')!.textContent).toBe('Open to anyone with the address?')
    expect(container.querySelector('p')!.textContent).toBe(
      'Anyone who has the address can open Web until the connection ends.'
    )
    expect(container.querySelector('[data-testid="confirm-action"]')!.textContent).toBe('Create public address')
    expect(dispatch.connections.connect).not.toHaveBeenCalled()
    await click('confirm-action')
    expect(dispatch.connections.connect).toHaveBeenCalledExactlyOnceWith({ ...connection, asked: true })
    expect(dispatch.networks.join).toHaveBeenCalledExactlyOnceWith('S1')
    expect(ui.publicAddressAsked).toBeUndefined()
  })

  it('declined, nothing is started', async () => {
    ui.publicAddressAsked = { connection, name: 'Web' }
    await render()
    await click('deny')
    expect(ui.publicAddressAsked).toBeUndefined()
    expect(dispatch.connections.connect).not.toHaveBeenCalled()
    expect(dispatch.networks.join).not.toHaveBeenCalled()
  })

  it('one that did not start after all is not listed', async () => {
    dispatch.connections.connect.mockResolvedValue(false)
    ui.publicAddressAsked = { connection, name: 'Web' }
    await render()
    await click('confirm-action')
    expect(dispatch.networks.join).not.toHaveBeenCalled()
  })
})
