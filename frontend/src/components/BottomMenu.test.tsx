import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const flags = vi.hoisted(() => ({
  thisDevice: false,
  deviceSessions: true,
  chat: false,
  chatOpen: false,
  products: 0,
  pathname: '/devices',
  sectionPage: {} as Record<string, string>,
}))
const push = vi.hoisted(() => vi.fn())
const toggle = vi.hoisted(() => vi.fn())
const set = vi.hoisted(() => vi.fn())

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, text?: unknown) => (typeof text === 'string' ? text : key) }),
}))
vi.mock('react-redux', () => ({
  useSelector: (select: (s: any) => any) =>
    select({ ui: { layout: { hideSidebar: true, showBottomMenu: true }, sectionPage: flags.sectionPage } }),
  useDispatch: () => ({ feedback: { reset: vi.fn() }, ui: { set } }),
}))
vi.mock('react-router-dom', async importOriginal => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useHistory: () => ({ push, location: { pathname: flags.pathname } }),
  useLocation: () => ({ pathname: flags.pathname }),
}))
vi.mock('@common/brand/config', () => ({ default: { name: 'remoteit' } }))
vi.mock('../services/browser', () => ({ default: { isElectron: false } }))
vi.mock('../helpers/uiHelper', () => ({ isRemoteUI: () => false }))
vi.mock('../hooks/useDeviceSessions', () => ({ useDeviceSessions: () => flags.deviceSessions }))
vi.mock('../hooks/useServiceShortcutsSupport', () => ({ useServiceShortcutsSupport: () => undefined }))
vi.mock('../hooks/useThisDevice', () => ({
  useThisDevice: () => (flags.thisDevice ? { id: 'me' } : null),
  useThisDevicePage: () => flags.thisDevice,
}))
vi.mock('../hooks/useChatEnabled', () => ({
  useChatEnabled: () => flags.chat,
  useChatToggle: () => ({
    show: flags.chat && flags.pathname.split('/')[1] !== 'agent',
    open: flags.chat && flags.chatOpen,
    toggle,
  }),
}))
vi.mock('../hooks/useCounts', () => ({ useCounts: () => ({ unreadAnnouncements: 0 }) }))
vi.mock('../models/partnerStats', () => ({ getHasPartner: () => false }))
vi.mock('../selectors/products', () => ({ getProductModel: () => ({ all: new Array(flags.products) }) }))
vi.mock('../selectors/organizations', () => ({ selectLimitsLookup: () => ({}) }))
vi.mock('../selectors/ui', () => ({ selectDefaultSelectedPage: () => ({}) }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('../helpers/dateHelper', () => ({ getLocale: () => 'en-US' }))

import { lightColors } from '../styling'
import { BottomMenu } from './BottomMenu'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const theme = createTheme({
  palette: Object.fromEntries(Object.entries(lightColors).map(([name, main]) => [name, { main }])) as any,
})
const layout = { mobile: true, insets: { bottom: 0 } } as ILayout

describe('BottomMenu', () => {
  let root: Root
  let container: HTMLDivElement

  const render = (set: Partial<typeof flags> = {}) => {
    Object.assign(flags, {
      thisDevice: false,
      deviceSessions: true,
      chat: false,
      chatOpen: false,
      products: 0,
      pathname: '/devices',
      sectionPage: {},
      ...set,
    })
    act(() =>
      root.render(
        <MemoryRouter>
          <ThemeProvider theme={theme}>
            <BottomMenu layout={layout} />
          </ThemeProvider>
        </MemoryRouter>
      )
    )
  }
  const actions = () => Array.from(container.querySelectorAll<HTMLButtonElement>('.MuiBottomNavigationAction-root'))
  const action = (label: string) => actions().find(button => button.textContent === label)!
  const selected = () => actions().find(button => button.classList.contains('Mui-selected'))?.textContent
  const sheet = () =>
    Array.from(document.querySelectorAll('.MuiDrawer-root .MuiListItemText-primary')).map(item => item.textContent)
  const row = (title: string) =>
    Array.from(document.querySelectorAll<HTMLElement>('.MuiDrawer-root .MuiListItemButton-root')).find(
      item => item.textContent === title
    )!

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    push.mockReset()
    toggle.mockReset()
    set.mockReset()
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('labels every tab: Devices, Network and More', () => {
    render()
    expect(actions().map(button => button.textContent)).toEqual(['Devices', 'Network', 'More'])
    expect(container.querySelector('.MuiBottomNavigationAction-iconOnly')).toBeNull()
  })

  it('starts with This device in an app', () => {
    render({ thisDevice: true })
    expect(actions().map(button => button.textContent)).toEqual(['This device', 'Devices', 'Network', 'More'])
  })

  it("selects the current page's section, and More for the rest", () => {
    render({ pathname: '/locations/l1' })
    expect(selected()).toBe('Network')
    render({ pathname: '/connections' })
    expect(selected()).toBe('Devices')
    render({ pathname: '/add' })
    expect(selected()).toBe('Devices')
    render({ pathname: '/scripts' })
    expect(selected()).toBe('More')
    render({ pathname: '/settings' })
    expect(selected()).toBe('More')
  })

  it('opens a section at its first page, or the page last used in it, and never a list of its pages', () => {
    render()
    act(() => action('Network').click())
    expect(push).toHaveBeenLastCalledWith('/networks')
    render({ sectionPage: { network: 'locations' } })
    act(() => action('Network').click())
    expect(push).toHaveBeenLastCalledWith('/locations')
    expect(set).not.toHaveBeenCalled()
  })

  it('goes back to the first page of the section you are in, and nowhere from that page', () => {
    render({ pathname: '/connections', sectionPage: { devices: 'connections' } })
    act(() => action('Devices').click())
    expect(push).toHaveBeenLastCalledWith('/devices')
    push.mockReset()
    render({ pathname: '/devices' })
    act(() => action('Devices').click())
    expect(push).not.toHaveBeenCalled()
  })

  it('opens a section with one page at that page, with no list', () => {
    render({ thisDevice: true })
    act(() => action('This device').click())
    expect(push).toHaveBeenCalledWith('/this-device')
    expect(set).not.toHaveBeenCalled()
  })

  it('lists the other sections and the footer under More', () => {
    render({ chat: true })
    act(() => action('More').click())
    expect(sheet()).toEqual(['Fleet', 'Organization', 'AI', 'Announcements', 'Support Forum', 'Settings'])
    expect(push).not.toHaveBeenCalled()
  })

  it("opens Fleet's pages in More, which stays open and goes nowhere until a page is picked", () => {
    render({ chat: true, chatOpen: true })
    act(() => action('More').click())
    expect(row('Fleet').getAttribute('aria-expanded')).toBe('false')
    act(() => row('Fleet').click())
    expect(row('Fleet').getAttribute('aria-expanded')).toBe('true')
    expect(sheet().slice(0, 6)).toEqual(['Fleet', 'Products', 'Scripts', 'Apps', 'Logs', 'Organization'])
    expect(push).not.toHaveBeenCalled()
    expect(toggle).not.toHaveBeenCalled()

    act(() => (document.querySelector('.MuiDrawer-root ul[aria-label="Fleet"]') as HTMLElement).click())
    expect(toggle).not.toHaveBeenCalled()

    expect(row('Scripts').getAttribute('href')).toBe('/scripts')
    act(() => row('Scripts').click())
    expect(toggle).toHaveBeenCalledTimes(1)
  })

  it('opens More with the group of the page you are on open, and its page marked', async () => {
    render({ pathname: '/scripts' })
    act(() => action('More').click())
    expect(row('Fleet').getAttribute('aria-expanded')).toBe('true')
    expect(row('Scripts').getAttribute('aria-current')).toBe('page')
    render({ pathname: '/connect-ai', chat: true })
    act(() => action('More').click())
    await act(() => new Promise(resolve => setTimeout(resolve, 100)))
    expect(row('Fleet').getAttribute('aria-expanded')).toBe('false')
    expect(row('AI').getAttribute('aria-expanded')).toBe('true')
    expect(row('Agent').getAttribute('href')).toBe('/agent')
  })

  it('opens AI from More at Connect AI when it has no other page', () => {
    render()
    act(() => action('More').click())
    act(() =>
      (Array.from(document.querySelectorAll('.MuiDrawer-root .MuiListItemButton-root'))[2] as HTMLElement).click()
    )
    expect(push).toHaveBeenCalledWith('/connect-ai')
    expect(set).not.toHaveBeenCalled()
  })

  it('closes an open chat when a tab is picked', () => {
    render({ chat: true, chatOpen: true })
    act(() => action('Network').click())
    expect(toggle).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledWith('/networks')
  })

  it('closes the chat standing aside for the Agent page when a tab is picked, so it does not return over the tab', () => {
    render({ chat: true, chatOpen: true, pathname: '/agent/chat' })
    act(() => action('Network').click())
    expect(toggle).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledWith('/networks')
  })

  it('closes an open chat when a section or a link is picked from More, as when a tab is', () => {
    render({ chat: true, chatOpen: true })
    act(() => action('More').click())
    expect(toggle).not.toHaveBeenCalled()
    act(() => row('Organization').click())
    expect(toggle).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledWith('/organization')

    act(() => action('More').click())
    const settings = Array.from(
      document.querySelectorAll<HTMLElement>('.MuiDrawer-root .MuiListItemText-primary')
    ).find(item => item.textContent === 'Settings')!
    act(() => settings.click())
    expect(toggle).toHaveBeenCalledTimes(2)
  })

  it('leaves a closed chat alone when a page is picked from More', () => {
    render({ chat: true })
    act(() => action('More').click())
    act(() => row('Organization').click())
    expect(toggle).not.toHaveBeenCalled()
  })
})
