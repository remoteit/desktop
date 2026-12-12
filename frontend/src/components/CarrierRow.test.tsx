import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi } from 'vitest'
import type { ExitDevice, ProxyDevice } from '../services/graphQLDeviceRuns'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (_, name) => values?.[name] ?? ''),
  }),
}))
vi.mock('./RunActions', () => ({ RunActions: () => null }))
vi.mock('./CarrierStateChip', () => ({ CarrierStateChip: () => null }))
vi.mock('./CarrierWhy', () => ({ CarrierWhy: () => null }))
vi.mock('./Link', () => ({ Link: ({ children }: any) => <a>{children}</a> }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('../helpers/exitWords', () => ({ carrying: () => true, refusalWhy: () => undefined }))

import { CarrierRow } from './CarrierRow'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const run = (more: Partial<ExitDevice> = {}) =>
  ({ id: 'MAC', name: 'mac-mini', state: 'ACTIVE', checks: [], lan: false, lanReason: null, ...more } as ExitDevice)

const row = async (props: Partial<React.ComponentProps<typeof CarrierRow>>) => {
  const container = document.createElement('div')
  await act(async () => createRoot(container).render(<CarrierRow kind="exit" run={run()} name="Office" {...props} />))
  return container.querySelector('[data-lan]')
}

describe('an exit device’s local network, on its exit’s page', () => {
  it('your own exit: said for each device, open or closed to the exit’s users', async () => {
    const open = await row({ lan: true, run: run({ lan: true }) })
    expect(open?.getAttribute('data-lan')).toBe('open')
    expect(open?.textContent).toBe('Its local network: open to the exit’s users')
    const closed = await row({ lan: true })
    expect(closed?.getAttribute('data-lan')).toBe('closed')
    expect(closed?.textContent).toBe('Its local network: closed to the exit’s users')
  })

  it('a device kept otherwise than its exit says: why, in graphql’s words', async () => {
    const kept = await row({ lan: true, run: run({ lanReason: 'its administrator keeps its exit node local' }) })
    expect(kept?.textContent).toBe(
      'Its local network: closed to the exit’s users — its administrator keeps its exit node local'
    )
  })

  it('remote.it’s exit: only where it is open or has a reason; a proxy server’s device: never', async () => {
    expect(await row({})).toBeNull()
    expect((await row({ run: run({ lan: true }) }))?.getAttribute('data-lan')).toBe('open')
    expect(
      await row({ kind: 'proxy', lan: true, run: { ...run(), reachable: true } as unknown as ProxyDevice })
    ).toBeNull()
  })
})
