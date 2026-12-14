import { describe, it, expect } from 'vitest'
import {
  NAV_PAGES,
  NAV_SECTIONS,
  NavGates,
  NavPageId,
  navPageAt,
  navSectionAt,
  navSections,
  sectionLanding,
  sectionMatch,
  pageTitleShown,
} from './navSections'

const none: NavGates = {
  thisDevice: false,
  services: false,
  deviceSessions: false,
  publicAddresses: false,
  partner: false,
  connectAi: false,
  agent: false,
}

const shapes: Record<string, NavGates> = {
  'an empty account in a browser': { ...none, connectAi: true },
  'a fleet operator': {
    ...none,
    connectAi: true,
    services: true,
    deviceSessions: true,
    publicAddresses: true,
    agent: true,
  },
  'a partner': { ...none, connectAi: true, partner: true },
  'an app with This device': {
    ...none,
    connectAi: true,
    thisDevice: true,
    deviceSessions: true,
    publicAddresses: true,
  },
  'another brand, nothing extra': none,
}

/* What the flat sidebar (before sections) listed by the same gates, outside Remote UI: the pages to keep reachable,
   plus Public addresses, new with the sections. */
function oldSidebar(g: NavGates): NavPageId[] {
  const items: NavPageId[] = []
  if (g.thisDevice) items.push('thisDevice')
  items.push('connections', 'devices', 'networks')
  if (g.services) items.push('services')
  if (g.deviceSessions) items.push('locations')
  if (g.publicAddresses) items.push('publicAddresses')
  items.push('scripting', 'apps', 'products', 'organization')
  if (g.partner) items.push('partnerStats')
  items.push('logs')
  if (g.connectAi) items.push('connectAi')
  return items
}

/* A path on each page, as a direct link would open it. */
const LINKS: Record<NavPageId, string[]> = {
  thisDevice: ['/this-device'],
  devices: ['/devices', '/devices/select', '/devices/abc/details', '/devices/abc/svc/connect', '/devices/restore'],
  connections: ['/connections', '/connections/svc', '/connections/svc/session/other'],
  services: ['/services'],
  networks: ['/networks', '/networks/net', '/networks/add', '/networks/net/svc/lan'],
  locations: ['/locations', '/locations/new', '/locations/base', '/locations/l1'],
  publicAddresses: ['/public-addresses', '/public-addresses/new'],
  products: ['/products', '/products/select', '/products/add', '/products/p1/details'],
  scripting: ['/scripts', '/scripts/add', '/script/f1/latest/run', '/runs', '/runs/job/j1', '/files', '/file/f1'],
  apps: ['/apps', '/apps/build', '/apps/com.x.app'],
  organization: ['/organization', '/organization/members/u1', '/organization/roles', '/organization-empty'],
  logs: ['/logs'],
  partnerStats: ['/partner-stats', '/partner-stats/p1'],
  connectAi: ['/connect-ai'],
  agent: ['/agent', '/agent/chat'],
}

const pagesOf = (gates: NavGates) => navSections(gates).flatMap(section => section.pages)

