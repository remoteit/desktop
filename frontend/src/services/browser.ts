import { IP_PRIVATE } from '@common/constants'
import { PORTAL, MODE, REGEX_SCHEME } from '../constants'
import { State, store } from '../store'
import { fullVersion } from '../helpers/versionHelper'
import { AppLauncher } from '@capacitor/app-launcher'
import { Capacitor } from '@capacitor/core'
import { Browser } from '@capacitor/browser'

function startLog() {
  console.log(
    `%c

         s t a r t i n g
      ______ _____ ________ _______ ________ _____    __ _______ 
    /  ____/  ___/        /   _   /__   ___/  ___/  /  /__   __/ 
   /  /   /  ___/  /  /  /  /_/  /  /  /  /  ___/__/  /  /  /    
  /__/   /_____/__/__/__/_______/  /__/  /_____/__/__/  /__/     

  ${fullVersion()}
  Set window.stateLogging = true to enable redux state logging

  `,
    'font-family:monospace;color:#0096e7'
  )
}

class Environment {
  isElectron: boolean = false
  isMobile: boolean = false
  isPortal: boolean = false
  isRemote: boolean = false
  isMac: boolean = false
  isWindows: boolean = false
  isIOS: boolean = false
  isAndroid: boolean = false
  isAndroidBrowser: boolean = false
  isApple: boolean = false
  hasBackend: boolean = false
  hasBilling: boolean = false
  // A NATIVE shell — Electron or a Capacitor build — with a private-use URL scheme of its own
  isNative: boolean = false

  constructor() {
    this.isElectron = isElectron()
    this.isMobile = isMobile()
    this.isPortal = isPortal()
    this.isRemote = isRemote()
    this.isIOS = Capacitor.getPlatform() === 'ios'
    this.isAndroid = Capacitor.getPlatform() === 'android'
    this.isAndroidBrowser = isAndroidWeb()

    this.isMac = isMac()
    this.isWindows = isWindows()
    this.isApple = this.isIOS || this.isMac

    this.isNative = this.isElectron || this.isMobile
    this.hasBackend = !this.isPortal && !this.isMobile
    this.hasBilling = this.isPortal

    console.log('Environment', this)
    console.log('Build Environment', this.environment())
  }

  environment() {
    return MODE
  }
}

const browser = new Environment()
export default browser

startLog()

function isPortal() {
  return PORTAL || (!isElectron() && !isMobile() && window.location.port === '3003')
}

function isMobile() {
  return Capacitor.isNativePlatform()
}

// limited remote management interface
function isRemote() {
  const { port, hostname } = window.location
  return !(
    isElectron() ||
    isPortal() ||
    isMobile() ||
    ((port === '29999' || port === '29998') && hostname === IP_PRIVATE)
  )
}

function isElectron() {
  return navigator.userAgent.toLowerCase().includes('electron')
}

function isMac() {
  return navigator.userAgent.toLowerCase().includes('mac')
}

function isWindows() {
  return navigator.userAgent.toLowerCase().includes('win')
}

function isAndroidWeb() {
  return navigator.userAgent.toLowerCase().includes('android')
}

function isIOSWeb(): boolean {
  const userAgent = window.navigator.userAgent.toLowerCase()
  return (
    /iphone|ipad|ipod/.test(userAgent) ||
    !!(navigator.maxTouchPoints && navigator.maxTouchPoints > 2 && /macintel/.test(userAgent))
  )
}

export function getOs(): Ios {
  if (isAndroidWeb()) return 'android'
  if (isIOSWeb()) return 'ios'
  if (isMac()) return 'mac'
  if (isWindows()) return 'windows'
  return 'linux'
}

export function getApp(): 'PORTAL' | 'DESKTOP' | 'MOBILE' {
  if (isElectron()) return 'DESKTOP'
  if (isMobile()) return 'MOBILE'
  return 'PORTAL'
}

