import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { openTerminal, asked } = vi.hoisted(() => ({
  openTerminal: vi.fn(),
  asked: { account: null as string | null, services: [] as string[] },
}))
// graphql's sshAccount: the person's own account on the service's device, or none.
vi.mock('../services/graphQL', () => ({
  graphQLBasicRequest: async (_query: string, variables: { serviceId: string }) => {
    asked.services.push(variables.serviceId)
    return { data: { data: { sshAccount: asked.account } } }
  },
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_key: string, text: string) => text }) }))
vi.mock('../helpers/terminalHelper', () => ({ openTerminal, inApp: () => false }))
vi.mock('../buttons/CopyIconButton', () => ({ CopyIconButton: ({ value }: any) => <span data-copy={value} /> }))
vi.mock('./Icon', () => ({ Icon: () => null }))

import { BrowserGatewayConnect } from './BrowserGatewayConnect'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const NAME = 'pi-acme.on.solo.remote.it'
let container: HTMLDivElement
let root: Root
beforeEach(() => {
  openTerminal.mockReset()
  asked.account = null
  asked.services = []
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
    expect(container.querySelector<HTMLElement>('[data-copy]')!.dataset.copy).toBe(NAME)
    await open()
    expect(openTerminal).toHaveBeenCalledExactlyOnceWith({ name: NAME, port: 2222, title: 'Console', service: 'S1' })
  })

  it('offers the ssh command of a service that signs people in by certificate, as their own account there', async () => {
    asked.account = 'r3-evan'
    await render(true)
    expect(container.querySelector<HTMLElement>('[data-copy]')!.dataset.copy).toBe(`ssh -p 2222 r3-evan@${NAME}`)
    expect(asked.services).toEqual(['S1'])
  })

  it('with no own account there, the command names no login; a service not by certificate is never asked', async () => {
    await render(true)
    expect(container.querySelector<HTMLElement>('[data-copy]')!.dataset.copy).toBe(`ssh -p 2222 ${NAME}`)
    asked.services = []
    await render(false)
    expect(asked.services).toEqual([])
  })
})
