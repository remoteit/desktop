import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'
// No store here: no account is locked (hooks/useAccountLocked).
vi.mock('react-redux', async importOriginal => ({
  ...(await importOriginal<typeof import('react-redux')>()),
  useSelector: (select: any) => select({}),
}))

// The device agent page: a device whose package its admin holds or locks reads blocked, with the mechanism — not as
// a failed upgrade.
const { daemon, context } = vi.hoisted(() => ({
  daemon: vi.fn(),
  context: { device: { id: '80:00:00:00:00:00:00:01', permissions: ['MANAGE'], targetPlatform: 769 } },
}))
vi.mock('../store', () => ({}))
vi.mock('../services/post', () => ({ post: vi.fn() }))
vi.mock('../services/graphQL', () => ({}))
vi.mock('../services/graphQLDaemon', async importOriginal => ({
  ...(await importOriginal<object>()),
  graphQLDeviceDaemon: daemon,
  graphQLSetDeviceDaemon: vi.fn(),
}))
vi.mock('../services/Context', () => ({
  DeviceContext: React.createContext(context),
}))
vi.mock('../components/DeviceSettingRow', () => ({ DevicePolicyRow: () => null }))
vi.mock('../components/SelectSetting', () => ({ SelectSetting: () => null }))
vi.mock('../components/LoadingMessage', () => ({ LoadingMessage: () => <div>loading</div> }))
vi.mock('../components/Gutters', () => ({ Gutters: ({ children }: any) => <div>{children}</div> }))
vi.mock('../components/Notice', () => ({ Notice: ({ children }: any) => <div data-notice>{children}</div> }))
vi.mock('../hooks/useInterval', () => ({ useInterval: () => {} }))
vi.mock('../components/ListItemSetting', () => ({
  ListItemSetting: ({ icon, label, subLabel, button }: any) => (
    <div data-setting={icon}>
      <span data-label>{label}</span>
      <span data-sublabel>{subLabel}</span>
      {button && <span data-button>{button}</span>}
    </div>
  ),
}))
vi.mock('react-i18next', () => {
  const fill = (text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? '')
  return { useTranslation: () => ({ t: (_key: string, text: string, values?: any) => fill(text, values) }) }
})

import { DeviceAgentSection } from './DeviceAgentPage'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const DAEMON = {
  deviceId: '80:00:00:00:00:00:00:01',
  running: 'connectd-go 5.6.1',
  package: { version: '1.1.0.9' },
  target: { version: '1.1.0.10', rollback: false },
  update: null,
  channel: 'stable',
  hold: false,
}

async function render() {
  const el = document.createElement('div')
  document.body.appendChild(el)
  await act(async () => createRoot(el).render(<DeviceAgentSection />))
  await act(async () => {})
  return el
}

beforeEach(() => {
  document.body.innerHTML = ''
  context.device.targetPlatform = 769
})

