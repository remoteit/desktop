import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const redux = vi.hoisted(() => ({
  state: {
    applicationTypes: { all: [{ id: 8, name: 'HTTPS', port: 443, scheme: 'https', description: '' }] },
    backend: {},
    ui: {},
  } as any,
}))

vi.mock('react-redux', () => ({
  useSelector: (select: (s: any) => any) => select(redux.state),
  useDispatch: () => ({ ui: { set: vi.fn() } }),
}))
vi.mock('../services/browser', () => ({ default: {}, getLocalStorage: vi.fn(), setLocalStorage: vi.fn() }))
vi.mock('../hooks/useApplication', () => ({ useApplication: () => ({ urlForm: true, use: '' }) }))
vi.mock('./ServiceFormApplications', () => ({ ServiceFormApplications: () => null }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./LoadingMessage', () => ({ LoadingMessage: () => null }))

import '../store'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import { jssTheme } from '../styling/theme'
import { ServiceForm } from './ServiceForm'

const theme = createTheme(jssTheme(false))

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

describe('ServiceForm for a web service', () => {
  let root: Root
  let container: HTMLDivElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  const labels = (hostPort?: boolean) => {
    act(() =>
      root.render(
        <ThemeProvider theme={theme}>
          <ServiceForm
            adding
            compact
            editable
            thisDevice={false}
            hostPort={hostPort}
            onSubmit={vi.fn()}
            onCancel={vi.fn()}
          />
        </ThemeProvider>
      )
    )
    return [...container.querySelectorAll('label')].map(label => label.textContent?.replace(/\s*\*$/, ''))
  }

  it('asks for a Service URL', () => {
    expect(labels()).toEqual(expect.arrayContaining(['Service URL']))
    expect(labels()).not.toContain('Service Host')
  })

  it('asks for a host and port instead when the target cannot keep a URL path', () => {
    expect(labels(true)).toEqual(expect.arrayContaining(['Service Host', 'Service Port']))
    expect(labels(true)).not.toContain('Service URL')
  })
})

describe('ServiceForm when a save fails', () => {
  let root: Root
  let container: HTMLDivElement
  const service = {
    id: 's1',
    name: 'Web',
    typeID: 8,
    type: 'HTTPS',
    host: '10.0.0.1',
    port: 443,
    enabled: true,
    attributes: {},
  } as unknown as IService

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  const submitHost = async (saved: boolean) => {
    act(() =>
      root.render(
        <ThemeProvider theme={theme}>
          <ServiceForm
            service={service}
            compact
            editable
            hostPort
            thisDevice={false}
            onSubmit={async () => saved}
            onCancel={vi.fn()}
          />
        </ThemeProvider>
      )
    )
    const host = [...container.querySelectorAll('input')].find(input => input.value === '10.0.0.1')!
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    act(() => {
      setValue.call(host, '10.0.0.2')
      host.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    return container.querySelector<HTMLButtonElement>('button[type="submit"]')!
  }

  it('offers Save again', async () => {
    const button = await submitHost(false)
    expect(button.textContent).toBe('Save')
    expect(button.disabled).toBe(false)
  })

  it('shows Saved once it succeeds', async () => {
    const button = await submitHost(true)
    expect(button.textContent).toBe('Saved')
    expect(button.disabled).toBe(true)
  })
})
