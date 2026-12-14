import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi } from 'vitest'

const { account } = vi.hoisted(() => ({ account: { id: 'A' } }))
vi.mock('react-redux', () => ({ useSelector: (select: any) => select({}) }))
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: () => account.id }))

import { accountStore } from './useAccountStore'
import { forgetAccounts } from '../models/accountScope'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

describe('something of the active account, shared by a list and the page beside it', () => {
  it('is read once for both, again on reload — and a reload during a read reads again after it', async () => {
    const answers: ((value: string) => void)[] = []
    const read = vi.fn(
      (accountId: string) => new Promise<string>(resolve => answers.push(value => resolve(`${accountId}:${value}`)))
    )
    const useStore = accountStore(read)
    let reload: () => Promise<void> = async () => {}
    const Show: React.FC<{ name: string }> = ({ name }) => {
      const store = useStore()
      reload = store.reload
      return <div data-show={name}>{store.value ?? 'reading'}</div>
    }
    const container = document.createElement('div')
    await act(async () =>
      createRoot(container).render(
        <>
          <Show name="list" />
          <Show name="page" />
        </>
      )
    )
    expect(read).toHaveBeenCalledTimes(1)
    expect(container.textContent).toBe('readingreading')
    await act(async () => answers[0]('first'))
    expect(container.querySelector('[data-show="list"]')?.textContent).toBe('A:first')
    expect(container.querySelector('[data-show="page"]')?.textContent).toBe('A:first')

    // A change made on the page while the list is still being read again.
    act(() => {
      reload()
    })
    act(() => {
      reload()
    })
    expect(read).toHaveBeenCalledTimes(2)
    await act(async () => answers[1]('stale'))
    expect(read).toHaveBeenCalledTimes(3)
    await act(async () => answers[2]('latest'))
    expect(container.querySelector('[data-show="list"]')?.textContent).toBe('A:latest')
  })

  it('every other account’s answer dropped: read again when that account is next shown, the one kept not', async () => {
    const read = vi.fn(async (accountId: string) => `${accountId}:${read.mock.calls.length}`)
    const useStore = accountStore(read)
    const Show: React.FC = () => <div>{useStore().value ?? 'reading'}</div>
    const container = document.createElement('div')
    const root = createRoot(container)
    account.id = 'A'
    await act(async () => root.render(<Show key="A" />))
    account.id = 'B'
    await act(async () => root.render(<Show key="B" />))
    expect(read).toHaveBeenCalledTimes(2)
    useStore.forgetOthers('B')
    account.id = 'A'
    await act(async () => root.render(<Show key="A2" />))
    expect(read).toHaveBeenCalledTimes(3)
    account.id = 'B'
    await act(async () => root.render(<Show key="B2" />))
    expect(read).toHaveBeenCalledTimes(3)
    account.id = 'A'
  })

  it('a read of a dropped account still out when it was dropped is not kept', async () => {
    const answers: ((value: string) => void)[] = []
    const read = vi.fn(
      (accountId: string) => new Promise<string>(resolve => answers.push(v => resolve(`${accountId}:${v}`)))
    )
    const useStore = accountStore(read)
    const Show: React.FC = () => <div>{useStore().value ?? 'reading'}</div>
    const container = document.createElement('div')
    const root = createRoot(container)
    account.id = 'A'
    await act(async () => root.render(<Show key="A" />))
    account.id = 'B'
    await act(async () => root.render(<Show key="B" />))
    useStore.forgetOthers('B')
    await act(async () => answers[0]('before the change'))
    await act(async () => answers[1]('b'))
    account.id = 'A'
    await act(async () => root.render(<Show key="A2" />))
    expect(read).toHaveBeenCalledTimes(3)
    await act(async () => answers[2]('after'))
    expect(container.textContent).toBe('A:after')
  })

  it('can be read from what is already held, without reading it', async () => {
    let answer: (value: string) => void = () => {}
    const read = vi.fn(() => new Promise<string>(resolve => (answer = resolve)))
    const useStore = accountStore(read)
    const Peek: React.FC = () => <div data-peek>{useStore.useCached() ?? 'none'}</div>
    const Load: React.FC = () => <div>{useStore().value ?? ''}</div>
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<Peek />))
    expect(read).not.toHaveBeenCalled()
    expect(container.textContent).toBe('none')
    await act(async () =>
      root.render(
        <>
          <Peek />
          <Load />
        </>
      )
    )
    await act(async () => answer('held'))
    expect(read).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[data-peek]')?.textContent).toBe('held')
  })

  it('drops an account forgotten, and an answer to a read made before; what is shown reads anew', async () => {
    const answers: ((value: string) => void)[] = []
    const read = vi.fn(
      (accountId: string) => new Promise<string>(resolve => answers.push(value => resolve(`${accountId}:${value}`)))
    )
    const useStore = accountStore(read)
    let reload: () => Promise<void> = async () => {}
    const Show: React.FC = () => {
      const store = useStore()
      reload = store.reload
      return <div>{store.value ?? 'none'}</div>
    }
    const container = document.createElement('div')
    await act(async () => createRoot(container).render(<Show />))
    await act(async () => answers[0]('first'))
    expect(container.textContent).toBe('A:first')

    act(() => {
      reload()
    })
    await act(async () => forgetAccounts(['A']))
    expect(container.textContent).toBe('none')
    // Still shown: read anew, apart from the read still out.
    expect(read).toHaveBeenCalledTimes(3)
    await act(async () => answers[1]('late'))
    expect(container.textContent).toBe('none')
    await act(async () => answers[2]('anew'))
    expect(container.textContent).toBe('A:anew')
  })

  it('a reload owed by a read the account was forgotten under joins the read begun since, and reads no third beside it', async () => {
    const answers: ((value: string) => void)[] = []
    const read = vi.fn(
      (accountId: string) => new Promise<string>(resolve => answers.push(value => resolve(`${accountId}:${value}`)))
    )
    const useStore = accountStore(read)
    let reload: () => Promise<void> = async () => {}
    const Show: React.FC = () => {
      const store = useStore()
      reload = store.reload
      return <div>{store.value ?? 'none'}</div>
    }
    const container = document.createElement('div')
    await act(async () => createRoot(container).render(<Show />))
    await act(async () => answers[0]('first'))

    // A read out, a reload asked for during it, and then the account forgotten: what is shown reads anew.
    let reloaded = false
    act(() => {
      reload()
      reload().then(() => (reloaded = true))
    })
    await act(async () => forgetAccounts(['A']))
    expect(read).toHaveBeenCalledTimes(3)
    // The read from before lands: the reload it owes waits for the read begun since, and starts none beside it — an
    // answer from one could land after a later read's and be kept over it.
    await act(async () => answers[1]('before'))
    expect(read).toHaveBeenCalledTimes(3)
    expect(reloaded).toBe(false)
    await act(async () => answers[2]('anew'))
    expect(read).toHaveBeenCalledTimes(4)
    expect(reloaded).toBe(false)
    await act(async () => answers[3]('latest'))
    expect(container.textContent).toBe('A:latest')
    expect(reloaded).toBe(true)
    expect(read).toHaveBeenCalledTimes(4)
  })

  it('a read that fails is told to everyone waiting on it, and the next asked for is read', async () => {
    let fail = true
    const read = vi.fn(async (accountId: string) => {
      if (fail) throw new Error('offline')
      return `${accountId}:read`
    })
    const useStore = accountStore(read)
    const first = useStore.reload('A')
    const second = useStore.reload('A')
    await expect(first).rejects.toThrow('offline')
    await expect(second).rejects.toThrow('offline')
    // Not read again for the reload asked during the failed read: it was told of the failure.
    expect(read).toHaveBeenCalledTimes(1)
    fail = false
    await useStore.reload('A')
    expect(read).toHaveBeenCalledTimes(2)
  })
})
