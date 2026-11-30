import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, useHistory } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { ListItemLocation } from './ListItemLocation'

vi.mock('./Icon', () => ({ Icon: () => null }))

it('opens its page, and adds no history entry when that page is already open', async () => {
  let history: ReturnType<typeof useHistory> | undefined
  const Watch = () => {
    history = useHistory()
    return null
  }
  const onClick = vi.fn()
  const container = document.createElement('div')
  const root = createRoot(container)
  const previousActEnvironment = (globalThis as any).IS_REACT_ACT_ENVIRONMENT
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  try {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/devices']}>
          <Watch />
          <ListItemLocation title="Devices" to="/devices" onClick={onClick} />
          <ListItemLocation title="Networks" to="/networks" />
        </MemoryRouter>
      )
    })
    const [devices, networks] = container.querySelectorAll<HTMLElement>('.MuiListItemButton-root')
    await act(async () => devices.click())
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(history?.length).toBe(1)

    await act(async () => networks.click())
    expect(history?.length).toBe(2)
    expect(history?.location.pathname).toBe('/networks')
  } finally {
    await act(async () => root.unmount())
    ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = previousActEnvironment
  }
})
