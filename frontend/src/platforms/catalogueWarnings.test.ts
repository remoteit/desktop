import { expect, it, vi } from 'vitest'

it('loads every platform module without a missing catalogue row warning', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { platforms } = await import('.')
  await platforms.ready

  expect(platforms.get('home-assistant').name).toBe('Home Assistant')
  expect(warn.mock.calls.flat().join(' ')).not.toMatch(/has no catalogue row/)
  warn.mockRestore()
}, 60_000)
