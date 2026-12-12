import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const flags = vi.hoisted(() => ({
  remoteUI: false,
  thisDevice: false,
  deviceSessions: false,
  services: false,
  partner: false,
  chat: false,
  products: 0,
  pathname: '/devices',
  sectionPage: {} as Record<string, string>,
  active: 0,
}))
const push = vi.hoisted(() => vi.fn())
const pick = vi.hoisted(
  () =>
    <T extends object, K extends keyof T>(source: T, ...keys: K[]) =>
      Object.fromEntries(keys.map(key => [key, source[key]])) as Pick<T, K>
)

vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: () => 'A1' }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, text?: unknown) => (typeof text === 'string' ? text : key) }),
}))
vi.mock('react-redux', () => ({
  useSelector: (select: (s: any) => any) =>
    select({
      user: { reseller: null },
      ui: { layout: { insets: {}, hideSidebar: false }, sectionPage: flags.sectionPage },
    }),
  useDispatch: () => ({}),
}))
vi.mock('react-router-dom', async importOriginal => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useHistory: () => ({ push }),
  useLocation: () => ({ pathname: flags.pathname }),
}))
vi.mock('@mui/material', async importOriginal => {
  const real = await importOriginal<typeof import('@mui/material')>()
  return {
    ...pick(real, 'Collapse', 'useTheme', 'useMediaQuery'),
    Box: ({
      component: Tag = 'div',
      children,
      'aria-label': label,
      'aria-hidden': hidden,
    }: {
      component?: React.ElementType
      children?: React.ReactNode
      'aria-label'?: string
      'aria-hidden'?: boolean
    }) => (
      <Tag aria-label={label} aria-hidden={hidden}>
        {children}
      </Tag>
    ),
    List: ({ children }: { children?: React.ReactNode }) => <ul>{children}</ul>,
    Tooltip: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
    Chip: ({ label }: { label: string }) => <span data-chip={label} />,
    Divider: () => null,
    // A page is a link; a group's name is the real button, so its role, state and keys are the ones people get.
    ListItemButton: ({
      component,
      to,
      ...props
    }: {
      component?: React.ElementType
      children?: React.ReactNode
      to?: string
      onClick?: () => void
      selected?: boolean
      'aria-current'?: 'page'
    }) =>
      to ? (
        <a
          data-page
          data-to={to}
          data-selected={String(!!props.selected)}
          aria-current={props['aria-current']}
          onClick={props.onClick}
        >
          {props.children}
        </a>
      ) : (
        <real.ListItemButton {...props} />
      ),
    ListItemIcon: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
    ListItemText: ({ primary }: { primary: string }) => <span>{primary}</span>,
  }
})
vi.mock('./Icon', () => ({ Icon: ({ name }: { name: string }) => <i data-icon={name} /> }))
vi.mock('./ListItemLocation', () => ({
  ListItemLocation: ({
    title,
    to,
    match,
    onClick,
    children,
  }: {
    title: string
    to?: string
    match?: string | string[]
    onClick?: () => void
    children?: React.ReactNode
  }) => (
    <li
      data-nav={title}
      data-to={to}
      data-selected={String([match ?? to ?? []].flat().some(m => flags.pathname.startsWith(m)))}
      onClick={() => {
        onClick?.()
        if (to) push(to)
      }}
    >
      {children}
    </li>
  ),
}))
vi.mock('./ListItemLink', () => ({ ListItemLink: ({ title }: { title: string }) => <li data-nav={title}>{title}</li> }))
vi.mock('./UpgradeBanner', () => ({ UpgradeBanner: () => null }))
vi.mock('./ResellerLogo', () => ({ ResellerLogo: () => null }))
vi.mock('@common/brand/config', () => ({ default: { name: 'remoteit' } }))
vi.mock('../services/browser', () => ({ default: { isElectron: false } }))
vi.mock('../helpers/uiHelper', () => ({ isRemoteUI: () => flags.remoteUI }))
vi.mock('../hooks/useDeviceSessions', () => ({ useDeviceSessions: () => flags.deviceSessions }))
vi.mock('../hooks/useServiceShortcutsSupport', () => ({
  useServiceShortcutsSupport: () => ({ available: flags.services, namedAddress: false }),
}))
vi.mock('../hooks/useThisDevice', () => ({
  useThisDevice: () => (flags.thisDevice ? { id: 'me' } : null),
  useThisDevicePage: () => flags.thisDevice,
}))
vi.mock('../hooks/useChatEnabled', () => ({
  useChatEnabled: () => flags.chat,
}))
vi.mock('../hooks/useCounts', () => ({ useCounts: () => ({ devices: 12, networks: 0, active: flags.active }) }))
vi.mock('../models/partnerStats', () => ({ getHasPartner: () => flags.partner }))
vi.mock('../selectors/products', () => ({ getProductModel: () => ({ all: new Array(flags.products) }) }))
vi.mock('../selectors/organizations', () => ({ selectLimitsLookup: () => ({}) }))
vi.mock('../selectors/ui', () => ({ selectDefaultSelectedPage: () => ({}) }))
vi.mock('../helpers/dateHelper', () => ({ getLocale: () => 'en-US' }))
vi.mock('../styling', () => ({ spacing: { xxs: 1, xs: 2, sm: 4, md: 8, lg: 16 }, LIST_ITEM_ICON_WIDTH: 56 }))

