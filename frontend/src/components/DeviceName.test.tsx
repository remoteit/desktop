import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi } from 'vitest'

vi.mock('react-router-dom', () => ({ useLocation: () => ({ pathname: '/devices' }) }))
vi.mock('./Icon', () => ({ Icon: ({ name }: any) => <i data-icon={name} /> }))
vi.mock('./Title', () => ({ Title: ({ children }: any) => <span>{children}</span> }))
vi.mock('./ColorChip', () => ({ ColorChip: ({ label }: any) => <b>{label}</b> }))
// The tooltip's words, beside what it wraps.
vi.mock('@mui/material', () => ({
  Tooltip: ({ title, children }: any) => <span data-tip={title}>{children}</span>,
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, a: any, b?: any) =>
      (typeof a === 'string' ? a : a.defaultValue).replace(
        /{{(\w+)}}/g,
        (_: string, k: string) => b?.[k] ?? a?.[k] ?? ''
      ),
  }),
}))

import { DeviceName } from './DeviceName'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

async function render(element: React.ReactElement) {
  document.body.innerHTML = ''
  const container = document.createElement('div')
  document.body.appendChild(container)
  await act(async () => createRoot(container).render(element))
  return container
}

const device = (fields: Partial<IDevice> = {}) =>
  ({ id: 'LAPTOP', name: 'Laptop', license: 'LICENSED', owner: { email: 'o@example.com' }, ...fields } as IDevice)

// Protect on, as the list's query reads it (graphQLLocations routeAdaptor): the location routed through, by its id.
const OFFICE = { id: '1f7d3e8a-5c2b-4a69-8d0e-3b4c5d6e7f80', name: 'Office' }

describe('the device list’s Route through mark', () => {
  it('a shield on a device routing through a location, its name in the tooltip', async () => {
    const page = await render(<DeviceName device={device({ protectExit: OFFICE })} />)
    const mark = page.querySelector(`[data-protect="${OFFICE.id}"]`)
    expect(mark?.querySelector('[data-icon="shield"]')).not.toBeNull()
    expect(mark?.parentElement?.getAttribute('data-tip')).toBe('Routing through Office')
  })

  it('none while Route through is off, where the list did not read it, or on a service’s name', async () => {
    for (const protectExit of [null, undefined])
      expect((await render(<DeviceName device={device({ protectExit })} />)).querySelector('[data-protect]')).toBeNull()
    const service = { id: 'SVC', name: 'ssh' } as IService
    const page = await render(<DeviceName device={device({ protectExit: OFFICE })} service={service} />)
    expect(page.querySelector('[data-protect]')).toBeNull()
  })
})
