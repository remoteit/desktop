import { describe, it, expect, vi, afterEach } from 'vitest'
import { startTitleBar, windowTitleBarInset, subscribeTitleBar, dragsWindow, TITLE_BAR_EVENT } from './titleBar'

type W = Window & { webkit?: unknown; remoteitTitleBar?: unknown }

function offer() {
  const postMessage = vi.fn()
  ;(window as W).webkit = { messageHandlers: { remoteitTitleBar: { postMessage } } }
  return postMessage
}

function confirm(state: { inset: boolean; fullScreen: boolean }) {
  ;(window as W).remoteitTitleBar = state
  window.dispatchEvent(new Event(TITLE_BAR_EVENT))
}

function press(target: Element, detail = 1) {
  target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, detail, clientX: 200, clientY: 10 }))
}

afterEach(() => {
  delete (window as W).webkit
  delete (window as W).remoteitTitleBar
  document.body.innerHTML = ''
})

describe('the integrated title bar', () => {
  it('is never asked for, nor assumed, where the window does not offer it', () => {
    startTitleBar()
    ;(window as W).remoteitTitleBar = { inset: true, fullScreen: false }
    expect(windowTitleBarInset()).toBe(false)
  })

  it('is asked for, and used only once the window confirms it', () => {
    const post = offer()
    const changed = vi.fn()
    const stop = subscribeTitleBar(changed)
    startTitleBar()
    expect(post).toHaveBeenCalledWith({ action: 'inset' })
    expect(windowTitleBarInset()).toBe(false)
    confirm({ inset: true, fullScreen: false })
    expect(changed).toHaveBeenCalledTimes(1)
    expect(windowTitleBarInset()).toBe(true)
    confirm({ inset: true, fullScreen: true })
    expect(windowTitleBarInset()).toBe(false)
    stop()
  })

  it('drags from a drag area, acts on a double-click there, and leaves no-drag areas alone', () => {
    const post = offer()
    startTitleBar()
    confirm({ inset: true, fullScreen: false })
    document.body.innerHTML =
      '<div id="strip" style="--app-region: drag"></div><button id="button" style="--app-region: no-drag"></button><p id="text"></p>'
    post.mockClear()
    press(document.getElementById('strip')!)
    press(document.getElementById('strip')!, 2)
    press(document.getElementById('button')!)
    press(document.getElementById('text')!)
    expect(post.mock.calls).toEqual([[{ action: 'drag' }], [{ action: 'doubleClick' }]])
  })

  it('does not drag before the window confirms', () => {
    const post = offer()
    startTitleBar()
    document.body.innerHTML = '<div id="strip" style="--app-region: drag"></div>'
    post.mockClear()
    press(document.getElementById('strip')!)
    expect(post).not.toHaveBeenCalled()
  })

  it('finds a drag strip drawn as a pseudo-element over the point', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const real = window.getComputedStyle
    const spy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      if (el === host && pseudo === '::before')
        return {
          getPropertyValue: (p: string) => (p === '--app-region' ? 'drag' : ''),
          content: '""',
          display: 'block',
          position: 'fixed',
          left: '0px',
          top: '0px',
          width: '800px',
          height: '48px',
        } as unknown as CSSStyleDeclaration
      return real(el)
    })
    expect(dragsWindow(host, 200, 10)).toBe(true)
    expect(dragsWindow(host, 200, 60)).toBe(false)
    spy.mockRestore()
  })
})
