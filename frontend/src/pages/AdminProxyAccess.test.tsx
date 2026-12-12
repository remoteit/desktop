import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { locations } = vi.hoisted(() => ({ locations: vi.fn(async () => [] as any) }))
vi.mock('../services/adminRemoteitLocations', async importActual => ({
  ...(await importActual<typeof import('../services/adminRemoteitLocations')>()),
  remoteitLocations: locations,
}))
// The choice: each option a button that picks it.
vi.mock('../components/SelectSetting', () => ({
  SelectSetting: ({ label, value, values, onChange }: any) => (
    <div data-select={label} data-value={value}>
      {values.map((each: any) => (
        <button key={each.key} data-option={each.key} onClick={() => onChange(each.key)}>
          {each.name}
        </button>
      ))}
    </div>
  ),
}))
// The visits are the list's own test's (ProxyAccessList.test.tsx): here, whose it was asked for, and the names given.
vi.mock('../components/ProxyAccessList', () => ({
  ProxyAccessList: ({ scope, devices }: any) => (
    <div data-scope={JSON.stringify(scope)} data-devices={JSON.stringify(devices ?? null)} />
  ),
}))

import { AdminProxyAccess } from './AdminProxyAccess'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const find = (selector: string) => document.body.querySelector(selector) as HTMLElement
const scope = () => JSON.parse(find('[data-scope]').getAttribute('data-scope')!)
const devices = () => JSON.parse(find('[data-scope]').getAttribute('data-devices')!)

async function render() {
  document.body.innerHTML = ''
  const container = document.createElement('div')
  document.body.appendChild(container)
  await act(async () => createRoot(container).render(<AdminProxyAccess />))
  return container
}

const member = (id: string, name: string | null) => ({ device: { id, name } })

beforeEach(() => {
  locations.mockReset().mockResolvedValue([
    { id: 'L1', name: 'Portland', proxy: { host: 'pdx1a-r3.example.com' }, devices: [member('E1', 'e1')] },
    { id: 'L2', name: 'Frankfurt', proxy: null, devices: [member('E2', 'e2')] },
    { id: 'L3', name: 'Dublin', proxy: { host: 'dub1a-r3.example.com' }, devices: [member('E3', null)] },
  ])
})

describe('who visited Remote.It’s proxy servers', () => {
  it('all of them first, each visit saying the device that served it; locations without a proxy server left out', async () => {
    await render()
    expect([...document.body.querySelectorAll('[data-option]')].map(each => each.textContent)).toEqual([
      'The pool’s devices',
      'Portland',
      'Dublin',
      'e1 (Portland)',
      'E3 (Dublin)',
    ])
    expect(scope()).toEqual({ admin: true })
    expect(devices()).toEqual({ E1: 'e1', E3: 'E3' })
  })

  it('one location’s, whichever of its devices served them, each saying which', async () => {
    await render()
    await act(async () => find('[data-option="L1"]').click())
    expect(scope()).toEqual({ admin: true, location: 'L1' })
    expect(devices()).toEqual({ E1: 'e1', E3: 'E3' })
  })

  it('one device’s, with no device to say', async () => {
    await render()
    await act(async () => find('[data-option="device:E1"]').click())
    expect(scope()).toEqual({ admin: true, deviceId: 'E1' })
    expect(devices()).toBeNull()
  })

  it('all of them still where Remote.It’s locations could not be read', async () => {
    locations.mockResolvedValue('ERROR')
    await render()
    expect([...document.body.querySelectorAll('[data-option]')].map(each => each.textContent)).toEqual([
      'The pool’s devices',
    ])
    expect(scope()).toEqual({ admin: true })
  })
})
