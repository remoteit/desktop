/* The window's integrated title bar, traffic lights over the page's top-left corner: always in Electron on a Mac; in
   the Mac app only once the page asks and the window confirms (window.remoteitTitleBar), so older pages keep a title bar. */

type Action = 'inset' | 'drag' | 'doubleClick'
type TitleBarState = { inset?: boolean; fullScreen?: boolean }
type TitleBarWindow = Window & {
  remoteitTitleBar?: TitleBarState
  webkit?: { messageHandlers?: { remoteitTitleBar?: { postMessage: (message: { action: Action }) => void } } }
}

export const TITLE_BAR_EVENT = 'remoteit-titlebar'

const appWindow = () => window as TitleBarWindow
const handler = () => appWindow().webkit?.messageHandlers?.remoteitTitleBar

/** The Mac app's window has confirmed its integrated title bar, and is not in full screen (no traffic lights there). */
export function windowTitleBarInset(): boolean {
  const state = appWindow().remoteitTitleBar
  return !!handler() && !!state?.inset && !state.fullScreen
}

export function subscribeTitleBar(listener: () => void) {
  window.addEventListener(TITLE_BAR_EVENT, listener)
  return () => window.removeEventListener(TITLE_BAR_EVENT, listener)
}

/** Asks the Mac app's window for its integrated title bar, and drags the window from the page's drag areas. */
export function startTitleBar() {
  const bar = handler()
  if (!bar) return
  window.addEventListener('mousedown', onMouseDown, true)
  bar.postMessage({ action: 'inset' })
}

function onMouseDown(event: MouseEvent) {
  if (event.button !== 0 || !windowTitleBarInset() || !(event.target instanceof Element)) return
  if (!dragsWindow(event.target, event.clientX, event.clientY)) return
  handler()?.postMessage({ action: event.detail === 2 ? 'doubleClick' : 'drag' })
}

const region = (style: CSSStyleDeclaration) => style.getPropertyValue('--app-region').trim()

/** Whether a press at (x, y) on target drags the window. The nearest declaration on the target or its parents wins
    (the property inherits); with none, a drag strip drawn as a ::before or ::after of the target or a parent that
    covers the point drags. */
export function dragsWindow(target: Element, x: number, y: number): boolean {
  const own = region(getComputedStyle(target))
  if (own) return own === 'drag'
  for (let el: Element | null = target; el; el = el.parentElement) {
    for (const pseudo of ['::before', '::after']) {
      const style = getComputedStyle(el, pseudo)
      if (region(style) === 'drag' && covers(el, style, x, y)) return true
    }
  }
  return false
}

function covers(host: Element, style: CSSStyleDeclaration, x: number, y: number) {
  if (style.content === 'none' || style.content === 'normal' || style.display === 'none') return false
  if (style.position !== 'absolute' && style.position !== 'fixed') return false
  const box =
    style.position === 'fixed'
      ? null
      : getComputedStyle(host).position !== 'static'
      ? host
      : host instanceof HTMLElement
      ? host.offsetParent
      : null
  const origin = box?.getBoundingClientRect() ?? { left: 0, top: 0 }
  const left = origin.left + (box?.clientLeft ?? 0) + (parseFloat(style.left) || 0)
  const top = origin.top + (box?.clientTop ?? 0) + (parseFloat(style.top) || 0)
  return x >= left && x < left + parseFloat(style.width) && y >= top && y < top + parseFloat(style.height)
}
