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
})
