import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONNECTION, DEFAULT_SERVICE } from '@common/constants'

// The public route with its own Connect button, as the service page shows it, and what a connection asked for on
// arrival at the page does there. Whether a connection is asked about first is what connects it's to say
// (models/connections connect), for this button as for any other.
const { env, ui, asks, dispatch, listed, create } = vi.hoisted(() => {
  const ui = { autoConnect: undefined as string | undefined }
  return {
    env: { hasBackend: false, isNative: false, isPortal: true },
    ui,
    asks: { value: true },
    dispatch: {
      ui: { set: vi.fn((values: object) => void Object.assign(ui, values)) },
      connections: { connect: vi.fn(), disconnect: vi.fn(), onClose: vi.fn(), setConnectLink: vi.fn() },
      networks: { join: vi.fn() },
    },
    listed: vi.fn(),
    create: vi.fn(),
  }
})
vi.mock('react-redux', () => ({
  useDispatch: () => dispatch,
  useSelector: (select: any) => select({ ui }),
}))
vi.mock('react-router-dom', () => ({ useHistory: () => ({ push: vi.fn() }) }))
vi.mock('react-i18next', async importOriginal => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({
    t: (_key: string, text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? ''),
  }),
}))
vi.mock('../services/browser', () => ({ default: env, openServiceURL: vi.fn(), windowOpen: vi.fn() }))
vi.mock('../helpers/connectionHelper', () => ({
  connectionState: (_service?: IService, connection?: IConnection) =>
    connection?.enabled ? 'connected' : 'disconnected',
  newConnection: (service: IService) => ({ id: service.id, isNew: true }),
  launchDisabled: () => false,
  opensToAnyone: () => asks.value,
}))
vi.mock('./LicenseChip', () => ({ getLicenseChip: () => undefined }))
vi.mock('../hooks/useWebAddress', () => ({
  useWebTarget: (service?: IService) => service,
  useWebAddress: () => false,
  useOpenWebService: () => ({ opening: false, open: vi.fn() }),
}))
vi.mock('../services/graphQLProxy', () => ({ graphQLServiceEndpoints: listed, graphQLCreateEndpoint: create }))
vi.mock('../services/graphQLDaemon', () => ({ UNSUPPORTED: 'UNSUPPORTED' }))
vi.mock('../buttons/DynamicButton', () => ({
  DynamicButton: ({ title, onClick, disabled }: any) => (
    <button data-testid="connect" onClick={onClick} disabled={disabled}>
      {title}
    </button>
  ),
}))
vi.mock('../buttons/ErrorButton', () => ({ ErrorButton: () => null }))
vi.mock('../buttons/CopyIconButton', () => ({ CopyIconButton: () => null }))
vi.mock('./Notice', () => ({ Notice: () => null }))
vi.mock('./Icon', () => ({ Icon: () => null }))

import { PublicAddressConnect } from './PublicAddressConnect'
import { ConnectButton } from '../buttons/ConnectButton'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const service: IService = { ...DEFAULT_SERVICE, id: 'S1', deviceID: 'D1', name: 'Web', typeID: 8, attributes: {} }
const device = { id: 'D1' } as IDevice
const connection: IConnection = { ...DEFAULT_CONNECTION, id: 'S1', typeID: 8 }

let container: HTMLDivElement
let root: Root
let open: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(env, { hasBackend: false, isNative: false })
  ui.autoConnect = undefined
  asks.value = true
  dispatch.connections.connect.mockResolvedValue(undefined)
  open = vi.spyOn(window, 'open').mockReturnValue(null)
  container = document.createElement('div')
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  open.mockRestore()
})

type Props = React.ComponentProps<typeof PublicAddressConnect>
const render = (props: Partial<Props> = {}) =>
  act(async () =>
    root.render(
      <PublicAddressConnect
        variant="primary"
        device={device}
        service={service}
        connection={connection}
        permissions={['CONNECT']}
        reverseProxy
        signedInAddresses={false}
        {...props}
      />
    )
  )
const asked = { ...connection, connectOnReady: true }
const click = (id: string) => act(async () => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click())

describe('a web service whose address anyone could open', () => {
  it('asks for its connection on Connect, as any other does', async () => {
    await render()
    await click('connect')
    expect(dispatch.connections.connect).toHaveBeenCalledExactlyOnceWith(asked)
  })

  it('asked for on arrival, asks for it the same, once: the request is not dropped', async () => {
    ui.autoConnect = 'S1'
    await render()
    expect(ui.autoConnect).toBeUndefined()
    expect(dispatch.connections.connect).toHaveBeenCalledExactlyOnceWith(asked)
  })

  it('its row in the device’s list, beside the page, leaves the request to the page: asked for once', async () => {
    ui.autoConnect = 'S1'
    await act(async () =>
      root.render(
        <>
          <ConnectButton service={service} connection={connection} permissions={['CONNECT']} />
          <PublicAddressConnect
            variant="primary"
            device={device}
            service={service}
            connection={connection}
            permissions={['CONNECT']}
            reverseProxy
            signedInAddresses={false}
          />
        </>
      )
    )
    expect(dispatch.connections.connect).toHaveBeenCalledExactlyOnceWith(asked)
  })

  it('asks nothing on arrival of someone who may not connect: Connect is not theirs to click either', async () => {
    ui.autoConnect = 'S1'
    await render({ permissions: [] })
    expect(ui.autoConnect).toBeUndefined()
    expect(dispatch.connections.connect).not.toHaveBeenCalled()
  })

  it('asks nothing for another service’s request', async () => {
    ui.autoConnect = 'OTHER'
    await render()
    expect(ui.autoConnect).toBe('OTHER')
    expect(dispatch.connections.connect).not.toHaveBeenCalled()
  })
})

describe('a public address that is not asked about', () => {
  it.each([
    ['only the first device can use it: a service that is not web', { reverseProxy: false }, false],
    ['a connection from this computer', {}, true],
  ])('connects on arrival, as ever: %s', async (_what, props, hasBackend) => {
    env.hasBackend = hasBackend
    asks.value = false
    ui.autoConnect = 'S1'
    await render(props)
    expect(ui.autoConnect).toBeUndefined()
    expect(dispatch.connections.connect).toHaveBeenCalledExactlyOnceWith(asked)
    expect(dispatch.networks.join).toHaveBeenCalledExactlyOnceWith('S1')
  })
})

describe('a public address that asks visitors to sign in', () => {
  it('is not opened on arrival, a tab being a click’s to open; the request is not left for a later visit', async () => {
    ui.autoConnect = 'S1'
    await render({ signedInAddresses: true })
    expect(container.querySelector('[data-testid="launch"]')!.textContent).toBe('Open in browser')
    expect(ui.autoConnect).toBeUndefined()
    expect(open).not.toHaveBeenCalled()
    expect(listed).not.toHaveBeenCalled()
    expect(dispatch.connections.connect).not.toHaveBeenCalled()
  })

  it('a peer-to-peer service in a browser has no Connect either: its request is not left for a later visit', async () => {
    ui.autoConnect = 'S1'
    await render({ service: { ...service, attributes: { route: 'p2p' } }, reverseProxy: false })
    expect(container.querySelector('[data-testid="connect"]')!.textContent).toBe('Launch Desktop')
    expect(ui.autoConnect).toBeUndefined()
    expect(dispatch.connections.connect).not.toHaveBeenCalled()
  })

  it('leaves another service’s request alone', async () => {
    ui.autoConnect = 'OTHER'
    await render({ signedInAddresses: true })
    expect(dispatch.ui.set).not.toHaveBeenCalled()
  })
})
