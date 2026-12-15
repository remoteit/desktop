/* What a log or an error message may say about a URL: where it goes, never what it carries. A query or fragment holds
   an OAuth code and state, a login_hint (an email), an id_token_hint (an ID token) or a ticket; userinfo holds a user
   and password; a launch URL of another scheme (ssh://user@host, vnc://, an app's own) is built from the person's own
   connection details. Logs leave the device — Airbrake sends the console with each error, the desktop app writes a
   log file — so they keep only the scheme, host and path of a web URL, and only the scheme of any other.

   Input is read the way a browser reads it (the WHATWG URL parser): leading spaces and control characters, tabs and
   newlines inside, backslashes for slashes and any case of scheme all mean what they mean to the browser, so a
   network-path link such as ` //user:pass@host` or `\\user:pass@host` is never mistaken for a path of this app. */

const WEB = new Set(['http:', 'https:'])
// Resolves a relative reference; a result on any other origin, or with userinfo, was not a path of this app.
const ROUTE_BASE = new URL('https://app-route.invalid/')
const UNPARSED = '[unparsed URL]'
// A scheme as the parser would see it once it strips leading C0 controls and spaces and drops tabs and newlines.
const SCHEME = /^([a-z][a-z0-9+.-]*):/i

/** `https://host:port/path` for a web URL, `scheme:` for any other, the path of one of this app's own relative routes,
 *  '' for none, `[unparsed URL]` for anything else. Never userinfo, a query or a fragment. */
export function logSafeUrl(url?: string | null): string {
  if (!url) return ''
  const absolute = parse(url)
  if (absolute) {
    return WEB.has(absolute.protocol) ? `${absolute.protocol}//${absolute.host}${absolute.pathname}` : absolute.protocol
  }
  const scheme = SCHEME.exec(url.replace(/^[\u0000- ]+/, '').replace(/[\t\n\r]/g, ''))
  if (scheme) return `${scheme[1].toLowerCase()}:`
  const route = parse(url, ROUTE_BASE)
  if (route && route.origin === ROUTE_BASE.origin && !route.username && !route.password && !/[@:]/.test(route.pathname))
    return route.pathname
  return UNPARSED
}

/** Where a URL goes, for a person to read in an error: the host (and port) of a web URL, the scheme of any other. */
export function urlDestination(url?: string | null): string {
  if (!url) return ''
  const parsed = parse(url)
  if (parsed && WEB.has(parsed.protocol)) return parsed.host
  return logSafeUrl(url)
}

function parse(url: string, base?: URL): URL | undefined {
  try {
    return new URL(url, base)
  } catch {
    return undefined
  }
}
