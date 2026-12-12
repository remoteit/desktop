import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/* What the page read, ticked or is decommissioning is kept with the account it is of: switched to another account
   (on mobile the route stays), none of it is shown or acted on there — not when that account's read fails, nor when
   the one before answers late. */

const h = vi.hoisted(() => ({
  accountId: 'A',
  restore: vi.fn(),
  fetch: vi.fn(),
}))

vi.mock('../store', () => ({}))
vi.mock('react-redux', () => ({
  useDispatch: () => ({ devices: { restore: h.restore } }),
  useSelector: (select: any) => (select.active ? h.accountId : select({ ui: { destroying: false } })),
}))
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: Object.assign(() => h.accountId, { active: true }) }))
vi.mock('../services/deviceDisable', () => ({
  deviceDisableFields: async () => '',
  disabledAdaptor: (d: any) => ({ disabled: true, disabledAt: undefined, disabledReason: d.reason }),
  graphQLFetchDisabledDevices: (...a: any[]) => h.fetch(...a),
}))
vi.mock('../hooks/useDeviceDisable', () => ({
  useDeviceDisable: () => true,
  useDisabledDevicesAccess: () => true,
  useDecommissionRule: () => () => true,
}))
vi.mock('../components/DisabledDeviceNotice', () => ({ disabledDescription: () => '' }))
vi.mock('../components/DecommissionDialog', () => ({
  DecommissionDialog: ({ open, devices }: any) =>
    open ? <div data-decommissioning={devices.map((d: any) => d.id).join(',')} /> : null,
}))
vi.mock('../components/Container', () => ({
  Container: ({ header, children }: any) => (
    <div>
      {header}
      {children}
    </div>
  ),
}))
vi.mock('../components/TargetPlatform', () => ({ TargetPlatform: () => null }))
vi.mock('../components/Icon', () => ({ Icon: () => null }))
vi.mock('../buttons/IconButton', () => ({
  IconButton: ({ title, onClick, disabled }: any) => <button data-icon={title} disabled={disabled} onClick={onClick} />,
}))
vi.mock('../components/ListItemCheckbox', () => ({
  ListItemCheckbox: ({ label, checked, onClick, children }: any) => (
    <div>
      <input type="checkbox" data-row checked={checked} onChange={() => onClick(!checked)} />
      {label}
      {children}
    </div>
  ),
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, a: any) =>
      typeof a === 'string'
        ? a
        : (a.count === 1 ? a.defaultValue_one : a.defaultValue_other).replace('{{count}}', a.count),
  }),
}))

import { ThemeProvider, createTheme } from '@mui/material/styles'
import { jssTheme } from '../styling/theme'
import { DisabledDevicesPage } from './DisabledDevicesPage'

const theme = createTheme(jssTheme(false))
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
;(globalThis as any).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const page = (...ids: string[]) => ({
  data: { data: { login: { account: { devices: { total: ids.length, items: ids.map(id => ({ id, name: id })) } } } } },
})
const restoreButton = () =>
  [...document.body.querySelectorAll('button')].find(b => b.textContent === 'Restore') as HTMLButtonElement | undefined
const decommissionButton = () =>
  [...document.body.querySelectorAll('button')].find(b => b.textContent === 'Delete permanently…') as
    | HTMLButtonElement
    | undefined
const text = () => document.body.textContent || ''

let root: Root
const render = async () => {
  await act(async () =>
    root.render(
      <ThemeProvider theme={theme}>
        <DisabledDevicesPage />
      </ThemeProvider>
    )
  )
}
const tickAll = async () => {
  for (const box of document.body.querySelectorAll<HTMLInputElement>('input[data-row]'))
    await act(async () => box.click())
}

beforeEach(() => {
  document.body.innerHTML = ''
  const container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  h.accountId = 'A'
  h.restore.mockReset().mockResolvedValue(false)
  h.fetch.mockReset()
})
afterEach(async () => {
  await act(async () => root.unmount())
})

