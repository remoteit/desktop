import { it, expect, vi } from 'vitest'

// browser.ts logs fullVersion() as it loads: loaded from here first, a versionHelper that imported browser threw.
it('lets the store and browser load after it', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const { fullVersion } = await import('./versionHelper')
  await import('../store')
  const { default: browser } = await import('../services/browser')
  expect(fullVersion(browser)).toMatch(/Version/)
})
