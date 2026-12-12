import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ListItemButton } from '@mui/material'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_key: string, text: string) => text }) }))

import { CarrierWhy } from './CarrierWhy'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const why = {
  reason: 'Can’t serve the exit: its administrator’s policy forbids exits on this machine',
  howTo: ['Turn on exits:', 'remoteit-device exit on'],
}
let container: HTMLDivElement
let root: Root
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})
const howTo = () => container.querySelector('[data-how-to]') as HTMLElement

describe('why a device cannot be used', () => {
  // As the picker shows it (components/RunDevicePicker.tsx): in a row that cannot be chosen, which takes no pointer.
  it('the way to allow it can be opened in a row that cannot be chosen: by pointer, and by keyboard', async () => {
    await act(async () =>
      root.render(
        <ListItemButton disabled data-row>
          <CarrierWhy why={why} />
        </ListItemButton>
      )
    )
    const row = container.querySelector('[data-row]') as HTMLElement
    expect(getComputedStyle(row).pointerEvents).toBe('none')
    expect(getComputedStyle(howTo()).pointerEvents).toBe('auto')
    // A button of its own, in the tab order though its row is not.
    expect(howTo().tagName).toBe('BUTTON')
    expect(howTo().tabIndex).toBe(0)
    expect(container.textContent).not.toContain('remoteit-device exit on')
    await act(async () => howTo().click())
    expect(container.textContent).toContain('remoteit-device exit on')
  })

  it('says only why where no way to allow it is known', async () => {
    await act(async () => root.render(<CarrierWhy why={{ reason: 'Offline.' }} />))
    expect(container.textContent).toBe('Offline.')
    expect(howTo()).toBeNull()
  })
})
