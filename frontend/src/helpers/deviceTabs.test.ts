import { describe, it, expect } from 'vitest'
import { deviceTabs, legacyTarget, tabLabel, LEGACY_PAGES } from './deviceTabs'

const MANAGER = { virtual: false, permissions: ['VIEW', 'MANAGE'] as IPermission[] }
const VIEWER = { virtual: false, permissions: ['VIEW', 'CONNECT'] as IPermission[] }
const VIRTUAL = { virtual: true, permissions: ['VIEW', 'MANAGE'] as IPermission[] }

describe('deviceTabs', () => {
  it('an ordinary device: five tabs, no Location', () => {
    expect(deviceTabs(MANAGER, false)).toEqual(['overview', 'services', 'sharing', 'settings', 'activity'])
  })

  it('Location only on a device that serves a location', () => {
    expect(deviceTabs(MANAGER, true)).toEqual(['overview', 'services', 'sharing', 'settings', 'activity', 'location'])
    expect(deviceTabs(MANAGER, undefined)).not.toContain('location')
  })

  it('a virtual device never shows Location', () => {
    expect(deviceTabs(VIRTUAL, true)).toEqual(['overview', 'services', 'sharing', 'settings', 'activity'])
  })

  it('Apps, after Services, wherever devices run apps, for a viewer as for a manager', () => {
    expect(deviceTabs(MANAGER, false, true)).toEqual([
      'overview',
      'services',
      'apps',
      'sharing',
      'settings',
      'activity',
    ])
    expect(deviceTabs(VIEWER, true, true)).toEqual(['overview', 'services', 'apps', 'settings', 'activity', 'location'])
    expect(deviceTabs(MANAGER, false, false)).not.toContain('apps')
    expect(deviceTabs(MANAGER, false, undefined)).not.toContain('apps')
  })

  it('a virtual device never shows Apps', () => {
    expect(deviceTabs(VIRTUAL, false, true)).not.toContain('apps')
  })

  it('Sharing only for someone who manages the device', () => {
    expect(deviceTabs(VIEWER, false)).toEqual(['overview', 'services', 'settings', 'activity'])
  })

  it('the tab is labelled Location', () => {
    expect(tabLabel(((_key: string, text: string) => text) as any, 'location')).toBe('Location')
  })
})

describe('legacyTarget', () => {
  it('sends each old address to its tab and section', () => {
    expect(legacyTarget('details', false)).toBe('overview')
    expect(legacyTarget('edit', false)).toBe('settings')
    expect(legacyTarget('users', false)).toBe('sharing')
    expect(legacyTarget('logs', false)).toBe('activity')
    expect(legacyTarget('agent', false)).toBe('settings/agent')
  })

  it('runs and the Exit tab land on Location', () => {
    for (const carries of [true, false, undefined]) {
      expect(legacyTarget('runs', carries)).toBe('location')
      expect(legacyTarget('exit', carries)).toBe('location')
      expect(legacyTarget('exit', carries, 'runs')).toBe('location')
    }
  })

  it('exit flows go to Location on a member, to Activity elsewhere, and wait while it is not known', () => {
    for (const [page, section] of [
      ['exit-flows', undefined],
      ['exit', 'flows'],
    ] as const) {
      expect(legacyTarget(page, true, section)).toBe('location/flows')
      expect(legacyTarget(page, false, section)).toBe('activity/flows')
      expect(legacyTarget(page, undefined, section)).toBeUndefined()
    }
    expect(legacyTarget('edit', undefined)).toBe('settings')
  })

  it('every old address has a target', () => {
    for (const page of LEGACY_PAGES) expect(legacyTarget(page, false)).toBeTruthy()
  })
})
