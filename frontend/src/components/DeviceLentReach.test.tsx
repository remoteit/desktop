import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { lent, answerLent, shareWithMachine, reload } = vi.hoisted(() => ({
  lent: vi.fn(),
  answerLent: vi.fn(async () => true),
  shareWithMachine: vi.fn(async () => true),
  reload: vi.fn(),
}))
vi.mock('../hooks/useDeviceLentReach', () => ({ useDeviceLentReach: () => ({ lent: lent(), reload }) }))
vi.mock('../services/deviceLentReach', () => ({
  answerLent,
  shareWithMachine,
  lentSource: (entry: any) => ({
    app: entry.appName ? (entry.product ? `${entry.appName} (${entry.product})` : entry.appName) : null,
    who: entry.sourceKind,
    account: entry.accountName || entry.account,
  }),
}))
vi.mock('./ListItemSetting', () => ({
  ListItemSetting: ({ label, subLabel, secondaryContent, button, onButtonClick, toggle, onClick }: any) => (
    <div data-item>
      {label}
      {subLabel ? <> — {subLabel}</> : null}
      {toggle !== undefined && (
        <button data-toggle onClick={onClick}>
          {toggle ? 'on' : 'off'}
        </button>
      )}
      {button && <button onClick={onButtonClick}>{button}</button>}
      {secondaryContent}
    </div>
  ),
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? ''),
  }),
}))

import { DeviceLentReach } from './DeviceLentReach'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const KEY = 'a'.repeat(64)
const backupd = {
  key: KEY,
  sourceKind: 'system',
  account: '0',
  accountName: 'root',
  appName: 'backupd',
  product: 'Time Machine',
  targetDevice: '80:00:00:00:00:00:00:01',
  targetName: 'nas',
  targetHost: '',
  port: 445,
  protocol: 'tcp',
  lastAt: '2026-12-01T10:00:00Z',
  count: 3,
}

async function render() {
  const container = document.createElement('div')
  await act(async () => createRoot(container).render(<DeviceLentReach deviceId="MAC" />))
  return container
}
const texts = (container: HTMLElement) => [...container.querySelectorAll('[data-item]')].map(item => item.textContent)
const click = async (container: HTMLElement, text: string) => {
  const button = [...container.querySelectorAll('button')].find(b => b.textContent === text)!
  await act(async () => button.click())
}

// Lent reach (graphql-api docs/PROXY-GROUPS.md §15): what was blocked on a machine you are signed in on, and your answers.
describe('lent reach on a device', () => {
  beforeEach(() => {
    answerLent.mockClear()
    shareWithMachine.mockClear()
    reload.mockClear()
  })

  it('nothing unless you are signed in on it', async () => {
    lent.mockReturnValue(null)
    expect(texts(await render())).toEqual([])
  })

  it('what was blocked, who asked, and Allow, Not now, Never answering it', async () => {
    lent.mockReturnValue({ blocked: [backupd], grants: [], nevers: [], sharing: false })
    const container = await render()
    expect(texts(container)[0]).toContain('backupd (Time Machine), a system service was blocked from reaching nas · port 445')
    await click(container, 'Allow')
    expect(answerLent).toHaveBeenLastCalledWith('MAC', KEY, 'allowLent')
    await click(container, 'Not now')
    expect(answerLent).toHaveBeenLastCalledWith('MAC', KEY, 'snoozeLent')
    await click(container, 'Never')
    expect(answerLent).toHaveBeenLastCalledWith('MAC', KEY, 'neverLent')
    expect(reload).toHaveBeenCalledTimes(3)
  })

  it('something no program owns, and another account, said so', async () => {
    lent.mockReturnValue({
      blocked: [
        { ...backupd, key: 'b'.repeat(64), sourceKind: 'none', appName: null, product: null, accountName: null, account: null },
        { ...backupd, key: 'c'.repeat(64), sourceKind: 'account', appName: 'rsync', product: null, accountName: 'sam' },
      ],
      grants: [],
      nevers: [],
      sharing: false,
    })
    const [none, sam] = texts(await render())
    expect(none).toContain('Something on this machine (file sharing, a VM or a container) was blocked')
    expect(sam).toContain('rsync, from another account on this machine (sam) was blocked')
  })

  it('your answers to remove, and sharing everything switched', async () => {
    lent.mockReturnValue({ blocked: [], grants: [backupd], nevers: [{ ...backupd, key: 'd'.repeat(64) }], sharing: false })
    const container = await render()
    const shown = texts(container)
    expect(shown.some(text => text?.startsWith('Allowed: backupd (Time Machine)'))).toBe(true)
    expect(shown.some(text => text?.startsWith('Blocked: backupd (Time Machine)'))).toBe(true)
    await click(container, 'off')
    expect(shareWithMachine).toHaveBeenCalledWith('MAC', true)
    await click(container, 'Remove')
    expect(answerLent).toHaveBeenLastCalledWith('MAC', KEY, 'removeLent')
  })
})
