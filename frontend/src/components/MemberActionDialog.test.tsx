import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'
// No store here: no account is locked (hooks/useAccountLocked).
vi.mock('react-redux', async importOriginal => ({
  ...(await importOriginal<typeof import('react-redux')>()),
  useSelector: (select: any) => select({}),
}))

const { effects, memberAction, remove, sessions } = vi.hoisted(() => ({
  effects: vi.fn(async (_deviceId: string, _action: string, _force?: boolean) => [] as any),
  memberAction: vi.fn(async (_deviceId: string, _action: string, _options?: any) => ({} as any)),
  remove: vi.fn(async (_deviceId: string, _confirm?: boolean) => true as any),
  sessions: { on: true },
}))
vi.mock('../services/graphQLLocations', () => ({
  graphQLActionEffects: effects,
  graphQLMemberAction: memberAction,
  graphQLRemoveLocationDevice: remove,
  isRefused: (value: unknown) => !!value && typeof value === 'object' && 'reason' in (value as object),
}))
vi.mock('../hooks/useDeviceSessions', () => ({ useDeviceSessions: () => sessions.on }))
// The dialog: its title, what it says, and its action button as the person would press it.
vi.mock('./Confirm', () => ({
  Confirm: ({ open, title, action, color, disabled, children, onConfirm, onDeny }: any) =>
    open ? (
      <div data-dialog>
        <h2>{title}</h2>
        {children}
        <button data-confirm data-color={color} disabled={disabled} onClick={onConfirm}>
          {action}
        </button>
        <button data-deny onClick={onDeny}>
          Cancel
        </button>
      </div>
    ) : null,
}))
vi.mock('./LoadingMessage', () => ({ LoadingMessage: () => <div data-loading /> }))
vi.mock('./Notice', () => ({ Notice: ({ children }: any) => <div data-notice>{children}</div> }))
vi.mock('react-i18next', () => {
  const fill = (text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? '')
  return {
    useTranslation: () => ({
      t: (_key: string, a: any, b?: any) =>
        typeof a === 'string' ? fill(a, b) : fill(a.count === 1 ? a.defaultValue_one : a.defaultValue_other, a),
    }),
  }
})

import { DeviceLocationEffects, MemberActionDialog } from './MemberActionDialog'
import { member } from '../test/locationMember'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const MAC = { id: '90:00:00:00:00:00:00:01', name: 'Mac' }
const effect = (fields: any = {}) => ({
  kind: 'proxy',
  id: 'L1',
  name: 'Office',
  state: 'ACTIVE',
  after: 'retired',
  sessions: 0,
  ends: true,
  endpoints: 3,
  users: 0,
  moved: 0,
  inService: 1,
  dormant: false,
  lanCloses: false,
  refusal: null,
  ...fields,
})
const PROXY = effect()
const EXIT = effect({ kind: 'exit', endpoints: 0, users: 4, moved: 1 })
const AFTER = member(MAC.id, { state: 'RETIRED', serves: [] })

const find = (selector: string) => document.body.querySelector(selector) as HTMLElement
const confirm = () => find('[data-confirm]') as HTMLButtonElement

async function open(props: any = {}) {
  const handlers = { onClose: vi.fn(), onDone: vi.fn() }
  const container = document.createElement('div')
  document.body.appendChild(container)
  await act(async () =>
    createRoot(container).render(<MemberActionDialog open device={MAC} action="STOP" {...handlers} {...props} />)
  )
  return handlers
}