import { SidebarNav } from './SidebarNav'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

describe('SidebarNav', () => {
  let root: Root
  let container: HTMLDivElement

  const name = (item: Element) => item.getAttribute('data-nav') ?? item.textContent
  const rows = () => [...container.querySelectorAll<HTMLElement>('[data-nav], [aria-expanded]')]
  const items = () => rows().map(name)
  const item = (title: string) => rows().find(row => name(row) === title)!
  const click = (title: string) => act(() => item(title).click())
  const key = (title: string, type: 'keydown' | 'keyup', key: string) =>
    act(() => void item(title).dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true })))
  const expanded = (title: string) => item(title).getAttribute('aria-expanded')
  const render = (set: Partial<typeof flags> = {}) => {
    Object.assign(flags, {
      remoteUI: false,
      thisDevice: false,
      deviceSessions: false,
      services: false,
      partner: false,
      chat: false,
      products: 0,
      pathname: '/devices',
      sectionPage: {},
      active: 0,
      ...set,
    })
    act(() => root.render(<SidebarNav />))
    act(() => vi.runAllTimers())
    act(() => vi.runAllTimers())
    return items()
  }

  beforeEach(() => {
    vi.useFakeTimers()
    push.mockClear()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const pages = () => [...container.querySelectorAll('[data-page]')].map(page => page.textContent)
  const page = (title: string) => [...container.querySelectorAll('[data-page]')].find(p => p.textContent === title)!

  it('lists the sections, then the footer', () => {
    expect(render({ pathname: '/settings' })).toEqual([
      'Devices',
      'Network',
      'Fleet',
      'Organization',
      'AI',
      'Announcements',
      'Support Forum',
      'Settings',
    ])
    expect(pages()).toEqual([])
  })

  it('opens only the section you are in, its pages beneath it', () => {
    render({ pathname: '/locations', deviceSessions: true })
    expect(pages()).toEqual(['All', 'Locations', 'Public addresses'])
    render({ pathname: '/scripts' })
    expect(pages()).toEqual(['Products', 'Scripts', 'Apps', 'Logs'])
    render({ pathname: '/logs', partner: true })
    expect(pages()).toEqual(['Products', 'Scripts', 'Apps', 'Logs', 'Partner stats'])
    render({ pathname: '/devices/abc/details', services: true })
    expect(pages()).toEqual(['All', 'Connections', 'Services'])
  })

  it("shows each page's icon, in a list named for the section, set off by rules hidden from assistive tech", () => {
    render({ pathname: '/locations', deviceSessions: true })
    const icons = () => [...container.querySelectorAll('[data-page] [data-icon]')].map(i => i.getAttribute('data-icon'))
    expect(icons()).toEqual(['rectangle-list', 'location-dot', 'globe'])
    const list = container.querySelector('ul[aria-label="Network"]')!
    expect(list.querySelectorAll(':scope > li > [data-page]')).toHaveLength(3)
    const rule = list.parentElement!.querySelector(':scope > [aria-hidden="true"]')!
    expect(rule.querySelector('svg')).not.toBeNull()
    expect(rule.querySelector('[data-page]')).toBeNull()
    render({ pathname: '/connect-ai' })
    expect(container.querySelector('[aria-hidden="true"]')).toBeNull()
    expect(container.querySelector('ul[aria-label]')).toBeNull()
  })

  it('does not indent the pages', () => {
    render({ pathname: '/locations', deviceSessions: true })
    const group = container.querySelector('ul[aria-label="Network"]')!.closest('li')!
    expect(group.parentElement).toBe(item('Network').parentElement)
    expect(group.previousElementSibling).toBe(item('Network'))
  })

  describe("a group's name", () => {
    it('is a button that says whether its pages are open, and names them when they are', () => {
      render({ pathname: '/locations', deviceSessions: true })
      expect(item('Network').getAttribute('role')).toBe('button')
      expect(item('Network').tabIndex).toBe(0)
      expect(expanded('Network')).toBe('true')
      expect(item('Network').getAttribute('aria-controls')).toBe(
        container.querySelector('ul[aria-label="Network"]')!.closest('li')!.id
      )
      expect(expanded('Devices')).toBe('false')
      expect(item('Devices').hasAttribute('aria-controls')).toBe(false)
      expect(expanded('Fleet')).toBe('false')
      expect(item('Organization').hasAttribute('aria-expanded')).toBe(false)
    })

    it('opens its pages and goes nowhere', () => {
      render({ pathname: '/settings', deviceSessions: true, sectionPage: { network: 'locations' } })
      expect(item('Network').hasAttribute('data-to')).toBe(false)
      click('Network')
      act(() => vi.runAllTimers())
      expect(expanded('Network')).toBe('true')
      expect(pages()).toEqual(['All', 'Locations', 'Public addresses'])
      expect(push).not.toHaveBeenCalled()
      expect(container.querySelector('[aria-current="page"]')).toBeNull()
    })

    it('closes its pages when they are open, and goes nowhere', () => {
      render({ pathname: '/locations/l1', deviceSessions: true, sectionPage: { network: 'locations' } })
      click('Network')
      expect(expanded('Network')).toBe('false')
      act(() => vi.runAllTimers())
      act(() => vi.runAllTimers())
      expect(pages()).toEqual([])
      expect(push).not.toHaveBeenCalled()
    })

    it('keeps one group open at a time, wherever you are', () => {
      render({ pathname: '/locations', deviceSessions: true })
      click('Fleet')
      expect(expanded('Fleet')).toBe('true')
      expect(expanded('Network')).toBe('false')
      act(() => vi.runAllTimers())
      act(() => vi.runAllTimers())
      expect(pages()).toEqual(['Products', 'Scripts', 'Apps', 'Logs'])
      click('Devices')
      expect(expanded('Devices')).toBe('true')
      expect(expanded('Fleet')).toBe('false')
      expect(push).not.toHaveBeenCalled()
    })

    it('marks the section you are in: bold while open, selected while closed', () => {
      const selected = (title: string) => item(title).classList.contains('Mui-selected')
      render({ pathname: '/locations', deviceSessions: true })
      expect(selected('Network')).toBe(false)
      click('Fleet')
      expect(selected('Network')).toBe(true)
      expect(selected('Fleet')).toBe(false)
      click('Network')
      expect(selected('Network')).toBe(false)
      expect(expanded('Network')).toBe('true')
    })

    it('opens and closes with Enter and Space', () => {
      render({ pathname: '/settings' })
      key('Fleet', 'keydown', 'Enter')
      expect(expanded('Fleet')).toBe('true')
      key('Fleet', 'keydown', ' ')
      expect(expanded('Fleet')).toBe('true')
      key('Fleet', 'keyup', ' ')
      expect(expanded('Fleet')).toBe('false')
      expect(push).not.toHaveBeenCalled()
    })

    it('follows you to the section of the page you go to', () => {
      render({ pathname: '/locations', deviceSessions: true })
      click('Devices')
      flags.pathname = '/scripts'
      act(() => root.render(<SidebarNav />))
      // Not before its pages are there: the name and the list change together, once the page has drawn.
      expect(expanded('Fleet')).toBe('false')
      act(() => vi.runAllTimers())
      expect(expanded('Fleet')).toBe('true')
      expect(document.getElementById(item('Fleet').getAttribute('aria-controls')!)).not.toBeNull()
      expect(expanded('Devices')).toBe('false')
      act(() => vi.runAllTimers())
      expect(pages()).toEqual(['Products', 'Scripts', 'Apps', 'Logs'])
    })

    it('stays as you left it between pages of the same section', () => {
      render({ pathname: '/locations', deviceSessions: true })
      click('Network')
      flags.pathname = '/public-addresses'
      act(() => root.render(<SidebarNav />))
      expect(expanded('Network')).toBe('false')
      expect(item('Network').classList.contains('Mui-selected')).toBe(true)
    })

    it('closes when you go to a page outside every group', () => {
      render({ pathname: '/locations', deviceSessions: true })
      click('Fleet')
      flags.pathname = '/settings'
      act(() => root.render(<SidebarNav />))
      act(() => vi.runAllTimers())
      expect(expanded('Fleet')).toBe('false')
      expect(expanded('Network')).toBe('false')
    })

    it('opens at a click that comes before it has followed you to its page, and stays open', () => {
      render({ pathname: '/locations', deviceSessions: true })
      flags.pathname = '/scripts'
      act(() => root.render(<SidebarNav />))
      click('Fleet')
      expect(expanded('Fleet')).toBe('true')
      act(() => vi.runAllTimers())
      act(() => vi.runAllTimers())
      expect(expanded('Fleet')).toBe('true')
      expect(pages()).toEqual(['Products', 'Scripts', 'Apps', 'Logs'])
    })

    it('opens the section you are in when a second page arrives in it', () => {
      render({ pathname: '/connect-ai' })
      expect(item('AI').hasAttribute('aria-expanded')).toBe(false)
      flags.chat = true
      act(() => root.render(<SidebarNav />))
      act(() => vi.runAllTimers())
      expect(expanded('AI')).toBe('true')
      expect(pages()).toEqual(['Connect AI', 'Agent'])
    })

    it('closes when you go from one page outside every group to another', () => {
      render({ pathname: '/settings' })
      click('Fleet')
      flags.pathname = '/organization'
      act(() => root.render(<SidebarNav />))
      act(() => vi.runAllTimers())
      expect(expanded('Fleet')).toBe('false')
      click('Fleet')
      flags.pathname = '/announcements'
      act(() => root.render(<SidebarNav />))
      act(() => vi.runAllTimers())
      expect(expanded('Fleet')).toBe('false')
    })

    it('shows its pages in the same moment it says they are open, and names the section you are in while closed', () => {
      render({ pathname: '/locations', deviceSessions: true })
      click('Fleet')
      expect(document.getElementById(item('Fleet').getAttribute('aria-controls')!)).not.toBeNull()
      expect(item('Network').getAttribute('aria-current')).toBe('true')
      expect(item('Fleet').hasAttribute('aria-current')).toBe(false)
      click('Network')
      expect(document.getElementById(item('Network').getAttribute('aria-controls')!)).not.toBeNull()
      expect(item('Network').hasAttribute('aria-current')).toBe(false)
    })
  })

  it('keeps Organization to its one page, whatever the account or its remembered page', () => {
    render({ pathname: '/organization', partner: true, sectionPage: { team: 'logs' } })
    expect(pages()).toEqual([])
    render({ pathname: '/scripts', partner: true, sectionPage: { team: 'logs' } })
    expect(item('Organization').getAttribute('data-to')).toBe('/organization')
    click('Organization')
    expect(push).toHaveBeenLastCalledWith('/organization')
  })

  it('opens no pages under a section with one page', () => {
    render({ pathname: '/connect-ai' })
    expect(pages()).toEqual([])
    render({ pathname: '/networks' })
    expect(pages()).toEqual([])
    render({ pathname: '/this-device', thisDevice: true })
    expect(pages()).toEqual([])
  })

  it('marks the current page, and not the open section', () => {
    const selected = () => [...container.querySelectorAll('[data-selected="true"]')].map(i => i.textContent)
    render({ pathname: '/locations/l1', deviceSessions: true })
    expect(page('Locations').getAttribute('aria-current')).toBe('page')
    expect(page('All').getAttribute('aria-current')).toBeNull()
    expect(selected()).toEqual(['Locations'])
    render({ pathname: '/add' })
    expect(page('All').getAttribute('aria-current')).toBe('page')
  })

  it('links each page to its address, and Connections shows how many are open', () => {
    render({ pathname: '/connections', active: 2 })
    expect(page('All').getAttribute('data-to')).toBe('/devices')
    expect(page('Connections').getAttribute('data-to')).toBe('/connections')
    expect(page('Connections').querySelector('[data-chip]')?.getAttribute('data-chip')).toBe('2')
  })

  it('links the Agent page to its address, and marks it there', () => {
    render({ pathname: '/connect-ai', chat: true })
    expect(pages()).toEqual(['Connect AI', 'Agent'])
    expect(page('Agent').getAttribute('data-to')).toBe('/agent')
    render({ pathname: '/agent/chat', chat: true })
    expect(page('Agent').getAttribute('aria-current')).toBe('page')
  })

  it('opens a section with one page at that page, whatever page was last used in a group', () => {
    render({ pathname: '/connections', sectionPage: { network: 'locations' } })
    expect(item('Network').getAttribute('data-to')).toBe('/networks')
    click('Network')
    expect(push).toHaveBeenLastCalledWith('/networks')
    render({ pathname: '/settings' })
    click('AI')
    expect(push).toHaveBeenLastCalledWith('/connect-ai')
  })

  describe('opening and closing', () => {
    const group = (label: string) => container.querySelector(`ul[aria-label="${label}"]`)?.closest('li')
    const show = (pathname: string) => {
      flags.pathname = pathname
      act(() => root.render(<SidebarNav />))
    }

    it('shows the open section without animating on first render', () => {
      render({ pathname: '/locations', deviceSessions: true })
      expect(group('Network')!.className).toContain('MuiCollapse-entered')
      expect(group('Network')!.style.transitionDuration).toBe('')
      expect(group('Network')!.hasAttribute('inert')).toBe(false)
    })

    it('closes the group you leave while the one you enter opens, then removes the closed one', () => {
      render({ pathname: '/locations', deviceSessions: true })
      show('/scripts')
      expect(group('Fleet')).toBeFalsy()
      act(() => vi.advanceTimersByTime(60))
      expect(group('Network')!.hasAttribute('inert')).toBe(true)
      expect(group('Network')!.style.transitionDuration).toBe('200ms')
      expect(group('Fleet')!.style.transitionDuration).toBe('200ms')
      expect(group('Fleet')!.hasAttribute('inert')).toBe(false)
      act(() => vi.runAllTimers())
      act(() => vi.runAllTimers())
      expect(group('Network')).toBeFalsy()
      expect(container.querySelector('ul[aria-label="Network"]')).toBeNull()
      expect(pages()).toEqual(['Products', 'Scripts', 'Apps', 'Logs'])
    })

    it('keeps the group still between pages of the same section', () => {
      render({ pathname: '/locations', deviceSessions: true })
      const before = group('Network')
      show('/public-addresses')
      expect(group('Network')).toBe(before)
      expect(before!.className).toContain('MuiCollapse-entered')
      expect(before!.style.transitionDuration).toBe('')
    })

    it('does not animate for people who ask for reduced motion', () => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
      }))
      render({ pathname: '/locations', deviceSessions: true })
      show('/scripts')
      expect(group('Fleet')!.style.transitionDuration).toBe('0ms')
      act(() => vi.runAllTimers())
      expect(group('Network')).toBeFalsy()
    })
  })

  it('puts This device first in an app', () => {
    expect(render({ thisDevice: true }).slice(0, 2)).toEqual(['This device', 'Devices'])
  })

  it('leads each section with one page to that page, and no group anywhere', () => {
    render({ pathname: '/settings', products: 1, sectionPage: { fleet: 'logs', devices: 'connections' } })
    expect(item('Network').getAttribute('data-to')).toBe('/networks')
    expect(item('Organization').getAttribute('data-to')).toBe('/organization')
    expect(item('AI').getAttribute('data-to')).toBe('/connect-ai')
    expect(item('Devices').hasAttribute('data-to')).toBe(false)
    expect(item('Fleet').hasAttribute('data-to')).toBe(false)
    render({ pathname: '/settings', deviceSessions: true, chat: true })
    expect(expanded('Network')).toBe('false')
    expect(expanded('AI')).toBe('false')
  })

  it('selects a section with one page, and the footer, as before', () => {
    const selected = () =>
      [...container.querySelectorAll('li[data-selected="true"]')].map(i => i.getAttribute('data-nav'))
    render({ pathname: '/connect-ai' })
    expect(selected()).toEqual(['AI'])
    render({ pathname: '/runs/job/j1' })
    expect(selected()).toEqual([])
    render({ pathname: '/settings' })
    expect(selected()).toEqual(['Settings'])
  })

  it('keeps the device count on Devices', () => {
    render()
    expect(item('Devices').querySelector('[data-chip]')?.getAttribute('data-chip')).toBe('12')
    expect(item('Network').querySelector('[data-chip]')).toBeNull()
  })

  it('keeps Remote UI to This Device and Logs', () => {
    expect(render({ remoteUI: true })).toEqual(['This Device', 'Logs'])
  })
})
