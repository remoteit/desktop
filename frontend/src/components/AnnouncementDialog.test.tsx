import React, { act, useEffect } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const redux = vi.hoisted(() => ({ state: {} as any }))
const read = vi.hoisted(() => vi.fn())
const dialog = vi.hoisted(() => ({ onClose: undefined as undefined | (() => void), holdExit: false }))

vi.mock('react-redux', () => ({
  useSelector: (select: (s: any) => any) => select(redux.state),
  useDispatch: () => ({ announcements: { read } }),
}))
vi.mock('../services/browser', () => ({ default: {}, getLocalStorage: vi.fn(), setLocalStorage: vi.fn() }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./AnnouncementCard', () => ({
  AnnouncementCard: ({ data, onClose }: any) => (
    <>
      <h1>{data.title}</h1>
      <p>body</p>
      <a href="https://example.com/episode" target="_blank">
        <b>episode</b>
      </a>
      <button name="dismiss" onClick={onClose}>
        dismiss
      </button>
    </>
  ),
}))
vi.mock('@mui/material', async importOriginal => ({
  ...(await importOriginal<typeof import('@mui/material')>()),
  Dialog: ({ open, onClose, TransitionProps, children }: any) => {
    dialog.onClose = onClose
    useEffect(() => {
      if (!open && !dialog.holdExit) TransitionProps?.onExited?.()
    }, [open])
    return open ? (
      <div role="dialog">
        <button onClick={onClose}>close</button>
        {children}
      </div>
    ) : null
  },
}))

import '../store'
import { ANNOUNCEMENT_POPUP_DATE } from '../constants'
import { DAY_MS } from '../models/logs'
import { AnnouncementDialog } from './AnnouncementDialog'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const notice = (id: string, offsetDays: number, extra: Partial<IAnnouncement> = {}) =>
  ({
    id,
    title: id,
    type: 'RELEASE',
    modified: new Date(ANNOUNCEMENT_POPUP_DATE.getTime() + offsetDays * DAY_MS),
    ...extra,
  } as IAnnouncement)

describe('AnnouncementDialog', () => {
  let root: Root
  let container: HTMLDivElement

  const render = ({
    all,
    fetched = true,
    previewAt,
  }: {
    all: IAnnouncement[]
    fetched?: boolean
    previewAt?: number
  }) => {
    redux.state = {
      announcements: { all },
      ui: { announcementsFetched: fetched, announcementPresentationTest: previewAt, layout: { insets: {} } },
    }
    act(() => root.render(<AnnouncementDialog />))
  }
  const shown = () => document.querySelector('[role=dialog] h1')?.textContent
  const find = (selector: string) => {
    const element = document.querySelector<HTMLElement>(`[role=dialog] ${selector}`)
    if (!element) throw new Error(`No ${selector} in the dialog`)
    return element
  }
  const click = (selector: string) => act(() => find(selector).click())
  const close = () => click('button')

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    read.mockReset().mockResolvedValue(undefined)
    dialog.holdExit = false
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('waits for this session to fetch before presenting', () => {
    render({ all: [notice('stale', 1)], fetched: false })
    expect(shown()).toBeUndefined()

    render({ all: [notice('fresh', 1)] })
    expect(shown()).toBe('fresh')
  })

  it('presents the newest unread notice and marks it read on close', () => {
    render({ all: [notice('older', 1), notice('newest', 2)] })
    expect(shown()).toBe('newest')

    close()
    expect(read).toHaveBeenCalledWith('newest')
    expect(shown()).toBeUndefined()
  })

  it('marks the notice read and closes when a link in it is followed', () => {
    render({ all: [notice('newest', 2)] })

    click('a b')
    expect(read).toHaveBeenCalledWith('newest')
    expect(shown()).toBeUndefined()
  })

  it('marks the notice read and closes when a link in it is middle-clicked', () => {
    render({ all: [notice('newest', 2)] })

    const link = find('a b')
    act(() => link.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 2 })))
    expect(read).not.toHaveBeenCalled()

    act(() => link.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 })))
    expect(read).toHaveBeenCalledWith('newest')
    expect(shown()).toBeUndefined()
  })

  it('marks the notice read once when closed again while it animates out', () => {
    dialog.holdExit = true
    render({ all: [notice('newest', 2)] })

    close()
    act(() => dialog.onClose?.())
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('presents a newer notice after the open one drops out of the store', () => {
    render({ all: [notice('newest', 2)] })
    expect(shown()).toBe('newest')

    render({ all: [] })
    expect(shown()).toBeUndefined()

    render({ all: [notice('newer', 3)] })
    expect(shown()).toBe('newer')
  })

  it('stays open on a click inside the card that is not a link', () => {
    render({ all: [notice('newest', 2)] })

    click('p')
    expect(read).not.toHaveBeenCalled()
    expect(shown()).toBe('newest')
  })

  it("closes from the card's own dismiss control", () => {
    render({ all: [notice('newest', 2)] })

    click('button[name=dismiss]')
    expect(read).toHaveBeenCalledTimes(1)
    expect(shown()).toBeUndefined()
  })

  it('presents a newer notice that arrives later in the session', () => {
    const first = notice('first', 1)
    render({ all: [first] })
    close()

    render({ all: [notice('first', 1, { read: new Date() }), notice('second', 2)] })
    expect(shown()).toBe('second')
  })

  it('does not open an older unread notice after the newest is closed', () => {
    const older = notice('older', 1)
    const newest = notice('newest', 2)
    render({ all: [older, newest] })
    close()

    render({ all: [older, notice('newest', 2, { read: new Date() })] })
    expect(shown()).toBeUndefined()
  })

  it('does not reopen an earlier notice whose read failed once a newer one disappears', () => {
    const first = notice('first', 1)
    render({ all: [first] })
    close()

    render({ all: [first, notice('second', 2)] })
    expect(shown()).toBe('second')
    close()

    render({ all: [first] })
    expect(shown()).toBeUndefined()
  })

  it('does not reopen a closed notice when marking it read fails', () => {
    const all = [notice('newest', 2)]
    render({ all })
    close()

    render({ all })
    expect(shown()).toBeUndefined()
  })

  it('does not reopen a previewed notice as a real one, which would mark it read', () => {
    const all = [notice('newest', 2)]
    render({ all, fetched: false, previewAt: 1 })
    expect(shown()).toBe('newest')
    close()

    render({ all, previewAt: 1 })
    expect(shown()).toBeUndefined()
    expect(read).not.toHaveBeenCalled()
  })
})
