import { describe, it, expect, vi, beforeEach } from 'vitest'

const { request, storeState } = vi.hoisted(() => ({ request: vi.fn(), storeState: { ui: {} } as any }))
vi.mock('../store', () => ({
  store: {
    getState: () => storeState,
    dispatch: { ui: { set: vi.fn(), deprecated: vi.fn() }, accounts: { lock: vi.fn() } },
  },
}))
vi.mock('./remoteit', () => ({ apiRequest: vi.fn((_method, _url, send) => send({ authorization: 'token' })) }))
vi.mock('../helpers/apiHelper', () => ({ getApiURL: () => 'https://api.test/graphql' }))
vi.mock('./Network', () => ({ default: { offline: vi.fn() } }))
vi.mock('axios', () => ({ default: { request } }))

import {
  deviceSessionInfo,
  deviceSessionName,
  readDeviceSessionName,
  readPublicProxy,
  requestDeviceSessionInfo,
  requestServiceSessionInfo,
  resetDeviceSessionInfo,
  subscribeDeviceSessionInfo,
} from './deviceSessionInfo'
import { EVERY_ACCOUNT, forgetAccounts } from '../models/accountScope'
import { OAUTH_ISSUER } from '../constants'

const settled = () =>
  new Promise<void>(resolve => {
    const stop = subscribeDeviceSessionInfo(() => {
      stop()
      resolve()
    })
  })