describe('navSections', () => {
  it('puts every page in one section', () => {
    const all = NAV_SECTIONS.flatMap(section => section.pages)
    expect(new Set(all).size).toBe(all.length)
    expect([...all].sort()).toEqual((Object.keys(NAV_PAGES) as NavPageId[]).sort())
  })

  it('gives every page row its own icon, none repeating its section or another page', () => {
    const shown = NAV_SECTIONS.filter(section => section.pages.length > 1)
    const icons = [
      ...shown.map(section => section.icon),
      ...shown.flatMap(section => section.pages.map(id => NAV_PAGES[id].icon)),
    ]
    expect(new Set(icons).size).toBe(icons.length)
  })

  it('keeps the sidebar to six sections', () => {
    const everything = Object.fromEntries(Object.keys(none).map(key => [key, true])) as NavGates
    expect(navSections(everything).map(section => section.id)).toEqual([
      'thisDevice',
      'devices',
      'network',
      'fleet',
      'team',
      'ai',
    ])
  })

  for (const [name, gates] of Object.entries(shapes)) {
    it(`reaches every page the old sidebar listed, and nothing it hid: ${name}`, () => {
      const pages = pagesOf(gates).filter(page => page !== 'agent')
      expect([...pages].sort()).toEqual(oldSidebar(gates).sort())
    })

    it(`selects the right section and page from a direct link: ${name}`, () => {
      const sections = navSections(gates)
      for (const page of pagesOf(gates))
        for (const link of LINKS[page]) {
          expect(navPageAt(sections, link), link).toBe(page)
          const section = navSectionAt(sections, link)!
          expect(section.pages, link).toContain(page)
          expect(
            sectionMatch(section).some(match => link.startsWith(match)),
            link
          ).toBe(true)
        }
    })
  }

  it('hides each gated page where its gate is off, and a section with nothing left', () => {
    const pages = pagesOf(none)
    for (const page of [
      'thisDevice',
      'services',
      'locations',
      'publicAddresses',
      'partnerStats',
      'connectAi',
      'agent',
    ])
      expect(pages).not.toContain(page)
    expect(navSections(none).map(section => section.id)).toEqual(['devices', 'network', 'fleet', 'team'])
    expect(navSectionAt(navSections(none), '/locations')).toBeUndefined()
    expect(navSectionAt(navSections(none), '/partner-stats')).toBeUndefined()
  })

  it('keeps Logs, then Partner stats where the account has it, last in Fleet, and Organization to its one page', () => {
    const pages = (gates: NavGates, id: string) => navSections(gates).find(s => s.id === id)!.pages
    expect(pages(none, 'fleet')).toEqual(['products', 'scripting', 'apps', 'logs'])
    expect(pages({ ...none, partner: true }, 'fleet')).toEqual(['products', 'scripting', 'apps', 'logs', 'partnerStats'])
    expect(pages({ ...none, partner: true }, 'team')).toEqual(['organization'])
    expect(navSectionAt(navSections(none), '/logs')!.id).toBe('fleet')
    expect(navSections(none).find(s => s.id === 'team')!.label(((_: string, text: string) => text) as never)).toBe('Organization')
  })

  it('lists locations, then public addresses, pointing at /locations and /public-addresses', () => {
    const network = navSections({ ...none, deviceSessions: true, publicAddresses: true }).find(s => s.id === 'network')!
    expect(network.pages).toEqual(['networks', 'locations', 'publicAddresses'])
    expect(NAV_PAGES.locations.to).toBe('/locations')
    expect(NAV_PAGES.locations.label(((_: string, text: string) => text) as never)).toBe('Locations')
    expect(NAV_PAGES.publicAddresses.to).toBe('/public-addresses')
    expect(navPageAt([network], '/public-addresses/new')).toBe('publicAddresses')
    expect(navPageAt([network], '/locations/base')).toBe('locations')
    expect(navSections({ ...none, deviceSessions: true }).find(s => s.id === 'network')!.pages).toEqual([
      'networks',
      'locations',
    ])
  })

  it('lands each section on its first page, and Fleet on Scripts until the account has a product', () => {
    const sections = navSections(shapes['a fleet operator'])
    const landing = (id: string, products?: number) => sectionLanding(sections.find(s => s.id === id)!, { products })
    expect(landing('devices')).toBe('devices')
    expect(landing('network')).toBe('networks')
    expect(landing('team')).toBe('organization')
    expect(landing('ai')).toBe('connectAi')
    expect(landing('fleet', 0)).toBe('scripting')
    expect(landing('fleet', 2)).toBe('products')
    expect(sectionLanding(navSections({ ...none, agent: true }).find(s => s.id === 'ai')!, {})).toBe('agent')
  })

  it('returns a section to the page last used there, when it is still shown', () => {
    const sections = navSections(shapes['a fleet operator'])
    const section = (id: string) => sections.find(s => s.id === id)!
    expect(sectionLanding(section('devices'), {}, 'connections')).toBe('connections')
    expect(sectionLanding(section('fleet'), { products: 2 }, 'apps')).toBe('apps')
    expect(sectionLanding(section('devices'), {}, 'locations')).toBe('devices')
    expect(sectionLanding(section('network'), {}, 'partnerStats')).toBe('networks')
    expect(sectionLanding(section('team'), {}, 'logs')).toBe('organization')
    expect(
      sectionLanding(navSections({ ...none, connectAi: true, agent: true }).find(s => s.id === 'ai')!, {}, 'agent')
    ).toBe('agent')
  })

  it('finds no section for pages outside them', () => {
    const sections = navSections(shapes['a fleet operator'])
    for (const path of ['/settings', '/account', '/announcements', '/feedback', '/admin/users'])
      expect(navSectionAt(sections, path), path).toBeUndefined()
  })

  it('puts adding a device under Devices', () => {
    const sections = navSections(shapes['a fleet operator'])
    expect(navSectionAt(sections, '/add')?.id).toBe('devices')
    expect(navSectionAt(sections, '/add/linux')?.id).toBe('devices')
    expect(pageTitleShown('devices', '/add', 1)).toBe(false)
  })

  it('titles a list with its page, not an item', () => {
    expect(pageTitleShown('devices', '/devices', 1)).toBe(true)
    expect(pageTitleShown('devices', '/devices/select', 1)).toBe(true)
    expect(pageTitleShown('devices', '/devices/abc/details', 1)).toBe(false)
    expect(pageTitleShown('devices', '/devices/setup', 1)).toBe(false)
    expect(pageTitleShown('devices', '/devices/abc/details', 2)).toBe(false)
    expect(pageTitleShown('devices', '/devices/transfer', 2)).toBe(true)
    expect(pageTitleShown('networks', '/networks/net', 1)).toBe(false)
    expect(pageTitleShown('networks', '/networks/net', 2)).toBe(true)
    expect(pageTitleShown('locations', '/locations/new', 1)).toBe(false)
    expect(pageTitleShown('locations', '/locations/new', 2)).toBe(true)
    expect(pageTitleShown('products', '/products/p1/details', 2)).toBe(false)
    expect(pageTitleShown('products', '/products/p1/details', 3)).toBe(true)
    expect(pageTitleShown('products', '/products/add', 2)).toBe(true)
    expect(pageTitleShown('scripting', '/script/f1/latest/run', 2)).toBe(false)
    expect(pageTitleShown('scripting', '/script/f1/latest/run', 3)).toBe(true)
    expect(pageTitleShown('scripting', '/scripts/add', 2)).toBe(true)
    expect(pageTitleShown('scripting', '/runs/f1', 1)).toBe(true)
    expect(pageTitleShown('organization', '/organization-empty', 1)).toBe(true)
    expect(pageTitleShown('organization', '/organization/members', 2)).toBe(true)
  })
})
