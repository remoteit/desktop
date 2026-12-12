import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi } from 'vitest'

// The dialog is its own test's (MemberActionDialog.test.tsx): here, what it was opened with, and its answer.
vi.mock('./MemberActionDialog', () => ({
  MemberActionDialog: ({ action, locationName, onDone }: any) => (
    <button data-dialog={action} data-location={locationName} onClick={() => onDone(null)} />
  ),
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_key: string, text: string) => text }) }))

import { MemberActions } from './MemberActions'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

async function render(props: any) {
  const container = document.createElement('div')
  const onDone = vi.fn()
  await act(async () =>
    createRoot(container).render(<MemberActions device={{ id: 'MAC', name: 'Mac' }} onDone={onDone} {...props} />)
  )
  const buttons = () => [...container.querySelectorAll<HTMLButtonElement>('[data-action]')]
  return { container, onDone, buttons, labels: () => buttons().map(button => button.textContent) }
}

describe('a member’s actions', () => {
  it('those that apply in its state, Stop now and Remove in the error colour', async () => {
    expect((await render({ member: { state: 'ACTIVE', joining: false } })).labels()).toEqual(['Pause', 'Remove'])
    const draining = await render({ member: { state: 'DRAINING', joining: false } })
    expect(draining.labels()).toEqual(['Resume', 'Stop now', 'Remove'])
    expect(draining.buttons()[1].className).toContain('Error')
    expect((await render({ member: { state: 'RETIRED', joining: true } })).labels()).toEqual(['Remove'])
    expect((await render({ member: { state: 'RETIRED', joining: true }, manualActivation: true })).labels()).toEqual([
      'Approve',
      'Remove',
    ])
  })

  it('each opens its dialog, which hands its answer on', async () => {
    const { container, buttons, onDone } = await render({
      member: { state: 'ACTIVE', joining: false },
      locationName: 'Office',
    })
    await act(async () => buttons()[0].click())
    const dialog = container.querySelector('[data-dialog]') as HTMLElement
    expect(dialog.getAttribute('data-dialog')).toBe('PAUSE')
    expect(dialog.getAttribute('data-location')).toBe('Office')
    await act(async () => dialog.click())
    expect(onDone).toHaveBeenCalledWith(null)
  })

  it('disabled, none can be taken', async () => {
    const { buttons } = await render({ member: { state: 'ACTIVE', joining: false }, disabled: true })
    expect(buttons().every(button => button.disabled)).toBe(true)
  })
})
