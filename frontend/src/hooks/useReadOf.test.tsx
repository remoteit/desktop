import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
// The accounts locked (hooks/useAccountLocked): none, unless a test says.
const store = vi.hoisted(() => ({ state: { accounts: { locks: {} as Record<string, unknown> } } }))
vi.mock('react-redux', () => ({ useSelector: (select: any) => select(store.state) }))
import { useReadOf } from './useReadOf'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

// Reads answered by hand, in any order.
let answers: Record<string, (value: string) => void>
const read = (key: string) => new Promise<string>(resolve => (answers[key] = resolve))

let root: Root
let shown: ReturnType<typeof useReadOf<string>>
const Probe: React.FC<{ id?: string }> = ({ id }) => {
  shown = useReadOf(id, read)
  return null
}
const render = (id?: string) => act(async () => root.render(<Probe id={id} />))

beforeEach(() => {
  store.state = { accounts: { locks: {} } }
  answers = {}
  root = createRoot(document.createElement('div'))
})
afterEach(() => act(() => root.unmount()))

describe('useReadOf', () => {
  it('shows only the answer for the thing it is on, whichever read comes last', async () => {
    await render('ACME')
    await render('BETA')
    await act(async () => answers.BETA('beta settings'))
    await act(async () => answers.ACME('acme settings'))
    expect(shown[0]).toBe('beta settings')
  })

  it('is undefined while another thing is read, and a reload or set for the last one changes nothing', async () => {
    await render('ACME')
    await act(async () => answers.ACME('acme settings'))
    const [, reloadAcme, setAcme] = shown
    await render('BETA')
    expect(shown[0]).toBeUndefined()

    const reloading = reloadAcme()
    await act(async () => answers.ACME('acme again'))
    await act(() => reloading)
    act(() => setAcme('acme set'))
    expect(shown[0]).toBeUndefined()

    await act(async () => answers.BETA('beta settings'))
    expect(shown[0]).toBe('beta settings')
  })

  it('reads again once an account is let in: refused while it was locked, the read said what it could not see', async () => {
    store.state = { accounts: { locks: { ACME: { code: 'SSO_REQUIRED' } } } }
    await render('D1')
    await act(async () => answers.D1('refused'))
    delete answers.D1
    store.state = { accounts: { locks: {} } }
    await render('D1')
    await act(async () => answers.D1('device settings'))
    expect(shown[0]).toBe('device settings')
  })

  it('shows the last read asked for of one thing, whichever answers last', async () => {
    await render('D1')
    const first = answers.D1
    const reloading = shown[1]()
    await act(async () => answers.D1('read again'))
    await act(() => reloading)
    await act(async () => first('read first'))
    expect(shown[0]).toBe('read again')
  })

  it('reads nothing for no thing', async () => {
    await render(undefined)
    expect(answers).toEqual({})
    expect(shown[0]).toBeUndefined()
  })
})
