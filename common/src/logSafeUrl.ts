/* What a log or an error message may say about a URL: where it goes, never what it carries. A query or fragment holds
   an OAuth code and state, a login_hint (an email), an id_token_hint (an ID token) or a ticket; userinfo holds a user
   and password; a launch URL of another scheme (ssh://user@host, vnc://, an app's own) is built from the person's own
   connection details. Logs leave the device — Airbrake sends the console with each error, the desktop app writes a
   log file — so they keep only the scheme, host and path of a web URL, and only the scheme of any other. */

const SCHEME = /^([a-z][a-z0-9+.-]*):/i
const WEB = new Set(['http:', 'https:'])

/** `https://host:port/path` for a web URL, `scheme:` for any other, the path of a relative one, '' for none. */
export function logSafeUrl(url?: string | null): string {
  if (!url) return ''
  const parsed = parse(url)
  if (parsed) return WEB.has(parsed.protocol) ? `${parsed.protocol}//${parsed.host}${parsed.pathname}` : parsed.protocol
  const scheme = SCHEME.exec(url)
  if (scheme) return `${scheme[1].toLowerCase()}:`
  // A path of this app's own (a deep link's route, an API path): what comes before its query. `//` starts a host.
  if (!url.startsWith('//')) return url.split(/[?#]/)[0]
  return '[unparsed URL]'
}

/** Where a URL goes, for a person to read in an error: the host (and port) of a web URL, the scheme of any other. */
export function urlDestination(url?: string | null): string {
  if (!url) return ''
  const parsed = parse(url)
  if (parsed && WEB.has(parsed.protocol)) return parsed.host
  return logSafeUrl(url)
}

function parse(url: string): URL | undefined {
  try {
    return new URL(url)
  } catch {
    return undefined
  }
}
