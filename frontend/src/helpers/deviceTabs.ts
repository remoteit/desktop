import type { TFunction } from 'i18next'

export type DeviceTab = 'overview' | 'services' | 'apps' | 'sharing' | 'settings' | 'activity' | 'location'

export const DEVICE_TABS: DeviceTab[] = ['overview', 'services', 'apps', 'sharing', 'settings', 'activity', 'location']

export type SettingsSection = 'device' | 'access' | 'services' | 'agent' | 'advanced'
export type ActivitySection = 'log' | 'history' | 'flows'
export type LocationSection = 'member' | 'flows'

type TabDevice = Pick<IDevice, 'virtual' | 'permissions'>

// apps: whether devices here run apps at all (device sessions). Apps then shows on every device that can run them,
// whatever it has and whoever looks: its page says what there is.
export function deviceTabs(device: TabDevice, carries?: boolean, apps?: boolean): DeviceTab[] {
  return DEVICE_TABS.filter(tab => {
    if (tab === 'apps') return !device.virtual && !!apps
    if (tab === 'sharing') return device.permissions.includes('MANAGE')
    if (tab === 'location') return !device.virtual && !!carries
    return true
  })
}

export function tabLabel(t: TFunction, tab: DeviceTab): string {
  switch (tab) {
    case 'overview':
      return t('deviceTabs.overview', 'Overview')
    case 'services':
      return t('deviceTabs.services', 'Services')
    case 'apps':
      return t('deviceTabs.apps', 'Apps')
    case 'sharing':
      return t('deviceTabs.sharing', 'Sharing')
    case 'settings':
      return t('deviceTabs.settings', 'Settings')
    case 'activity':
      return t('deviceTabs.activity', 'Activity')
    case 'location':
      return t('deviceTabs.location', 'Location')
  }
}

// Addresses from before the tabs, and the Exit tab the Location tab replaces.
export const LEGACY_PAGES = ['details', 'edit', 'users', 'logs', 'agent', 'runs', 'exit-flows', 'exit'] as const
export type LegacyPage = (typeof LEGACY_PAGES)[number]

// Where an old address lands: its tab, and the section on it. Exit flows, as a page or as the Exit tab's flows section,
// land with the device's location where it serves one, else on Activity (the Location tab shows no flows to a device
// that serves none), so they wait for that answer (undefined while it is read).
export function legacyTarget(page: LegacyPage, carries: boolean | undefined, section?: string): string | undefined {
  switch (page) {
    case 'details':
      return 'overview'
    case 'edit':
      return 'settings'
    case 'users':
      return 'sharing'
    case 'logs':
      return 'activity'
    case 'agent':
      return 'settings/agent'
    case 'runs':
      return 'location'
    case 'exit':
      return section === 'flows' ? flowsTarget(carries) : 'location'
    case 'exit-flows':
      return flowsTarget(carries)
  }
}

const flowsTarget = (carries: boolean | undefined) =>
  carries === undefined ? undefined : carries ? 'location/flows' : 'activity/flows'