beforeEach(() => {
  resetDeviceSessionInfo()
  request.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('a service’s name, waited on', () => {
  const device = (services: object[]) => ({
    data: { data: { login: { device: [{ id: 'A', subnetName: 'a.on.remote.it', services }] } } },
  })
  const failure = { data: { errors: [{ message: 'Internal error' }] } }
  const S = { id: 'S', subnetName: 's.on.remote.it' }

  it('reads cold proxy policy even without a service name, sharing the name lookup', async () => {
    request.mockResolvedValue(device([{ ...S, subnetName: null, publicProxyEnabled: false }]))
    expect(await Promise.all([readPublicProxy('A', 'S'), readDeviceSessionName('A', 'S')])).toEqual([false, null])
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('distinguishes a failed policy read from an API without the field', async () => {
    request.mockResolvedValueOnce(failure)
    expect(await readPublicProxy('A', 'S')).toBeUndefined()
    request.mockResolvedValueOnce({ data: { errors: [{ message: 'Cannot query field "publicProxyEnabled" on type "Service".' }] } })
    request.mockResolvedValueOnce(device([S]))
    expect(await readPublicProxy('A', 'S')).toBe(true)
  })

  it('is read once, and kept', async () => {
    request.mockResolvedValue(device([S, { id: 'NONE', subnetName: null }]))
    expect(deviceSessionName('A', 'S')).toBeUndefined()
    expect(await Promise.all([readDeviceSessionName('A', 'S'), readDeviceSessionName('A', 'S')])).toEqual([
      S.subnetName,
      S.subnetName,
    ])
    expect(await readDeviceSessionName('A', 'NONE')).toBeNull()
    expect(deviceSessionName('A', 'S')).toBe(S.subnetName)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('is read again, once, for a service its device does not list, and not taken for none until it is answered', async () => {
    let again: (value: unknown) => void = () => {}
    request.mockResolvedValueOnce(device([])).mockReturnValueOnce(new Promise(resolve => (again = resolve)))
    const reading = readDeviceSessionName('A', 'NEW')
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2))
    expect(deviceSessionName('A', 'NEW')).toBeUndefined()
    again(device([{ id: 'NEW', subnetName: 'n' }]))
    expect(await reading).toBe('n')
    request.mockResolvedValue(device([{ id: 'NEW', subnetName: 'n' }]))
    expect(await readDeviceSessionName('A', 'GONE')).toBeNull()
    expect(await readDeviceSessionName('A', 'GONE')).toBeNull()
    expect(deviceSessionName('A', 'GONE')).toBeNull()
    expect(request).toHaveBeenCalledTimes(3)
  })

  it('is none of a device that is answered without: one not seen', async () => {
    request.mockResolvedValue({ data: { data: { login: { device: [] } } } })
    expect(await readDeviceSessionName('A', 'S')).toBeNull()
    expect(await readDeviceSessionName('A', 'S')).toBeNull()
    expect(request).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['an error', async () => failure],
    ['no answer', async () => Promise.reject(new Error('network'))],
  ])(
    'is not known where the read failed — %s —, and is read again by each that asks, not by itself',
    async (_what, how) => {
      request.mockImplementationOnce(how)
      requestDeviceSessionInfo('A')
      await settled()
      // Shown as none, and no row asks again; but not known to be none.
      expect(deviceSessionInfo('A')).toEqual({ subnetName: null, actsFor: null, agent: null })
      requestDeviceSessionInfo('A')
      await new Promise(resolve => setTimeout(resolve, 5))
      expect(request).toHaveBeenCalledTimes(1)
      expect(deviceSessionName('A', 'S')).toBeUndefined()
      request.mockImplementationOnce(how)
      expect(await readDeviceSessionName('A', 'S')).toBeUndefined()
      expect(request).toHaveBeenCalledTimes(2)
      request.mockResolvedValue(device([S]))
      expect(await readDeviceSessionName('A', 'S')).toBe(S.subnetName)
      expect(deviceSessionInfo('A')?.services).toEqual({ S: S.subnetName })
      expect(request).toHaveBeenCalledTimes(3)
    }
  )

  it('nor where the read for a service not listed failed; the names it has are kept', async () => {
    request.mockResolvedValueOnce(device([S])).mockResolvedValueOnce(failure)
    expect(await readDeviceSessionName('A', 'NEW')).toBeUndefined()
    expect(deviceSessionName('A', 'S')).toBe(S.subnetName)
    request.mockResolvedValue(device([S, { id: 'NEW', subnetName: 'n' }]))
    expect(await readDeviceSessionName('A', 'NEW')).toBe('n')
    expect(request).toHaveBeenCalledTimes(3)
  })

  it('is read anew by whoever asks next where a read never answers', async () => {
    const now = vi.spyOn(Date, 'now')
    request.mockReturnValueOnce(new Promise(() => {}))
    void readDeviceSessionName('A', 'S')
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1))
    void readDeviceSessionName('A', 'S')
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(request).toHaveBeenCalledTimes(1) // the one being read is waited on
    now.mockReturnValue(Date.now() + 5_000)
    request.mockResolvedValue(device([S]))
    expect(await readDeviceSessionName('A', 'S')).toBe(S.subnetName)
    expect(request).toHaveBeenCalledTimes(2)
    now.mockRestore()
  })

  it('is none, and never asked for again, from an API without device sessions', async () => {
    request.mockResolvedValue({ data: { errors: [{ message: 'Cannot query field "subnetName" on type "Device".' }] } })
    expect(await readDeviceSessionName('A', 'S')).toBeNull()
    expect(await readDeviceSessionName('B', 'S')).toBeNull()
    expect(request).toHaveBeenCalledTimes(1)
  })
})

describe('device session info', () => {
  it('reads every row that asks in the same moment in one query, and keeps them', async () => {
    request.mockResolvedValue({
      data: {
        data: {
          login: {
            device: [
              {
                id: 'A',
                subnetName: 'kitchen-pi.acme.on.remote.it',
                actsFor: null,
                agent: { running: 'connectd-go 5.6.1.1', update: null },
              },
              {
                id: 'B',
                subnetName: 'laptop.acme.on.remote.it',
                actsFor: { email: 'ada@acme.test' },
                agent: null,
                services: [{ id: 'B-WEB', subnetName: 'web.laptop.acme.on.remote.it' }],
              },
            ],
          },
        },
      },
      headers: {},
    })
    const done = settled()
    requestDeviceSessionInfo('A')
    requestDeviceSessionInfo('B')
    requestDeviceSessionInfo('C')
    await done
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0][0].data.query).toContain('["A","B","C"]')
    expect(deviceSessionInfo('A')).toEqual({
      subnetName: 'kitchen-pi.acme.on.remote.it',
      actsFor: null,
      agent: { running: 'connectd-go 5.6.1.1', update: null },
      services: {},
      serviceNames: {},
    })
    expect(deviceSessionInfo('B')).toEqual({
      subnetName: 'laptop.acme.on.remote.it',
      actsFor: 'ada@acme.test',
      agent: null,
      services: { 'B-WEB': 'web.laptop.acme.on.remote.it' },
      serviceNames: { 'B-WEB': { own: false, port: null, ports: null, defaultLabel: null } },
    })
    expect(deviceSessionInfo('C')).toEqual({ subnetName: null, actsFor: null, agent: null }) // asked, not answered: none, and not asked again
    requestDeviceSessionInfo('A')
    requestDeviceSessionInfo('C')
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('an API without the field is asked once', async () => {
    request.mockResolvedValue({
      data: { errors: [{ message: 'Cannot query field "subnetName" on type "Device".' }] },
      headers: {},
    })
    const done = settled()
    requestDeviceSessionInfo('A')
    await done
    expect(deviceSessionInfo('A')).toEqual({ subnetName: null, actsFor: null, agent: null })
    requestDeviceSessionInfo('B')
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(request).toHaveBeenCalledTimes(1)
  })

  // presence-server docs/subnet-service-names.md: each service's own name and its port, where the API has them.
  it("reads each service's own name and port where the API has them, and again without them where it does not", async () => {
    request.mockResolvedValueOnce({
      data: {
        data: {
          login: {
            device: [
              {
                id: 'A',
                subnetName: 'pi-acme.on.remote.it',
                actsFor: null,
                agent: null,
                services: [
                  {
                    id: 'CONSOLE',
                    subnetName: 'piconsole-acme.on.remote.it',
                    subnetOwnName: true,
                    subnetPort: 22,
                    subnetPorts: ['22 → 2222', '2222'],
                    subnetDefaultLabel: 'piconsole',
                  },
                ],
              },
            ],
          },
        },
      },
      headers: {},
    })
    let done = settled()
    requestDeviceSessionInfo('A')
    await done
    expect(request.mock.calls[0][0].data.query).toContain(
      'services { id subnetName publicProxyEnabled subnetOwnName subnetPort subnetPorts subnetDefaultLabel }'
    )
    expect(deviceSessionInfo('A')?.serviceNames).toEqual({
      CONSOLE: { own: true, port: 22, ports: ['22 → 2222', '2222'], defaultLabel: 'piconsole' },
    })

    // An API with service names but not their ports: asked again without the ports alone.
    resetDeviceSessionInfo()
    request.mockReset()
    request.mockResolvedValueOnce({
      data: { errors: [{ message: 'Cannot query field "subnetPorts" on type "Service".' }] },
      headers: {},
    })
    request.mockResolvedValueOnce({
      data: {
        data: {
          login: {
            device: [
              {
                id: 'A',
                subnetName: null,
                actsFor: null,
                agent: null,
                services: [
                  { id: 'CONSOLE', subnetName: 'piconsole-acme.on.remote.it', subnetOwnName: true, subnetPort: 22 },
                ],
              },
            ],
          },
        },
      },
      headers: {},
    })
    done = settled()
    requestDeviceSessionInfo('A')
    await done
    expect(request.mock.calls[1][0].data.query).toContain('services { id subnetName publicProxyEnabled subnetOwnName subnetPort }')
    expect(deviceSessionInfo('A')?.serviceNames).toEqual({ CONSOLE: { own: true, port: 22 } })

    resetDeviceSessionInfo()
    request.mockReset()
    request.mockResolvedValueOnce({
      data: { errors: [{ message: 'Cannot query field "subnetOwnName" on type "Service".' }] },
      headers: {},
    })
    request.mockResolvedValueOnce({
      data: { data: { login: { device: [{ id: 'A', subnetName: null, actsFor: null, agent: null, services: [] }] } } },
      headers: {},
    })
    done = settled()
    requestDeviceSessionInfo('A')
    await done
    expect(request).toHaveBeenCalledTimes(2)
    expect(request.mock.calls[1][0].data.query).not.toContain('subnetOwnName')
    expect(deviceSessionInfo('A')?.serviceNames).toBeUndefined()
  })

  it('asks who upgrades each agent where the API has it, and again without it where it does not', async () => {
    request.mockResolvedValueOnce({
      data: { errors: [{ message: 'Cannot query field "howToUpdate" on type "DeviceAgent".' }] },
      headers: {},
    })
    request.mockResolvedValueOnce({
      data: {
        data: {
          login: {
            device: [
              { id: 'A', subnetName: null, actsFor: null, agent: { running: 'connectd-go 5.6.1.1', update: null } },
            ],
          },
        },
      },
      headers: {},
    })
    const done = settled()
    requestDeviceSessionInfo('A')
    await done
    expect(request).toHaveBeenCalledTimes(2)
    expect(request.mock.calls[0][0].data.query).toContain('updatedBy howToUpdate available')
    expect(request.mock.calls[1][0].data.query).not.toContain('howToUpdate')
    expect(deviceSessionInfo('A')?.agent?.running).toBe('connectd-go 5.6.1.1')
  })

  it('reads a device again for a service its answer does not list, keeping what it has meanwhile, once', async () => {
    const answer = (services: { id: string; subnetName: string | null }[]) => ({
      data: {
        data: {
          login: { device: [{ id: 'MAC', subnetName: 'mac.on.remote.it', actsFor: null, agent: null, services }] },
        },
      },
      headers: {},
    })
    request.mockResolvedValueOnce(answer([{ id: 'SSH', subnetName: 'ssh.mac.on.remote.it' }]))
    let done = settled()
    requestDeviceSessionInfo('MAC')
    await done

    requestServiceSessionInfo('MAC', 'SSH') // listed: nothing to read
    expect(request).toHaveBeenCalledTimes(1)

    request.mockResolvedValueOnce(
      answer([
        { id: 'SSH', subnetName: 'ssh.mac.on.remote.it' },
        { id: 'VNC', subnetName: 'vnc.mac.on.remote.it' },
      ])
    )
    done = settled()
    requestServiceSessionInfo('MAC', 'VNC')
    expect(deviceSessionInfo('MAC')?.services).toEqual({ SSH: 'ssh.mac.on.remote.it' }) // kept while it is read
    await done
    expect(request).toHaveBeenCalledTimes(2)
    expect(deviceSessionInfo('MAC')?.services).toEqual({
      SSH: 'ssh.mac.on.remote.it',
      VNC: 'vnc.mac.on.remote.it',
    })

    request.mockResolvedValueOnce(answer([{ id: 'SSH', subnetName: 'ssh.mac.on.remote.it' }]))
    done = settled()
    requestServiceSessionInfo('MAC', 'GONE')
    await done
    requestServiceSessionInfo('MAC', 'GONE') // still not listed: not asked again
    await new Promise(resolve => setTimeout(resolve))
    expect(request).toHaveBeenCalledTimes(3)
  })

  it('does not read a device not read yet for a service', () => {
    requestServiceSessionInfo('NEW', 'VNC')
    expect(request).not.toHaveBeenCalled()
  })
})

describe('an account forgotten (models/accountScope)', () => {
  const answer = (id: string, subnetName: string) => ({
    data: { data: { login: { device: [{ id, subnetName, services: [] }] } } },
  })
  const unseen = { data: { data: { login: { device: [] } } } }

  it('takes what was read of every device, and reads those again for what is reached now', async () => {
    request.mockResolvedValueOnce(answer('A', 'a.on.remote.it'))
    requestDeviceSessionInfo('A')
    await settled()
    expect(deviceSessionInfo('A')?.subnetName).toBe('a.on.remote.it')

    // A was only the forgotten account's: no longer seen.
    request.mockResolvedValueOnce(unseen)
    forgetAccounts(['ORG'])
    expect(deviceSessionInfo('A')).toBeUndefined()
    await settled()
    expect(deviceSessionInfo('A')?.subnetName).toBeNull()
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('drops a read out as it was forgotten, and answers its waiters with the read made after', async () => {
    let first: (value: unknown) => void = () => {}
    request.mockReturnValueOnce(new Promise(resolve => (first = resolve)))
    const waiting = readDeviceSessionName('A', 'S')
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1))
    request.mockResolvedValueOnce({
      data: {
        data: { login: { device: [{ id: 'A', subnetName: 'now', services: [{ id: 'S', subnetName: 's-now' }] }] } },
      },
    })
    forgetAccounts(['ORG'])
    first({
      data: {
        data: {
          login: { device: [{ id: 'A', subnetName: 'before', services: [{ id: 'S', subnetName: 's-before' }] }] },
        },
      },
    })
    expect(await waiting).toBe('s-now')
    expect(deviceSessionInfo('A')?.subnetName).toBe('now')
  })

  it('with every account forgotten (signed out), nothing is kept and nothing read again', async () => {
    request.mockResolvedValueOnce(answer('A', 'a.on.remote.it'))
    requestDeviceSessionInfo('A')
    await settled()
    forgetAccounts(EVERY_ACCOUNT)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(deviceSessionInfo('A')).toBeUndefined()
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('with every account forgotten, one asked for is not read, and one waited on is settled with none', async () => {
    let out: (value: unknown) => void = () => {}
    request.mockReturnValueOnce(new Promise(resolve => (out = resolve)))
    const waiting = readDeviceSessionName('A', 'S')
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1))
    requestDeviceSessionInfo('QUEUED')
    forgetAccounts(EVERY_ACCOUNT)
    expect(await waiting).toBeUndefined()
    out(answer('A', 'a'))
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(request).toHaveBeenCalledTimes(1)
    expect(deviceSessionInfo('A')).toBeUndefined()
    expect(deviceSessionInfo('QUEUED')).toBeUndefined()
  })
})

/* A device of an org whose sign-in rule this sign-in does not meet (services/accessNeeds): its read is refused. A
   refusal is no answer — nothing is kept of it — and once the org is let in (accounts.letIn forgets it), the device is
   read again, for whoever still shows it. */
describe('a read refused for an org’s sign-in rule', () => {
  const sso = {
    message: 'Acme requires its sign-in',
    path: ['login', 'device', 1],
    extensions: { code: 'SSO_REQUIRED', accountId: 'ORG', url: `${OAUTH_ISSUER}/upgrade?sid=s1` },
  }
  const refused = {
    data: { data: { login: { device: [{ id: 'OPEN', subnetName: 'open', services: [] }, null] } }, errors: [sso] },
  }
  const answer = { data: { data: { login: { device: [{ id: 'LOCKED', subnetName: 'locked', services: [] }] } } } }

  it('keeps nothing of the device refused, the rest of its batch answered', async () => {
    request.mockResolvedValueOnce(refused)
    requestDeviceSessionInfo('OPEN')
    requestDeviceSessionInfo('LOCKED')
    await settled()
    expect(deviceSessionInfo('OPEN')?.subnetName).toBe('open')
    expect(deviceSessionInfo('LOCKED')).toBeUndefined()
    expect(deviceSessionName('LOCKED', 'S')).toBeUndefined()
  })

  it('keeps nothing of a device left out of the answer as its org is locked, and reads it once let in', async () => {
    // Saved as a connection too: the devices of saved connections are kept by no account.
    storeState.devices = {
      ORG: { all: [{ id: 'LOCKED' }] },
      ME: { all: [{ id: 'OPEN' }] },
      connections: { all: [{ id: 'LOCKED' }] },
    }
    storeState.accounts = { locks: { ORG: { code: 'SSO_REQUIRED', accountId: 'ORG' } } }
    try {
      request.mockResolvedValueOnce({
        data: { data: { login: { device: [{ id: 'OPEN', subnetName: 'open', services: [] }] } } },
      })
      requestDeviceSessionInfo('OPEN')
      requestDeviceSessionInfo('LOCKED')
      await settled()
      expect(deviceSessionInfo('LOCKED')).toBeUndefined()
      storeState.accounts = { locks: {} }
      request.mockResolvedValueOnce(answer)
      forgetAccounts(['ORG'])
      await settled()
      expect(deviceSessionInfo('LOCKED')?.subnetName).toBe('locked')
    } finally {
      delete storeState.devices
      delete storeState.accounts
    }
  })

  it('keeps nothing of a device no account here lists, left out while an org is locked', async () => {
    storeState.devices = { ME: { all: [{ id: 'OPEN' }] }, connections: { all: [{ id: 'SAVED' }] } }
    storeState.accounts = { locks: { ORG: { code: 'SSO_REQUIRED', accountId: 'ORG' } } }
    try {
      request.mockResolvedValueOnce({
        data: { data: { login: { device: [{ id: 'OPEN', subnetName: 'open', services: [] }] } } },
      })
      requestDeviceSessionInfo('OPEN')
      requestDeviceSessionInfo('SAVED')
      await settled()
      expect(deviceSessionInfo('SAVED')).toBeUndefined()
    } finally {
      delete storeState.devices
      delete storeState.accounts
    }
  })

  it('reads the device again once the org is let in', async () => {
    request.mockResolvedValueOnce(refused)
    requestDeviceSessionInfo('OPEN')
    requestDeviceSessionInfo('LOCKED')
    await settled()
    request.mockResolvedValueOnce(answer)
    forgetAccounts(['ORG'])
    await settled()
    expect(request).toHaveBeenCalledTimes(2)
    expect(request.mock.calls[1][0].data.query).toContain('"LOCKED"')
    expect(deviceSessionInfo('LOCKED')?.subnetName).toBe('locked')
  })
})
