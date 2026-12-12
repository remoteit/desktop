import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const flags = vi.hoisted(() => ({
  remoteUI: false,
  deviceSessions: true,
  pathname: '/locations',
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, text?: unknown) => (typeof text === 'string' ? text : key) }),
}))
vi.mock('react-redux', () => ({
  useSelector: (select: (s: any) => any) => select({ ui: { layout: { hideSidebar: true, showBottomMenu: true } } }),
  useDispatch: () => ({}),
}))
vi.mock('react-router-dom', async importOriginal => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useHistory: () => ({ push: vi.fn() }),
  useLocation: () => ({ pathname: flags.pathname }),
}))
vi.mock('@mui/material', () => ({
  Box: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Typography: ({ children }: { children?: React.ReactNode }) => <h1>{children}</h1>,
}))
vi.mock('./Title', () => ({ Title: ({ children }: { children?: React.ReactNode }) => <>{children}</> }))
vi.mock('@common/brand/config', () => ({ default: { name: 'remoteit' } }))
vi.mock('../services/browser', () => ({ default: { isElectron: false } }))
vi.mock('../helpers/uiHelper', () => ({ isRemoteUI: () => flags.remoteUI }))
vi.mock('../hooks/useDeviceSessions', () => ({ useDeviceSessions: () => flags.deviceSessions }))
vi.mock('../hooks/useServiceShortcutsSupport', () => ({ useServiceShortcutsSupport: () => undefined }))
vi.mock('../hooks/useThisDevice', () => ({ useThisDevice: () => null, useThisDevicePage: () => false }))
vi.mock('../hooks/useChatEnabled', () => ({ useChatEnabled: () => false }))
vi.mock('../models/partnerStats', () => ({ getHasPartner: () => false }))
vi.mock('../selectors/products', () => ({ getProductModel: () => ({ all: [], initialized: false }) }))
vi.mock('../selectors/ui', () => ({ selectDefaultSelectedPage: () => ({}) }))

import { PageTitle } from './PageTitle'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const defaults = { ...flags }

describe('the page title', () => {
  let root: Root
  let container: HTMLDivElement

  const render = (node: React.ReactNode, set: Partial<typeof flags> = {}) => {
    Object.assign(flags, defaults, set)
    act(() => root.render(<>{node}</>))
  }
  const title = () => container.querySelector('h1')?.textContent

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it("is the page's own name, not its section's", () => {
    render(<PageTitle />)
    expect(title()).toBe('Locations')
    render(<PageTitle />, { pathname: '/networks', deviceSessions: false })
    expect(title()).toBe('Networks')
    render(<PageTitle />, { pathname: '/connect-ai' })
    expect(title()).toBe('Connect AI')
    render(<PageTitle panels={2} />, { pathname: '/networks/n1' })
    expect(title()).toBe('Networks')
    render(<PageTitle />, { pathname: '/devices' })
    expect(title()).toBe('Devices')
  })

  it("is left to an item's own page, Remote UI and pages outside the sections", () => {
    render(<PageTitle />, { pathname: '/locations/new' })
    expect(title()).toBeUndefined()
    render(<PageTitle />, { pathname: '/logs', remoteUI: true })
    expect(title()).toBeUndefined()
    render(<PageTitle />, { pathname: '/settings' })
    expect(title()).toBeUndefined()
  })
})
