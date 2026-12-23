import { logSafeUrl, urlDestination } from '@common/logSafeUrl'

/* A link that would not open is reported by where it goes, never by its text or the exception's: a browser's error for
   an invalid URL can quote the whole URL, query and userinfo included. */

/** What happened and what to do next, naming the link only by its host, or its scheme for an app link. */
export function openFailureMessage(url?: string): string {
  const destination = urlDestination(url)
  const scheme = /^([a-z][a-z0-9+.-]*):$/.exec(destination)?.[1]
  if (scheme) return `No app on your device opens ${scheme} links. Install one, then try again.`
  // A host only for a web URL; anything else (a path, a link that does not parse) is just "the link".
  const host = destination && destination !== logSafeUrl(url) ? destination : undefined
  return host ? `Couldn't open ${host}. Try again.` : "Couldn't open the link. Try again."
}

/** An exception's kind, for a log: its name, never its message. */
export function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error
}
