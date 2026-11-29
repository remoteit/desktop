import browser, { windowOpen } from '../services/browser'
import { EMBEDDED, PORTAL_URL, TERMINAL_PATH } from '../constants'
import { requestSignInNow } from '../selectors/signIns'

/* Our web SSH (pages/TerminalPage): a terminal on a device's SSH service, its session through the browser's remote.it
   client (services/browserClient), in its own tab — #/terminal?name=<subnet name>&port=…&title=…&service=<id>.

   The client takes a terminal's channel only from the web portal's origin (connectd golang/web/names.js `portal`:
   https://app[.<stage>].remote.it). The desktop and mobile apps' pages are no portal's — the desktop's is the local
   backend's 127.0.0.1, and the portal embedded in the menu app is its local server's — so from there the terminal opens
   in the web portal, in the system browser, where the person is signed in as on the web. The portal is the name's stage's: <label>-<owner>.on.<domain> is app.<domain>'s. */

export type TerminalTarget = {
  name: string // the service's name in device subnets
  port: number
  title?: string // the tab's title: the name when there is none
  service?: string // the service's id: its login and certificate are asked of graphql for it
  as?: string // the sign-in that reaches it, where that is not the page's own person's (the web portal only)
}

/** The web portal of a name's stage, or the build's portal for a name that does not say. */
export function portalOrigin(name: string): string {
  const stage = /\.on\.((?:[a-z0-9-]+\.)*remote\.it)$/i.exec(name)
  return stage ? `https://app.${stage[1].toLowerCase()}` : new URL(PORTAL_URL).origin
}

/** Whether this page is an app's, not the web portal's own: the desktop's, a phone's, or the portal the menu app embeds. */
export const inApp = (): boolean => browser.isNative || EMBEDDED

/** Where the terminal opens: this page's own app on the web, the web portal from an app. */
export function terminalURL({ name, port, title, service, as }: TerminalTarget): string {
  const query = new URLSearchParams({ name, port: String(port), title: title || name })
  if (service) query.set('service', service)
  if (as && !inApp()) query.set('as', as)
  const base = inApp() ? `${portalOrigin(name)}/` : `${location.origin}${location.pathname}`
  return `${base}#${TERMINAL_PATH}?${query}`
}

/** Opens the terminal in its own tab — from an app, in the system browser. In the web portal it is asked as the
 *  account that reaches the service: the tab signs it in on this browser's client and asks for its login and
 *  certificate as it (services/browserSignIns). An app's opens in the web portal, whose own sign-ins say. */
export function openTerminal(target: TerminalTarget): void {
  const as = inApp() || !target.service ? undefined : requestSignInNow(undefined, { serviceId: target.service })
  const url = terminalURL({ ...target, as })
  // The desktop app's main process sends every window it did not make to the system browser (electron ElectronApp
  // setWindowOpenHandler), and so does the menu app; a phone's is opened there by name.
  if (inApp()) windowOpen(url, '_blank', true)
  else window.open(url, '_blank')
}
