import { describe, it, expect } from 'vitest'
import { getParentRoute } from '../hooks/useNavigationUp'

describe('back from a device’s pages', () => {
  it('an app on a device, and the device’s catalogue, go back to its Apps tab', () => {
    expect(getParentRoute('/devices/D1/apps/acme.backup')).toBe('/devices/D1/apps')
    expect(getParentRoute('/devices/D1/apps/add')).toBe('/devices/D1/apps')
  })

  it('a tab goes back to the device, the Apps tab as the others', () => {
    expect(getParentRoute('/devices/D1/apps')).toBe('/devices/D1')
    expect(getParentRoute('/devices/D1/services')).toBe('/devices/D1')
  })

  it('a section of the Location tab goes back to the device', () => {
    expect(getParentRoute('/devices/D1/location/flows')).toBe('/devices/D1')
    expect(getParentRoute('/devices/D1/location')).toBe('/devices/D1')
  })
})

describe('back from a location’s pages', () => {
  it('a location, the form that makes one, and the account’s own domain go back to the list', () => {
    expect(getParentRoute('/locations/0b4e7c2a-6f1d-4c3e-9a51-2d7f0e8b1c44')).toBe('/locations')
    expect(getParentRoute('/locations/new')).toBe('/locations')
    expect(getParentRoute('/locations/base')).toBe('/locations')
  })
})
