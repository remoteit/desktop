import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { carries, push } = vi.hoisted(() => ({ carries: { value: false as boolean | undefined }, push: vi.fn() }))
vi.mock('react-router-dom', () => ({ useHistory: () => ({ push }) }))
vi.mock('../hooks/useDeviceCarries', () => ({ useDeviceCarries: () => carries.value }))
vi.mock('./DeviceSettingRow', () => ({ StateWord: ({ on }: any) => <span data-state={on ? 'on' : 'off'} /> }))
vi.mock('./ListItemSetting', () => ({
  ListItemSetting: ({ subLabel, button, onButtonClick, secondaryContent }: any) => (
    <div data-setting>
      {subLabel}
      {secondaryContent}
      {button && (
        <button data-open onClick={onButtonClick}>
          {button}
        </button>
      )}
    </div>
  ),
}))
vi.mock('./AddToLocationDialog', () => ({
  AddToLocationDialog: ({ device, onDone }: any) => (
    <button data-add-dialog={device.ownerId} onClick={() => onDone({}, { id: 'L1', name: 'Office' }, 'no exit')} />
  ),
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_key: string, text: string) => text }) }))

import { DeviceSharesConnection } from './DeviceSharesConnection'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const MAC = { id: 'MAC', name: 'Mac', permissions: ['VIEW', 'MANAGE'], shared: false, owner: { id: 'ACCOUNT' } } as any
const find = (selector: string) => document.body.querySelector(selector) as HTMLElement

async function render(device = MAC) {
  document.body.innerHTML = ''
  const container = document.createElement('div')
  document.body.appendChild(container)
  await act(async () => createRoot(container).render(<DeviceSharesConnection device={device} />))
  return container
}

beforeEach(() => push.mockReset())

describe('shares its connection', () => {
  it('a member: on, opening its Location tab', async () => {
    carries.value = true
    await render()
    expect(find('[data-state]').getAttribute('data-state')).toBe('on')
    expect(document.body.textContent).toContain('This device serves a location.')
    await act(async () => find('[data-open]').click())
    expect(push).toHaveBeenCalledWith('/devices/MAC/location')
  })

  it('not one: Add to a location, then its tab, a role refused handed on', async () => {
    carries.value = false
    await render()
    expect(find('[data-state]').getAttribute('data-state')).toBe('off')
    await act(async () => find('[data-add-to-location]').click())
    expect(find('[data-add-dialog]').getAttribute('data-add-dialog')).toBe('ACCOUNT')
    await act(async () => find('[data-add-dialog]').click())
    expect(push).toHaveBeenCalledWith('/devices/MAC/location', { warning: 'no exit' })
  })

  it('nothing to add for one who doesn’t manage it, nothing at all while unknown or virtual', async () => {
    carries.value = false
    await render({ ...MAC, permissions: ['VIEW'] })
    expect(find('[data-add-to-location]')).toBeNull()
    carries.value = undefined
    expect((await render()).textContent).toBe('')
    carries.value = true
    expect((await render({ ...MAC, virtual: true })).textContent).toBe('')
  })
})
