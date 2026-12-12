import { useSyncExternalStore } from 'react'
import browser from '../services/browser'
import { subscribeTitleBar } from '../services/titleBar'

/** browser.hasInsetTitleBar, kept current as the Mac app's window confirms it or enters and leaves full screen. */
export function useInsetTitleBar() {
  return useSyncExternalStore(subscribeTitleBar, () => browser.hasInsetTitleBar)
}
