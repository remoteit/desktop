import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { DEFAULT_CONNECTION, DEFAULT_SERVICE } from '@common/constants'
import { getApplication } from '@common/applications'

// What the connect card offers for a service: its address here where an agent on this machine reaches it, else a
// terminal for SSH, its web address for a web service where it is opened at one, else a public address.
const { env, reach, port, create, listed, openTerminal, web, openWebAddress, recheck, uiSet, clearError } = vi.hoisted(
  () => ({
    env: { info: undefined as any, hasBackend: false, isNative: false, isIOSDeviceApp: false },
    web: { value: false as boolean | undefined | 'UNCHECKED', autoConnect: '', known: undefined as string | undefined },
    openWebAddress: vi.fn(),
    recheck: vi.fn(),
    uiSet: vi.fn(),
    clearError: vi.fn(),
    reach: { value: { checked: true } as any },
    port: { value: { offered: false, others: [], busy: false } as any },
    create: vi.fn(),
    listed: vi.fn(),
    openTerminal: vi.fn(),
  })
)

vi.mock('react-redux', () => ({
  useSelector: (select: (state: any) => any) => select({ ui: { autoConnect: web.autoConnect } }),
  useDispatch: () => ({ connections: { connect: vi.fn() }, networks: { join: vi.fn() }, ui: { set: uiSet } }),
}))
// Whether it is opened at its web address is services/webAddress's to say, of a web service alone.
vi.mock('../services/webAddress', () => ({ WEB_ADDRESS_WAIT_MS: 5_000 }))
vi.mock('../hooks/useWebAddress', async () => {
  const { useState } = await import('react')
  return {
    useWebTarget: (service?: IService) => service,
    useWebAddress: (service?: IService) => (service?.typeID === 8 || service?.typeID === 48 ? web.value : false),
    useKnownWebAddress: () => web.known,
    useRecheck: () => ({ checking: false, recheck }),
    useOpenWebAddress: (id: string) => {
      const [failed, setFailed] = useState<{ reason: string }>()
      const open = async () => {
        const result = await openWebAddress(id)
        setFailed(result === true ? undefined : result)
        return result
      }
      return { open, opening: false, failed }
    },
  }
})
vi.mock('react-i18next', async importOriginal => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({
    t: (_key: string, text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? ''),
  }),
}))
vi.mock('../models/applicationTypes', async importOriginal => ({
  ...(await importOriginal<object>()),
  isReverseProxy: (_: any, typeId?: number) => typeId === 8,
}))
vi.mock('../services/browser', () => ({ default: env, openServiceURL: vi.fn(), openInSystem: vi.fn() }))
vi.mock('../services/Controller', () => ({ emit: vi.fn() }))
vi.mock('../helpers/connectionHelper', () => ({ clearConnectionError: clearError, saveLaunchTokens: vi.fn() }))
vi.mock('../helpers/terminalHelper', () => ({ openTerminal, inApp: () => false }))
vi.mock('../hooks/useApplication', () => ({
  useApplication: (service?: IService, connection?: IConnection) => getApplication(service, connection),
}))
vi.mock('../hooks/useLocalSubnetName', () => ({
  useSubnetReach: () => reach.value,
  useLocalSignIn: () => null,
  useSubnetName: () => undefined,
}))
vi.mock('../hooks/useLocalPort', () => ({ useLocalPort: () => port.value }))
vi.mock('../hooks/useDeviceSessionInfo', () => ({ useDeviceSessionInfo: () => env.info }))
vi.mock('../hooks/useDeviceSessions', () => ({ useDeviceSessions: () => true, selectDeviceSessions: () => true }))
vi.mock('../hooks/useDeviceApps', () => ({ useServiceApp: () => ({}) }))
vi.mock('../services/graphQLDetectedScheme', () => ({
  defaultHttpOnName: (service?: IService) => service?.typeID === 8 && service.port === 80,
  graphQLDetectedSchemes: async () => ({}),
  redirectLoops: () => false,
}))
vi.mock('../services/graphQLProxy', () => ({
  ENDPOINT_FIELDS: '',
  graphQLServiceEndpoints: listed,
  graphQLCreateEndpoint: create,
}))
vi.mock('../services/graphQLDaemon', () => ({ UNSUPPORTED: 'UNSUPPORTED' }))
vi.mock('../components/LocalSignInNotice', () => ({ LocalSignInNotice: () => null }))
vi.mock('../services/localPorts', () => ({
  wantsHttps: () => false,
  listedWhose: () => '',
  localPortHost: () => '',
  localPortWebURL: () => '',
  namesResolve: async () => true,
  setNamesResolve: vi.fn(),
}))
vi.mock('../services/localSubnet', () => ({
  subnetAddress: (name: string, port?: number) => (port ? `${name}:${port}` : name),
  subnetWebPort: (port: number | undefined, defaultHttp?: boolean) => (port === 80 && defaultHttp ? 443 : port || 443),
  subnetWebURL: (name: string, port: number) => (port === 443 ? `https://${name}` : `https://${name}:${port}`),
}))
vi.mock('../components/GuideBubble', () => ({ GuideBubble: ({ children }: any) => <>{children}</> }))
vi.mock('../components/ConnectionErrorMessage', () => ({ ConnectionErrorMessage: () => null }))
vi.mock('../components/AppTerminal', () => ({ AppTerminalOption: () => null }))
vi.mock('../components/LocalPortsListed', () => ({ LocalPortsListed: () => null }))
vi.mock('../components/PromptModal', () => ({ PromptModal: () => null }))
vi.mock('../components/Icon', () => ({ Icon: () => null }))
vi.mock('../buttons/CopyIconButton', () => ({ CopyIconButton: () => null }))
vi.mock('../buttons/ErrorButton', () => ({ ErrorButton: () => null }))
vi.mock('../buttons/ComboButton', () => ({ ComboButton: () => <button data-testid="combo">Connect</button> }))
vi.mock('../components/Confirm', () => ({
  Confirm: ({ open, children }: any) => (open ? <div data-testid="confirm">{children}</div> : null),
}))