async function type(input: HTMLInputElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

beforeEach(() => {
  document.body.innerHTML = ''
  sessions.on = true
  effects.mockReset().mockResolvedValue([PROXY, EXIT])
  memberAction.mockReset().mockResolvedValue(AFTER)
  remove.mockReset().mockResolvedValue(true)
})

describe('an action on a member: what it does to each role, said first', () => {
  it('reads what it would do and says it, before anything is done', async () => {
    await open({ locationName: 'Office' })
    expect(effects).toHaveBeenCalledWith(MAC.id, 'RETIRE', false)
    expect(find('h2').textContent).toBe('Stop Mac now in Office?')
    expect(find('[data-lead]').textContent).toBe('Mac stops now.')
    expect(confirm().textContent).toBe('Stop now')
    expect(confirm().getAttribute('data-color')).toBe('error')
    expect(find('[data-effect="proxy"]').textContent).toContain('Office proxy server: on → paused')
    expect(find('[data-effect="proxy"]').textContent).toContain(
      'Its 3 public addresses keep working on the other devices.'
    )
    expect(find('[data-effect="exit"]').textContent).toContain('1 device routing through it moves to another device.')
    expect(memberAction).not.toHaveBeenCalled()
  })

  it('confirmed, it acts on the device and hands back the member after', async () => {
    const { onDone, onClose } = await open()
    await act(async () => confirm().click())
    expect(memberAction).toHaveBeenCalledWith(MAC.id, 'RETIRE', { maxWaitMinutes: undefined, force: false })
    expect(onDone).toHaveBeenCalledWith(AFTER)
    expect(onClose).toHaveBeenCalled()
  })

  it('a pause waits for open connections as long as asked, between a minute and a week', async () => {
    await open({ action: 'PAUSE' })
    expect(find('h2').textContent).toBe('Pause Mac?')
    expect(confirm().getAttribute('data-color')).toBe('primary')
    const wait = find('input[type="number"]') as HTMLInputElement
    expect(wait.value).toBe('60')
    await type(wait, '0')
    expect(confirm().disabled).toBe(true)
    await type(wait, '15')
    expect(confirm().disabled).toBe(false)
    await act(async () => confirm().click())
    expect(memberAction).toHaveBeenCalledWith(MAC.id, 'DRAIN', { maxWaitMinutes: 15, force: false })
  })

  it('Resume and Approve undrain it', async () => {
    await open({ action: 'APPROVE', locationName: 'Office' })
    expect(find('h2').textContent).toBe('Turn on Mac in Office?')
    expect(confirm().textContent).toBe('Approve')
    await act(async () => confirm().click())
    expect(memberAction).toHaveBeenCalledWith(MAC.id, 'UNDRAIN', { maxWaitMinutes: undefined, force: false })
  })

  it('Stop now with connections open is refused, unless the person chooses to end them', async () => {
    const refusal = '2 connections are still open through it: retire it with force'
    effects.mockImplementation(async (_id, _action, force) =>
      force ? [effect({ sessions: 2 })] : [effect({ sessions: 2, refusal })]
    )
    await open()
    expect(find('[data-effect="proxy"]').textContent).toContain(`Can’t do this now: ${refusal}`)
    expect(confirm().disabled).toBe(true)
    await act(async () => find('[data-force]').querySelector('input')!.click())
    expect(effects).toHaveBeenLastCalledWith(MAC.id, 'RETIRE', true)
    expect(find('[data-effect="proxy"]').textContent).toContain('2 open connections end.')
    expect(confirm().disabled).toBe(false)
    await act(async () => confirm().click())
    expect(memberAction).toHaveBeenCalledWith(MAC.id, 'RETIRE', { maxWaitMinutes: undefined, force: true })
  })

  it('Stop now refused for anything else stays refused, forced or not', async () => {
    effects.mockResolvedValue([effect({ refusal: 'held' })])
    await open()
    await act(async () => find('[data-force]').querySelector('input')!.click())
    expect(confirm().disabled).toBe(true)
  })

  it('Remove of a member serving others may take it out of service first, and says it was removed', async () => {
    effects.mockResolvedValue([
      effect({ after: 'gone', refusal: 'it serves Office, where 1 other device serves it: drain it there first' }),
    ])
    const { onDone } = await open({ action: 'REMOVE', locationName: 'Office' })
    expect(find('h2').textContent).toBe('Remove Mac from Office?')
    expect(find('[data-force]')).toBeNull()
    expect(confirm().disabled).toBe(true)
    await act(async () => find('[data-confirm-out]').querySelector('input')!.click())
    expect(confirm().disabled).toBe(false)
    await act(async () => confirm().click())
    expect(remove).toHaveBeenCalledWith(MAC.id, true)
    expect(onDone).toHaveBeenCalledWith(null)
  })

  it('Remove with nothing refused asks nothing more', async () => {
    effects.mockResolvedValue([effect({ after: 'gone' })])
    await open({ action: 'REMOVE' })
    expect(find('h2').textContent).toBe('Remove Mac from its location?')
    expect(find('[data-confirm-out]')).toBeNull()
    await act(async () => confirm().click())
    expect(remove).toHaveBeenCalledWith(MAC.id, undefined)
  })

  it('what it would do unread: said, and nothing is done', async () => {
    effects.mockResolvedValue('ERROR')
    await open()
    expect(find('[data-notice]').textContent).toContain('Couldn’t read what this would do')
    expect(confirm().disabled).toBe(true)
  })

  it('a member of a location with no role on: said so, and it may still be removed', async () => {
    effects.mockResolvedValue([])
    await open({ action: 'REMOVE' })
    expect(find('[data-no-roles]').textContent).toBe('Its location has no role on, so nothing else changes.')
    expect(confirm().disabled).toBe(false)
    await act(async () => confirm().click())
    expect(remove).toHaveBeenCalledWith(MAC.id, undefined)
  })

  it('graphql’s refusal of the action is said in the dialog, which stays open', async () => {
    memberAction.mockResolvedValue({ reason: 'a connection opened meanwhile' })
    const { onDone, onClose } = await open()
    await act(async () => confirm().click())
    expect(find('[data-notice]').textContent).toBe('a connection opened meanwhile')
    expect(onDone).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('what deleting a device, or deleting it permanently, does to its location', () => {
  async function render(action: 'DELETE' | 'DECOMMISSION') {
    const container = document.createElement('div')
    document.body.appendChild(container)
    await act(async () => createRoot(container).render(<DeviceLocationEffects deviceId={MAC.id} action={action} />))
    return container
  }

  it('each role of its location, a deleted device keeping its place, serving nothing', async () => {
    effects.mockResolvedValue([effect({ after: 'disabled' })])
    const page = await render('DELETE')
    expect(effects).toHaveBeenCalledWith(MAC.id, 'DELETE')
    expect(page.textContent).toContain('This device serves Office. Here is what changes there.')
    expect(page.textContent).toContain('Office proxy server: on → serving nothing while disabled')
  })

  it('nothing where it serves none, the API has none, or device sessions are off', async () => {
    effects.mockResolvedValue([])
    expect((await render('DECOMMISSION')).textContent).toBe('')
    effects.mockResolvedValue('UNSUPPORTED')
    expect((await render('DECOMMISSION')).textContent).toBe('')
    sessions.on = false
    effects.mockClear()
    expect((await render('DELETE')).textContent).toBe('')
    expect(effects).not.toHaveBeenCalled()
  })
})
