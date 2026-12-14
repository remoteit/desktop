import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { actions } = vi.hoisted(() => ({ actions: vi.fn() }))
vi.mock('react-i18next', () => {
  const fill = (text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? '')
  return {
    useTranslation: () => ({
      t: (_key: string, a: any, b?: any) =>
        typeof a === 'string' ? fill(a, b) : fill(a.count === 1 ? a.defaultValue_one : a.defaultValue_other, a),
    }),
  }
})
// Its actions are their own test's (MemberActions.test.tsx): here, what they were given.
vi.mock('./MemberActions', () => ({
  MemberActions: (props: any) => {
    actions(props)
    return <button data-actions onClick={() => props.onDone(null)} />
  },
}))
vi.mock('./Link', () => ({ Link: ({ to, children }: any) => <a href={to}>{children}</a> }))
vi.mock('./Icon', () => ({ Icon: () => null }))

import { MemberListItem } from './MemberListItem'
import { member } from '../test/locationMember'
import type { LocationMember } from '../services/graphQLLocations'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const PLACE = { settings: { manualActivation: false, lan: true }, proxy: { local: true }, exit: {} }

async function render(props: Partial<React.ComponentProps<typeof MemberListItem>> & { member: LocationMember }) {
  const container = document.createElement('div')
  await act(async () =>
    createRoot(container).render(<MemberListItem place={PLACE} title="Office" to="/locations/L1" {...props} />)
  )
  return container
}

beforeEach(() => actions.mockReset())

describe('a member in its location', () => {
  it('its title linked, its state, what it serves, its machine’s word and its local network', async () => {
    const c = await render({ member: member('MAC', { privateAddress: '192.168.1.5', lan: true }) })
    expect(c.querySelector('a[href="/locations/L1"]')!.textContent).toBe('Office')
    expect(c.querySelector('[data-member-state]')!.textContent).toBe('On')
    expect(c.textContent).toContain('Serves the proxy server and the exit')
    expect(c.textContent).toContain('Private address: 192.168.1.5')
    expect(c.querySelector('[data-lan]')!.getAttribute('data-lan')).toBe('open')
  })

  it('each role it can’t serve, why, with how to allow it where its machine forbids it', async () => {
    const c = await render({
      member: member('MAC', {
        serves: ['PROXY'],
        refusals: [{ role: 'EXIT', reason: 'its administrator’s policy forbids exits on this machine' }],
      }),
    })
    const why = c.querySelector('[data-refusal="EXIT"]')!
    expect(why.textContent).toContain('Can’t serve the exit: its administrator’s policy forbids exits on this machine')
    expect(why.querySelector('[data-how-to]')).not.toBeNull()
    expect(c.textContent).toContain('Serves the proxy server')
  })

  it('a joining one says what it waits for', async () => {
    const c = await render({
      member: member('MAC', {
        joining: true,
        checks: [{ name: 'nat', passed: false, pending: false, reason: 'behind a NAT that rewrites ports' }],
      }),
    })
    expect(c.querySelector('[data-member-state]')!.textContent).toBe('Not ready')
    expect(c.textContent).toContain('Its checks fail: behind a NAT that rewrites ports')
  })

  it('where its local network follows the location, says where it is set', async () => {
    const c = await render({ member: member('MAC', { lan: true }), lanSetOn: '/locations/L1' })
    expect(c.querySelector('[data-lan] a')!.getAttribute('href')).toBe('/locations/L1')
    const own = await render({
      member: member('MAC', { lan: false, lanReason: 'its machine closed it' }),
      lanSetOn: '/locations/L1',
    })
    expect(own.querySelector('[data-lan] a')).toBeNull()
  })

  it('its actions only for whoever manages it, with what they need', async () => {
    const onChanged = vi.fn()
    let c = await render({ member: member('MAC'), onChanged })
    expect(c.querySelector('[data-actions]')).toBeNull()
    c = await render({
      member: member('MAC', { device: { id: 'MAC', name: 'Office Mac' } }),
      place: { ...PLACE, settings: { manualActivation: true, lan: false } },
      manage: true,
      locationName: 'Office',
      onChanged,
    })
    expect(actions).toHaveBeenCalledWith(
      expect.objectContaining({
        device: { id: 'MAC', name: 'Office Mac' },
        manualActivation: true,
        locationName: 'Office',
      })
    )
    await act(async () => (c.querySelector('[data-actions]') as HTMLElement).click())
    expect(onChanged).toHaveBeenCalledWith(null)
  })
})