import { ServiceConnectButton } from './ServiceConnectButton'
import { DeviceContext } from '../services/Context'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const NAME = 'web-jamie.on.solo.remote.it'
const webService: IService = {
  ...DEFAULT_SERVICE,
  id: 'S1',
  deviceID: 'D1',
  name: 'Web',
  typeID: 8,
  port: 80,
  attributes: {},
}
const sshService: IService = { ...webService, id: 'S2', name: 'SSH', typeID: 28, port: 22 }
const device = { id: 'D1', permissions: ['CONNECT', 'MANAGE'], services: [webService, sshService] } as any

describe('ServiceConnectButton', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    env.info = undefined
    env.hasBackend = false
    reach.value = { name: NAME, checked: true }
    port.value = { offered: false, others: [], busy: false, open: vi.fn() }
    create.mockReset()
    openTerminal.mockReset().mockReturnValue(true)
    listed.mockReset()
    web.value = false
    web.autoConnect = ''
    web.known = undefined
    openWebAddress.mockReset().mockResolvedValue(true)
    recheck.mockReset()
    uiSet.mockReset()
    clearError.mockReset()
    vi.useRealTimers()
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  const render = async (
    service: IService,
    connection: Partial<IConnection> = {},
    permissions: IPermission[] = ['CONNECT']
  ) =>
    act(async () =>
      root.render(
        <DeviceContext.Provider
          value={
            {
              device,
              service,
              connection: { ...DEFAULT_CONNECTION, id: service.id, typeID: service.typeID, ...connection },
              instance: { permissions },
            } as any
          }
        >
          <ServiceConnectButton />
        </DeviceContext.Provider>
      )
    )
  const primary = () => container.querySelector('[data-testid="connect-primary"]')!
  const primaryLabel = () => primary().querySelector('button')?.textContent
  const more = () =>
    [...container.querySelectorAll('[data-testid="connect-more"] li')].map(row => row.textContent || '')
  const route = () => primary().getAttribute('data-route')
  const publicOffered = () =>
    route() === 'public' || more().some(row => row.includes('Connect through a public address'))
  const option = (text: string) =>
    [...container.querySelectorAll<HTMLElement>('[data-testid="connect-more"] [data-testid="launch"]')].find(row =>
      row.textContent?.includes(text)
    )

  it('the app with Access on: opens the web service by its address', async () => {
    reach.value = { name: NAME, checked: true, local: { name: NAME } }
    await render(webService)
    expect(primary().getAttribute('data-route')).toBe('address')
    expect(primaryLabel()).toBe('Open in browser')
    expect(primary().textContent).toContain('This computer reaches it by name')
    expect(more()[0]).toContain('Connect through a public address')
  })

  it.each([
    ['HTTPS on 443', { typeID: 8, port: 443 }, {}],
    ['plain HTTP on 80', { typeID: 8, port: 80 }, {}],
    ['a web service on another port', { typeID: 8, port: 8123 }, {}],
    ['a web service with a name of its own', { typeID: 8, port: 8123 }, { port: 443 }],
    ['a service that is not web', { typeID: 4, port: 5900 }, {}],
  ])('no agent here reaches %s: a public address, its address not shown, Access named', async (_, kind, more) => {
    reach.value = { ...reach.value, ...more }
    await render({ ...webService, ...kind })
    expect(primary().getAttribute('data-route')).toBe('public')
    expect(container.textContent).not.toContain(NAME)
    expect(container.querySelector('[data-testid="connect-no-agent"]')?.textContent).toBe(
      'If this computer has the Remote.It app and reaches devices by name, you can open this service directly, with no public address.'
    )
  })

  it('a browser and an ssh service: opens a terminal', async () => {
    await render(sshService)
    expect(primary().getAttribute('data-route')).toBe('terminal')
    expect(primaryLabel()).toBe('Open terminal')
    await act(async () => primary().querySelector('button')!.click())
    expect(openTerminal).toHaveBeenCalledExactlyOnceWith({ name: NAME, port: 22, title: 'SSH', service: 'S2' })
    expect(container.querySelector('[data-testid="connect-no-agent"]')).toBeNull()
    expect(more()[0]).toContain('Connect through a public address')
  })

  it('an ssh service: its terminal at its name’s port where it has one', async () => {
    reach.value = { name: NAME, checked: true, port: 2222 }
    await render(sshService)
    await act(async () => primary().querySelector('button')!.click())
    expect(openTerminal).toHaveBeenCalledWith(expect.objectContaining({ port: 2222 }))
  })

  it('an ssh service: a public address until its address is known, and with none', async () => {
    reach.value = { name: NAME, checked: false }
    await render(sshService)
    expect(primary().getAttribute('data-route')).toBe('checking')
    reach.value = { checked: true }
    await render(sshService)
    expect(primary().getAttribute('data-route')).toBe('public')
  })

  it('a connection started already leads, for ssh too', async () => {
    await render(sshService, { enabled: true })
    expect(primary().getAttribute('data-route')).toBe('public')
  })

  it.each([
    ['web', { typeID: 8, port: 443 }],
    ['web on another port', { typeID: 8, port: 8123 }],
    ['ssh', { typeID: 28, port: 22 }],
    ['any other', { typeID: 4, port: 5900 }],
  ])('an agent here reaches %s: its address leads, a public address one step away', async (_, kind) => {
    reach.value = { name: NAME, checked: true, local: { name: NAME } }
    await render({ ...webService, ...kind })
    expect(primary().getAttribute('data-route')).toBe('address')
    expect(primary().textContent).toContain(NAME)
    expect(more().some(row => row.includes('Connect through a public address'))).toBe(true)
  })

  it.each([false, true])('keeps private desktop controls with the proxy off (enabled: %s)', async enabled => {
    env.hasBackend = true
    env.info = { publicProxy: { S1: false }, subnetName: null }
    reach.value = { checked: false }
    web.value = true
    await render(webService, { public: false, enabled })
    expect(primary().querySelector('[data-testid="combo"]')).not.toBeNull()
    expect(primary().textContent).toContain('Starts a connection from this computer')
    expect(container.textContent).not.toContain('Open in browser')
  })

  it.each([false, true])('explains a disabled proxy only after name lookup settles (backend: %s)', async backend => {
    env.hasBackend = backend
    env.info = { publicProxy: { S1: false } }
    reach.value = { checked: false }
    await render(webService, { public: true })
    expect(primary().textContent).toContain('Finding the best way')
    env.info.subnetName = null
    await render(webService, { public: true })
    expect(primary().textContent).toContain('Public proxy is off')
    expect(container.querySelector('[data-testid="combo"]')).toBeNull()
  })

  it('does not wait forever for a missing service name on a named device', async () => {
    env.info = { publicProxy: { S1: false }, subnetName: NAME, services: { S1: null } }
    reach.value = { checked: false }
    await render(webService)
    expect(primary().textContent).toContain('Public proxy is off')
  })

  it('a computer that offers a local port and nothing better: the local port', async () => {
    env.hasBackend = true
    reach.value = { checked: true }
    port.value = { ...port.value, offered: true }
    await render(sshService)
    expect(primary().getAttribute('data-route')).toBe('localPort')
    expect(primaryLabel()).toBe('Connect')
    await act(async () => primary().querySelector('button')!.click())
    expect(port.value.open).toHaveBeenCalled()
    expect(more()[0]).toContain('Starts a connection from this computer')
  })

  it('nothing else: Connect, through a public address only the first device may use', async () => {
    reach.value = { checked: true }
    await render(sshService)
    expect(primary().getAttribute('data-route')).toBe('public')
    expect(primaryLabel()).toBe('Connect')
    expect(primary().textContent).toContain('Through a public address. Only the first device to connect can use it.')
    expect(container.querySelector('[data-testid="connect-more"]')).toBeNull()
  })

  it('a signed-in public address: one the person has is opened again, never one open to anyone made', async () => {
    listed.mockResolvedValue([
      { kind: 'https', access: 'public', url: 'https://open.example' },
      { kind: 'https', access: 'signed-in', url: 'https://mine.example' },
    ])
    const tab = { location: { href: '' }, close: vi.fn(), opener: {} }
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as any)
    await render(webService)
    await act(async () => primary().querySelector('button')!.click())
    expect(create).not.toHaveBeenCalled()
    expect(tab.location.href).toBe('https://mine.example')

    listed.mockResolvedValue([])
    create.mockResolvedValue({ data: { data: { createEndpoint: { url: 'https://new.example' } } } })
    await render({ ...webService, id: 'S3' })
    await act(async () => primary().querySelector('button')!.click())
    expect(create).toHaveBeenCalledWith('S3', { kind: 'https', access: 'signed-in', lifetime: 'temporary' })
    expect(tab.location.href).toBe('https://new.example')
    open.mockRestore()
  })

  it('a signed-in public address opened for one service is not shown, or copied, for the next gone to', async () => {
    const answer: { release?: (list: any) => void } = {}
    listed.mockResolvedValueOnce([{ kind: 'https', access: 'signed-in', url: 'https://mine.example' }])
    const tab = { location: { href: '' }, close: vi.fn(), opener: {} }
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as any)
    const address = () => container.querySelector('[data-testid="route-address"]')?.textContent
    await render(webService)
    await act(async () => primary().querySelector('button')!.click())
    expect(address()).toBe('https://mine.example')

    await render({ ...webService, id: 'S3' })
    expect(address()).toBeUndefined()

    // Nor one asked for there, answered after the next service is shown.
    listed.mockReturnValueOnce(new Promise(resolve => (answer.release = resolve)))
    await act(async () => primary().querySelector('button')!.click())
    await render({ ...webService, id: 'S4' })
    await act(async () => answer.release!([{ kind: 'https', access: 'signed-in', url: 'https://third.example' }]))
    expect(address()).toBeUndefined()
    open.mockRestore()
  })

  it('a signed-in public address being made for one service is made once, gone to another and back meanwhile', async () => {
    const answer: { release?: (made: any) => void } = {}
    listed.mockResolvedValue([])
    create.mockReturnValueOnce(new Promise(resolve => (answer.release = resolve)))
    const tab = { location: { href: '' }, close: vi.fn(), opener: {} }
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as any)
    await render(webService)
    await act(async () => primary().querySelector('button')!.click())
    expect(create).toHaveBeenCalledTimes(1)

    await render({ ...webService, id: 'S3' })
    await render(webService)
    await act(async () => primary().querySelector('button')!.click())
    expect(create).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledTimes(1)

    await act(async () => answer.release!({ data: { data: { createEndpoint: { url: 'https://made.example' } } } }))
    expect(tab.location.href).toBe('https://made.example')
    // The page come back to shows it.
    expect(container.querySelector('[data-testid="route-address"]')?.textContent).toBe('https://made.example')
    // Made: the next click opens it again.
    listed.mockResolvedValue([{ kind: 'https', access: 'signed-in', url: 'https://made.example' }])
    await act(async () => primary().querySelector('button')!.click())
    expect(create).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledTimes(2)
    open.mockRestore()
  })

  it('a public address made meanwhile is not shown on a page come back to without access to connect', async () => {
    const answer: { release?: (made: any) => void } = {}
    listed.mockResolvedValue([])
    create.mockReturnValueOnce(new Promise(resolve => (answer.release = resolve)))
    const open = vi.spyOn(window, 'open').mockReturnValue({ location: { href: '' }, close: vi.fn(), opener: {} } as any)
    await render(webService)
    await act(async () => primary().querySelector('button')!.click())
    await render({ ...webService, id: 'S3' })
    await render(webService, {}, [])
    await act(async () => answer.release!({ data: { data: { createEndpoint: { url: 'https://made.example' } } } }))
    expect(container.querySelector('[data-testid="route-address"]')).toBeNull()
    open.mockRestore()
  })

  describe('a web service opened at its web address', () => {
    beforeEach(() => {
      web.value = true
    })

    it.each([
      ['ScreenView', { typeID: 48, port: 8959 }, {}],
      ['HTTPS on 443', { typeID: 8, port: 443 }, {}],
      ['plain HTTP on 80', { typeID: 8, port: 80 }, {}],
      ['a web service on another port', { typeID: 8, port: 8123 }, {}],
      ['a web service with a name of its own', { typeID: 8, port: 8123 }, { port: 443 }],
    ])(
      'no agent here reaches %s: its web address leads, whatever its port, and no public address',
      async (_, kind, more) => {
        reach.value = { ...reach.value, ...more }
        await render({ ...webService, ...kind })
        expect(route()).toBe('webAddress')
        expect(primaryLabel()).toBe('Open in browser')
        expect(primary().textContent).toContain('Through its web address. You sign in with Remote.It.')
        expect(publicOffered()).toBe(false)
        expect(container.textContent).not.toContain(NAME)
        expect(container.querySelector('[data-testid="connect-no-agent"]')).toBeNull()
        expect(container.querySelector('[data-testid="connect-web-proxy"]')?.textContent).toBe(
          'Goes through Remote.It’s proxy, which can read the traffic. Use the Remote.It app for an end-to-end connection.'
        )
        await act(async () => primary().querySelector('button')!.click())
        expect(openWebAddress).toHaveBeenCalledExactlyOnceWith('S1')
        expect(create).not.toHaveBeenCalled()
      }
    )

    it('prefers local ScreenView and keeps the signed-in proxy available', async () => {
      reach.value = { name: NAME, checked: true, local: { name: NAME } }
      await render({ ...webService, typeID: 48, port: 8959, host: 'remoteit-app-remoteit-screenview' })
      expect(route()).toBe('address')
      expect(primary().textContent).toContain(NAME)
      expect(publicOffered()).toBe(false)
      await act(async () => option('Open at its web address')!.click())
      expect(openWebAddress).toHaveBeenCalledExactlyOnceWith('S1')
      expect(create).not.toHaveBeenCalled()
    })

    it('shows its address to copy once there is one', async () => {
      web.known = 'https://web-acme.solo.r3proxy.com'
      await render(webService)
      expect(primary().querySelector('[data-testid="route-address"]')?.textContent).toBe(
        'https://web-acme.solo.r3proxy.com'
      )
    })

    it('a web address that did not open says so in graphql’s words, its error left until one opens', async () => {
      openWebAddress.mockResolvedValueOnce({ reason: 'No proxy is in service' })
      await render(webService, { error: { message: 'left' } } as any)
      await act(async () => primary().querySelector('button')!.click())
      expect(primary().textContent).toContain('No proxy is in service')
      expect(clearError).not.toHaveBeenCalled()
      await act(async () => primary().querySelector('button')!.click())
      expect(clearError).toHaveBeenCalledOnce()
    })

    it('where it is not opened at one: a public address, as before', async () => {
      web.value = false
      await render(webService)
      expect(route()).toBe('public')
    })

    it('one that could not be checked: no public address, only that and trying again', async () => {
      web.value = 'UNCHECKED'
      for (const [where, shown] of [
        [{ checked: false }, 'webUnchecked'],
        [{ name: NAME, checked: false }, 'checking'],
        [{ name: NAME, checked: true }, 'webUnchecked'],
      ] as const) {
        reach.value = where
        await render(webService, { error: { message: 'left' } } as any)
        expect(route()).toBe(shown)
        expect(publicOffered()).toBe(false)
      }
      expect(primary().querySelector('[role="alert"]')?.textContent).toBe(
        'Could not check how this service opens, so it was not connected.'
      )
      await act(async () => primary().querySelector('button')!.click())
      expect(recheck).toHaveBeenCalledOnce()
      expect(clearError).not.toHaveBeenCalled()
      web.value = true
      await render(webService)
      expect(route()).toBe('webAddress')
      web.value = false
      await render(webService)
      expect(route()).toBe('public')
    })

    it('nor is one asked for on arrival at its page; one connected already is as it was', async () => {
      web.value = 'UNCHECKED'
      web.autoConnect = 'S1'
      await render(webService)
      expect(uiSet).toHaveBeenCalledWith({ autoConnect: undefined })
      await render(webService, { enabled: true })
      expect(route()).toBe('public')
    })

    it('waits while whether it is opened at one is not known', async () => {
      web.value = undefined
      await render(webService)
      expect(route()).toBe('checking')
      expect(publicOffered()).toBe(false)
      web.value = false
      await render(webService)
      expect(route()).toBe('public')
    })

    it('and while whether an agent here reaches it is, but not for good', async () => {
      vi.useFakeTimers()
      reach.value = { name: NAME, checked: false }
      await render(webService)
      expect(route()).toBe('checking')
      await act(async () => vi.advanceTimersByTime(4_999))
      expect(route()).toBe('checking')
      await act(async () => vi.advanceTimersByTime(1))
      expect(route()).toBe('webAddress')
      // Answered late: the agent here has it after all.
      reach.value = { name: NAME, checked: true, local: { name: NAME } }
      await render(webService)
      expect(route()).toBe('address')
    })

    it('does not wait on the gate for a service that is not web, nor where the gate is off', async () => {
      web.value = undefined
      await render({ ...webService, typeID: 4, port: 5900 })
      expect(route()).toBe('public')
      web.value = false
      await render(webService)
      expect(route()).toBe('public')
    })

    it('a connection started already leads', async () => {
      await render(webService, { enabled: true })
      expect(route()).toBe('public')
    })

    it('a connection asked for on arrival is not left for the next Connect button', async () => {
      web.autoConnect = 'OTHER'
      await render(webService)
      expect(uiSet).not.toHaveBeenCalled()
      web.autoConnect = 'S1'
      web.value = false
      await render({ ...webService, typeID: 4, port: 5900 })
      expect(uiSet).not.toHaveBeenCalled()
      web.value = true
      await render(webService)
      expect(uiSet).toHaveBeenCalledWith({ autoConnect: undefined })
    })

    describe('an agent here reaches it', () => {
      beforeEach(() => {
        reach.value = { name: NAME, checked: true, local: { name: NAME } }
      })

      it('its address leads, its web address one step away in place of a public address', async () => {
        await render({ ...webService, port: 8123 })
        expect(route()).toBe('address')
        expect(publicOffered()).toBe(false)
        await act(async () => option('Open at its web address')!.click())
        expect(openWebAddress).toHaveBeenCalledExactlyOnceWith('S1')
        expect(route()).toBe('address')
      })

      it('a web address that did not open is said on its row', async () => {
        openWebAddress.mockResolvedValue({ reason: 'No proxy is in service' })
        await render(webService)
        await act(async () => option('Open at its web address')!.click())
        expect(option('Open at its web address')!.textContent).toContain('No proxy is in service')
      })

      it('neither is offered until which it is is known', async () => {
        web.value = undefined
        await render(webService)
        expect(route()).toBe('address')
        expect(publicOffered()).toBe(false)
        expect(option('Open at its web address')).toBeUndefined()
      })

      it('one that could not be checked: that is said, and tried again; SSH is as it was', async () => {
        web.value = 'UNCHECKED'
        await render(webService)
        expect(route()).toBe('address')
        expect(publicOffered()).toBe(false)
        expect(option('Try again')).toBeDefined()
        await render(sshService)
        expect(publicOffered()).toBe(true)
      })

      it('an error left by the proxy is cleared', async () => {
        await render(webService, { error: { message: 'failed' } } as any)
        expect(clearError).toHaveBeenCalled()
      })

      it('a public address where it is not opened at one', async () => {
        web.value = false
        await render(webService)
        expect(publicOffered()).toBe(true)
        expect(option('Open at its web address')).toBeUndefined()
      })
    })
  })
})
