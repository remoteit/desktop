import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi } from 'vitest'

vi.mock('../services/browser', () => ({ default: {}, getLocalStorage: vi.fn(), setLocalStorage: vi.fn() }))

import '../store'
import { getAttribute } from './Attributes'

const target = (permissions: IPermission[], service: Partial<IService>) =>
  ['serviceHost', 'servicePort'].map(
    id => getAttribute(id).value({ device: { permissions } as IDevice, service: service as IService }) ?? null
  )

describe("a device service's target", () => {
  it('shows a manager the host and port', () => {
    expect(target(['VIEW', 'MANAGE'], { host: '192.168.1.50', port: 8080 })).toEqual(['192.168.1.50', 8080])
  })

  it('shows a manager a service with no host as targeting the device itself', () => {
    expect(target(['VIEW', 'MANAGE'], { port: 22 })).toEqual(['127.0.0.1', 22])
  })

  it('leaves out both for anyone else, rather than showing a withheld host as 127.0.0.1', () => {
    expect(target(['VIEW', 'CONNECT'], { host: undefined, port: 22 })).toEqual([null, null])
  })
})

describe("a virtual device's name", () => {
  it('says its gateway in a line that may sit inside a paragraph', () => {
    const name = getAttribute('deviceName').value({
      device: { id: 'V', virtual: true, state: 'active', hostedBy: { id: 'G', name: 'gateway' } } as unknown as IDevice,
    }) as React.ReactElement<{ secondary: React.ReactNode }>
    const line = renderToStaticMarkup(
      <MemoryRouter>
        <p>{name.props.secondary}</p>
      </MemoryRouter>
    )

    expect(line).toContain('gateway')
    expect(line).not.toContain('<div')
  })
})