describe('DeviceAgentPage', () => {
  it("a held device reads blocked, held by the device's admin, with the mechanism the device names", async () => {
    daemon.mockResolvedValue({ ...DAEMON, update: { version: '1.1.0.10', state: 'held', detail: 'apt-mark hold' } })
    const el = await render()
    const row = el.querySelector('[data-setting="lock"]')!
    expect(row.querySelector('[data-label]')!.textContent).toBe('Updates are paused on this device')
    expect(row.querySelector('[data-sublabel]')!.textContent).toBe('apt-mark hold')
    expect(el.querySelector('[data-setting="exclamation-triangle"]')).toBeNull()
  })

  it('a hold graphql reads from an older refusal is blocked too', async () => {
    daemon.mockResolvedValue({
      ...DAEMON,
      update: { version: '1.1.0.10', state: 'refused', detail: 'package is held' },
      updateState: 'held',
    })
    const el = await render()
    expect(el.querySelector('[data-setting="lock"] [data-sublabel]')!.textContent).toBe('package is held')
  })

  it('one line says the version and where its updates stand', async () => {
    daemon.mockResolvedValue({ ...DAEMON, target: { version: '1.1.0.9', rollback: false } })
    const row = (await render()).querySelector('[data-setting="microchip"]')!
    expect(row.querySelector('[data-label]')!.textContent).toBe('1.1.0.9')
    expect(row.querySelector('[data-sublabel]')!.textContent).toBe('Up to date')
  })

  it('opens its details when an update is waiting, and keeps them shut when up to date', async () => {
    daemon.mockResolvedValue({ ...DAEMON, update: { version: '1.1.0.10', state: 'pending' } })
    const button = async () => (await render()).querySelector('[data-setting="microchip"] [data-button]')!.textContent
    expect(await button()).toBe('Hide details')
    document.body.innerHTML = ''
    daemon.mockResolvedValue({ ...DAEMON, target: { version: '1.1.0.9', rollback: false } })
    expect(await button()).toBe('Details')
  })

  it('a failed update says so on its one line', async () => {
    daemon.mockResolvedValue({ ...DAEMON, update: { version: '1.1.0.10', state: 'failed', detail: 'disk full' } })
    const row = (await render()).querySelector('[data-setting="microchip"]')!
    expect(row.querySelector('[data-sublabel]')!.textContent).toBe('Update to 1.1.0.10 failed')
  })

  it('a failed upgrade still reads failed', async () => {
    daemon.mockResolvedValue({ ...DAEMON, update: { version: '1.1.0.10', state: 'failed', detail: 'disk full' } })
    const el = await render()
    expect(el.querySelector('[data-setting="exclamation-triangle"]')).not.toBeNull()
    expect(el.querySelector('[data-setting="lock"]')).toBeNull()
  })

  it('an API without Control Link devices says so, in those words', async () => {
    daemon.mockResolvedValue('UNSUPPORTED')
    const el = await render()
    expect(el.querySelector('[data-notice]')!.textContent).toContain("This server can't show the agent.")
  })

  // A daemon with no package is updated by what carries it: connectd takes no release, and nothing here upgrades it.
  const PACKAGELESS = {
    ...DAEMON,
    running: 'connectd-go 5.6.1.20261113000137',
    package: null,
    target: null,
    distribution: 'none',
  }

  it("a browser's client updates with the portal: no target, no update, no Upgrades", async () => {
    context.device.targetPlatform = 1231
    daemon.mockResolvedValue(PACKAGELESS)
    const el = await render()
    const row = el.querySelector('[data-setting="browser"]')!
    expect(row.querySelector('[data-label]')!.textContent).toBe('Updates with the portal')
    expect(el.querySelector('[data-setting="bullseye-arrow"]')).toBeNull()
    expect(el.textContent).not.toContain('Pause updates')
    // What it runs is connectd's version: it has no package.
    expect(el.querySelector('[data-setting="microchip"] [data-label]')!.textContent).toBe('5.6.1.20261113000137')
  })

  it("another packageless daemon — a phone's app — is updated by what carries it", async () => {
    daemon.mockResolvedValue(PACKAGELESS)
    const el = await render()
    expect(el.querySelector('[data-setting="mobile"] [data-label]')!.textContent).toBe('Updated by the app it came with')
    expect(el.textContent).not.toContain('Pause updates')
  })

  it('a packaged daemon keeps its target and Upgrades', async () => {
    daemon.mockResolvedValue({ ...DAEMON, distribution: 'remoteit-device' })
    const el = await render()
    expect(el.querySelector('[data-setting="bullseye-arrow"]')).not.toBeNull()
    expect(el.textContent).toContain('Pause updates')
  })

  // Something other than our rollouts upgrades it: said who and how, neutral — never a failure, whatever it refused.
  it('a container reads updated by its container image, the release available, no red', async () => {
    daemon.mockResolvedValue({
      ...DAEMON,
      package: { version: '1.1.0.9', format: 'container' },
      update: {
        version: '1.1.0.10',
        state: 'held',
        detail: 'this device does not take updates (updates_control); updated by image',
      },
      updatedBy: 'image',
      howToUpdate: 'IMAGE',
      available: '1.1.0.10',
    })
    const el = await render()
    const row = el.querySelector('[data-setting="box"]')!
    expect(row.querySelector('[data-label]')!.textContent).toBe('Updated by its container image; 1.1.0.10 is available')
    expect(row.querySelector('[data-sublabel]')!.textContent).toContain('Pull the image again')
    expect(el.querySelector('[data-setting="exclamation-triangle"]')).toBeNull()
    expect(el.querySelector('[data-setting="lock"]')).toBeNull()
    expect(el.textContent).not.toContain('Pause updates')
  })

  it('an older daemon refusing as a container, on an API before howToUpdate: by its updatedBy, no red', async () => {
    daemon.mockResolvedValue({
      ...DAEMON,
      package: { version: '1.1.0.9', format: 'container' },
      update: { version: '1.1.0.10', state: 'refused', detail: 'this device does not take updates (updates_control)' },
      updatedBy: 'image',
    })
    const el = await render()
    expect(el.querySelector('[data-setting="box"] [data-label]')!.textContent).toBe('Updated by its container image')
    expect(el.querySelector('[data-setting="exclamation-triangle"]')).toBeNull()
  })

  it('Home Assistant, a phone and updates turned off say who', async () => {
    daemon.mockResolvedValue({ ...DAEMON, updatedBy: 'home-assistant', howToUpdate: 'HOME_ASSISTANT', available: null })
    expect((await render()).querySelector('[data-setting="house"] [data-label]')!.textContent).toBe(
      'Updated by Home Assistant'
    )
    document.body.innerHTML = ''
    daemon.mockResolvedValue({
      ...DAEMON,
      package: { version: '1.1.0.9', format: 'ios' },
      updatedBy: 'app-store',
      howToUpdate: 'APP_STORE',
    })
    expect((await render()).querySelector('[data-setting="mobile"] [data-label]')!.textContent).toBe(
      'Updated by the App Store'
    )
    document.body.innerHTML = ''
    daemon.mockResolvedValue({ ...DAEMON, updatedBy: 'policy', howToUpdate: 'POLICY' })
    const el = await render()
    expect(el.querySelector('[data-setting="toggle-off"] [data-label]')!.textContent).toBe(
      'Updates turned off on the device'
    )
    // Its admin's setting is the one to change: Upgrades stays.
    expect(el.textContent).toContain('Pause updates')
  })

  it("below its kind's minimum: a warning first, with why and how its own updater brings it up to date", async () => {
    daemon.mockResolvedValue({
      ...DAEMON,
      package: { version: '1.1.0.20261101000000', format: 'container' },
      updatedBy: 'image',
      howToUpdate: 'IMAGE',
      supported: {
        supported: false,
        minimum: '1.1.0.20261108160000',
        kind: 'image',
        message: 'Its sign-in was retired.',
      },
    })
    const el = await render()
    const notice = el.querySelector('[data-notice]')!
    expect(notice.textContent).toContain('Too old. Remote.It needs 1.1.0.20261108160000 or newer here')
    expect(notice.textContent).toContain('Its sign-in was retired. Pull the image again and recreate the container to update it')
  })

  it('at or above it, or with no minimum: no warning', async () => {
    daemon.mockResolvedValue({
      ...DAEMON,
      supported: { supported: true, minimum: '2026-11-01', kind: '*', message: null },
    })
    expect((await render()).querySelector('[data-notice]')).toBeNull()
    document.body.innerHTML = ''
    daemon.mockResolvedValue({ ...DAEMON, supported: null })
    expect((await render()).querySelector('[data-notice]')).toBeNull()
  })
})
