import React, { act, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi } from 'vitest'
import { useLastRead } from './useLastRead'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const answers: Record<string, (value: string) => void> = {}
const read = vi.fn((name: string) => new Promise<string>(resolve => (answers[name] = resolve)))
let reload: (name: string) => Promise<string | undefined> = async () => undefined

const Show: React.FC<{ account: string; again?: number }> = ({ account, again }) => {
  const [value, setValue] = useState<string>()
  const latest = useLastRead(account)
  reload = name => latest(() => read(name), setValue)
  useEffect(() => {
    latest(() => read(`${account}${again ?? ''}`), setValue)
  }, [latest, again])
  return <div>{value ?? 'none'}</div>
}

describe('a read a page makes for itself', () => {
  it('lands only while it is the last asked for', async () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<Show account="A" />))
    await act(async () => root.render(<Show account="A" again={1} />))
    await act(async () => answers.A1('newer'))
    expect(container.textContent).toBe('newer')
    await act(async () => answers.A('older'))
    expect(container.textContent).toBe('newer')
  })

  it('is not made for what is no longer shown, so it never stands in for the read of what is', async () => {
    read.mockClear()
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<Show account="A" />))
    await act(async () => answers.A('a'))
    const stale = reload
    await act(async () => root.render(<Show account="B" />))
    expect(read).toHaveBeenCalledTimes(2)
    // A change begun under A ends now, and calls the reload it was given.
    await act(async () => expect(await stale('A again')).toBeUndefined())
    expect(read).toHaveBeenCalledTimes(2)
    await act(async () => answers.B('b'))
    expect(container.textContent).toBe('b')
  })

  it('lands nowhere once another thing is shown, though no read of that was asked for', async () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<Show account="C" />))
    await act(async () => root.render(<Show account="D" />))
    await act(async () => answers.C('c'))
    expect(container.textContent).toBe('none')
  })
})
