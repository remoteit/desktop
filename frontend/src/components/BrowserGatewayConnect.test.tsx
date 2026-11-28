import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { openTerminal } = vi.hoisted(() => ({ openTerminal: vi.fn() }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_key: string, text: string) => text }) }))
vi.mock('../helpers/terminalHelper', () => ({ openTerminal }))
vi.mock('../buttons/IconButton', () => ({
  IconButton: ({ title, onClick }: any) => <button onClick={onClick}>{title}</button>,
}))
vi.mock('../buttons/CopyIconButton', () => ({ CopyIconButton: ({ value }: any) => <span data-copy={value} /> }))
vi.mock('./Icon', () => ({ Icon: () => null }))

import { BrowserGatewayConnect } from './BrowserGatewayConnect'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const NAME = 'pi-acme.on.solo.remote.it'
let container: HTMLDivElement
let root: Root
beforeEach(() => {
  openTerminal.mockReset()
  container = document.createElement('div')
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
})
const render = (byCertificate?: boolean) =>
  act(async () =>
    root.render(
      <BrowserGatewayConnect name={NAME} port={2222} title="Console" service="S1" byCertificate={byCertificate} />
    )
  )
const open = () => act(async () => container.querySelector('button')!.click())

describe('an SSH service’s terminal', () => {
  it('opens at its name and port, for its service', async () => {
    await render()
    expect(container.textContent).toContain(NAME)
    expect(container.querySelector('[data-copy]')).toBeNull()
    await open()
    expect(openTerminal).toHaveBeenCalledExactlyOnceWith({ name: NAME, port: 2222, title: 'Console', service: 'S1' })
  })

  it('offers the plain ssh command of a service that signs people in by certificate', async () => {
    await render(true)
    expect(container.querySelector<HTMLElement>('[data-copy]')!.dataset.copy).toBe(`ssh -p 2222 ${NAME}`)
  })
})