export function agent() {
  const result = navigator.userAgent.match(/\(.*?\)/)
  return result?.length ? result[0] : ''
}

export function getLocalStorage(state: State | null, key: string) {
  const currentSession = state?.auth.user?.id || 'app'
  const value = currentSession ? window.localStorage.getItem(currentSession + ':' + key) : null
  try {
    return value && JSON.parse(value)
  } catch (e) {
    return value
  }
}

export function setLocalStorage(state: State | null, key: string, value: any) {
  const currentSession = state?.auth.user?.id || 'app'
  if (value == null) {
    console.log('REMOVE LOCAL STORAGE', key, 'value:', value, 'session:', currentSession)
    removeLocalStorage(state, key)
  } else {
    currentSession && window.localStorage.setItem(currentSession + ':' + key, JSON.stringify(value))
  }
}

export function removeLocalStorage(state: State | null, key: string) {
  const currentSession = state?.auth.user?.id || 'app'
  currentSession && window.localStorage.removeItem(currentSession + ':' + key)
}

export async function windowOpen(url?: string, windowName?: string, external?: boolean) {
  console.log('WINDOW OPEN', { url, windowName, external })
  if (!url) return

  if (browser.isMobile) {
    try {
      external ? await AppLauncher.openUrl({ url }) : await Browser.open({ url, windowName })
    } catch (error) {
      console.error('URL error:', error, { url, windowName, external })
      const scheme = url.match(REGEX_SCHEME)?.[0]
      store.dispatch.ui.set({ errorMessage: `We couldn't find an application to handle ${scheme}` })
    }
    return
  }

  try {
    window.open(url, windowName)
  } catch (error) {
    console.error('window.open error:', error)
    store.dispatch.ui.set({ errorMessage: `${error.message}: ${url}, ${windowName}` })
  }
}

/** A tab for a URL that only arrives after an await. A browser lets a page open a window only
 *  inside the user's click (Safari refuses one opened after an await, others sometimes do), so on
 *  the web the tab opens blank NOW and is pointed at the URL when it comes. Electron sends every
 *  window.open to the system browser and blocks no popups, and a phone app hands the URL to the
 *  system browser itself: a blank window there would be a stray tab, so those open only once the
 *  URL is known. The URL is never logged — it may name the user (a login_hint). */
export function pendingWindow() {
  const tab = browser.isNative ? null : window.open('', '_blank')
  // The page it goes to must not reach back into this one
  if (tab) tab.opener = null
  return {
    /** Sends the tab to `url`; false when nothing could be opened (a blocked popup, no handler). */
    async open(url: string): Promise<boolean> {
      if (browser.isMobile) {
        try {
          return (await AppLauncher.openUrl({ url })).completed
        } catch {
          return false
        }
      }
      if (browser.isElectron) {
        window.open(url, '_blank')
        return true
      }
      if (!tab || tab.closed) return false
      tab.location.href = url
      return true
    },
    close() {
      tab?.close()
    },
  }
}

/** A top-level departure to another origin — the sign-in journey. On web the page goes; on
 *  desktop the page goes and the main process bounces it to the system browser; a native mobile
 *  app opens the system browser itself, since its WebView cannot follow a redirect back to the
 *  app's private-use scheme (the deep link reloads the WebView — hooks/useCapacitor). */
export async function leaveTo(url: string) {
  if (browser.isMobile) await windowOpen(url)
  else window.location.assign(url)
}

export async function windowClose() {
  if (browser.isMobile) {
    try {
      await Browser.close()
    } catch (e) {
      console.error('NO BROWSER WINDOW OPEN', e)
    }
  }
}

export function insertScript(name: string, id: string) {
  return new Promise<any>((resolve, reject) => {
    const script = document.createElement('script')
    script.type = 'text/javascript'
    script.src = name
    script.id = id
    document.head.appendChild(script)
    script.onload = resolve
    script.onerror = reject
  })
}