describe('DisabledDevicesPage across an account switch', () => {
  it('another account whose read fails: nothing of the one before is shown, ticked or restored', async () => {
    h.fetch.mockResolvedValueOnce(page('a1', 'a2'))
    await render()
    await tickAll()
    expect(text()).toContain('2 selected')
    expect(restoreButton()?.disabled).toBe(false)

    h.fetch.mockResolvedValueOnce('ERROR')
    h.accountId = 'B'
    await render()
    expect(h.fetch).toHaveBeenLastCalledWith('B', 0, '')
    expect(text()).toContain('Couldn’t load disabled devices. Reload the page to try again.')
    expect(text()).not.toContain('selected')
    expect(restoreButton()).toBeUndefined()
    expect(decommissionButton()).toBeUndefined()
    expect(h.restore).not.toHaveBeenCalled()
  })

  it('a late answer for the account switched from lands nowhere', async () => {
    let answerA: (v: unknown) => void = () => {}
    h.fetch.mockReturnValueOnce(new Promise(resolve => (answerA = resolve)))
    await render()
    h.fetch.mockResolvedValueOnce(page('b1'))
    h.accountId = 'B'
    await render()
    await act(async () => answerA(page('a1', 'a2')))
    expect(document.body.querySelectorAll('input[data-row]')).toHaveLength(1)
    expect(text()).toContain('b1')
    expect(text()).not.toContain('a1')
  })

  it("the selection is the account's own: switched back, nothing is still ticked; bulk Restore names only its devices", async () => {
    h.fetch.mockResolvedValueOnce(page('a1'))
    await render()
    await tickAll()
    h.fetch.mockResolvedValueOnce(page('b1', 'b2'))
    h.accountId = 'B'
    await render()
    expect(text()).not.toContain('selected')
    expect(restoreButton()?.disabled).toBe(true)
    await tickAll()
    await act(async () => restoreButton()!.click())
    expect(h.restore).toHaveBeenCalledWith({ ids: ['b1', 'b2'], accountId: 'B' })
  })

  it("a restore ending after a switch reads nothing for the account before, and the shown one's read still lands", async () => {
    h.fetch.mockResolvedValueOnce(page('a1'))
    await render()
    let restored: (v: boolean) => void = () => {}
    h.restore.mockReturnValueOnce(new Promise(resolve => (restored = resolve)))
    await act(async () => (document.body.querySelector('[data-icon="Restore"]') as HTMLButtonElement).click())
    let answerB: (v: unknown) => void = () => {}
    h.fetch.mockReturnValueOnce(new Promise(resolve => (answerB = resolve)))
    h.accountId = 'B'
    await render()
    await act(async () => restored(true))
    expect(h.fetch).toHaveBeenCalledTimes(2)
    await act(async () => answerB(page('b1')))
    expect(text()).toContain('b1')
  })

  it('a dialog opened under one account is not open under the next', async () => {
    h.fetch.mockResolvedValueOnce(page('a1'))
    await render()
    await tickAll()
    await act(async () => decommissionButton()!.click())
    expect(document.body.querySelector('[data-decommissioning]')?.getAttribute('data-decommissioning')).toBe('a1')
    h.fetch.mockResolvedValueOnce('ERROR')
    h.accountId = 'B'
    await render()
    expect(document.body.querySelector('[data-decommissioning]')).toBeNull()
  })

  it('a later page that fails keeps the pages read of the same account', async () => {
    h.fetch.mockResolvedValueOnce({
      data: { data: { login: { account: { devices: { total: 3, items: [{ id: 'a1', name: 'a1' }] } } } } },
    })
    await render()
    h.fetch.mockResolvedValueOnce('ERROR')
    const more = [...document.body.querySelectorAll('button')].find(b => b.textContent === 'Load more')!
    await act(async () => more.click())
    expect(h.fetch).toHaveBeenLastCalledWith('A', 1, '')
    expect(text()).toContain('Couldn’t load disabled devices. Reload the page to try again.')
    expect(text()).toContain('3 disabled devices')
  })
})
