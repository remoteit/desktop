import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi } from 'vitest'

const { item } = vi.hoisted(() => ({ item: vi.fn() }))
// The row is its own test's (MemberListItem.test.tsx): here, what a location's page gives it.
vi.mock('./MemberListItem', () => ({
  MemberListItem: (props: any) => {
    item(props)
    return null
  },
}))

import { CarrierRow } from './CarrierRow'
import { member } from '../test/locationMember'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const LOCATION = {
  id: 'L1',
  settings: { lan: false, manualActivation: false } as any,
  proxy: null,
  exit: { dormant: false } as any,
  manage: true,
}

describe('a member on its location’s page', () => {
  it('titled by the device, linked to it, its actions for whoever manages the location', async () => {
    const onChanged = vi.fn()
    await act(async () =>
      createRoot(document.createElement('div')).render(
        <CarrierRow
          member={member('MAC', { device: { id: 'MAC', name: null } })}
          location={LOCATION}
          onChanged={onChanged}
        />
      )
    )
    expect(item).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: 'MAC', to: '/devices/MAC', place: LOCATION, manage: true, onChanged })
    )
    await act(async () =>
      createRoot(document.createElement('div')).render(
        <CarrierRow member={member('MAC')} location={{ ...LOCATION, manage: false }} />
      )
    )
    expect(item).toHaveBeenLastCalledWith(expect.objectContaining({ manage: false }))
  })
})
