import { INotice } from '@airbrake/browser'

/* What an error report never carries. With each error the notifier sends the page URL and the page's last 20 events:
   console calls with their arguments as given (objects and arrays, serialized whole: the notifier truncates params,
   never context), fetches and XHRs with their URLs, navigations. A sign-in callback's URL holds the OAuth code and
   state, an authorize URL a login_hint (an email), a view-as an id_token_hint (an ID token), a launch URL a user and
   password. So every string anywhere in the notice loses those query parameters, URL userinfo and JWTs, and every
   object key naming a token or a credential loses its value. Copies, never edits: history entries are the notifier's
   own records and console arguments the app's live objects.

   And never a report lost to its own redaction: the notifier throws, and sends nothing, when the notice it serializes
   passes 64,000 characters, and it never trims history. So the walk spends a budget of characters on every value it
   keeps (strings included, each cut at MAX_STRING), stops a list or an object with ONE marker where the budget runs out,
   and the history handed back is never longer than HISTORY_MAX, nor longer than the history that came in by more than
   its redaction markers (MARKER_SLACK): oldest entries go first. */

const SECRET_PARAMS = new Set([
  'login_hint',
  'id_token_hint',
  'code',
  'state',
  'access_token',
  'refresh_token',
  'id_token',
  'token',
])
// From a `?` or `#` to where a URL in text ends. Inside, pairs end only at `&` (and the query at `#`), as
// URLSearchParams reads them: a `;` or `?` belongs to the value.
const QUERY = /[?#][^\s"'<>]*/g
// Userinfo after `//` (or `\\`, which a browser reads as `//`), with or without a scheme in front: everything up to the
// LAST `@` before the authority ends (`/`, `\`, `?`, `#`, a space), as the URL parser reads it, so a user or password
// holding an unescaped `@` or `:` (a launch template fills them in unencoded) goes whole. No `//`, no userinfo: an
// email address in prose is left alone.
const USERINFO = /((?:\b[a-z][a-z0-9+.-]*:)?[/\\]{2})[^\s/\\?#"'<>]*@/gi
const JWT = /\beyJ[\w-]+\.[\w-]+\.[\w-]*/g
// Keys compared lower-cased without `_` or `-`; `code` and `state` are too common as keys and are only URL parameters.
const SECRET_KEYS = new Set([
  'loginhint',
  'idtokenhint',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'token',
  'authorization',
  'password',
  'secret',
])
const REDACTED = '[redacted]'
const TRUNCATED = '[truncated]'
const CIRCULAR = '[circular]'
const MAX_DEPTH = 8
// Characters, about as serialized, that one history entry may carry, and each other part of the notice (which the
// notifier itself then truncates, all but context).
const ENTRY_BUDGET = 8_000
const PART_BUDGET = 64_000
// The notifier's own cut for a string in the parts it truncates.
const MAX_STRING = 1024
// Room for the rest of the notice under the notifier's 64,000.
const HISTORY_MAX = 48_000
// What `[redacted]` in place of short values may add to a history that is otherwise only ever cut.
const MARKER_SLACK = 2_000

type Walk = { budget: number; ancestors: Set<object> }

/** The name as URLSearchParams decodes it (`%5F`, `+`), lower-cased. */
function paramName(name: string): string {
  try {
    return (new URLSearchParams(`${name}=`).keys().next().value ?? '').toLowerCase()
  } catch {
    return name.toLowerCase()
  }
}

const redactPairs = (pairs: string) =>
  pairs
    .split('&')
    .map(pair => {
      const equals = pair.indexOf('=')
      return equals > 0 && SECRET_PARAMS.has(paramName(pair.slice(0, equals)))
        ? `${pair.slice(0, equals)}=${REDACTED}`
        : pair
    })
    .join('&')

/** A query and fragment (from `?` or `#`): every pair's value whose name is secret, whole. A fragment holds pairs
 *  itself (`#access_token=…`) or, under this app's hash router, a route and then its query (`#/devices?code=…`). */
function redactSegment(segment: string): string {
  const hash = segment.indexOf('#')
  const query = hash === -1 ? segment : segment.slice(0, hash)
  let result = query ? `?${redactPairs(query.slice(1))}` : ''
  if (hash !== -1) {
    const fragment = segment.slice(hash + 1)
    const routeQuery = fragment.indexOf('?')
    result +=
      '#' +
      (routeQuery !== -1
        ? fragment.slice(0, routeQuery + 1) + redactPairs(fragment.slice(routeQuery + 1))
        : fragment.includes('=')
        ? redactPairs(fragment)
        : fragment)
  }
  return result
}

const redactText = (text: string) =>
  text.replace(USERINFO, `$1${REDACTED}@`).replace(QUERY, redactSegment).replace(JWT, REDACTED)

function read(value: object, key: string): unknown {
  try {
    return (value as Record<string, unknown>)[key]
  } catch {
    return undefined
  }
}

const blank = (value: unknown) => value === undefined || value === null || value === ''

const define = (target: Record<string, unknown>, key: string, value: unknown) =>
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })

/** The value as JSON.stringify would send it, redacted; a marker past the depth, round a cycle, or where the budget
 *  runs out (one for the rest of a list or an object). */
function scrub(value: unknown, depth: number, walk: Walk): unknown {
  if (typeof value === 'string') {
    // Redacted before it is cut, so a cut never leaves part of a secret.
    const text = redactText(value)
    const kept = text.length > MAX_STRING ? `${text.slice(0, MAX_STRING)}...` : text
    walk.budget -= kept.length + 2
    return kept
  }
  if (value === null || typeof value !== 'object' || value instanceof Date) {
    walk.budget -= 8
    return value
  }
  walk.budget -= 2
  if (depth >= MAX_DEPTH) return TRUNCATED
  if (walk.ancestors.has(value)) return CIRCULAR
  walk.ancestors.add(value)
  try {
    const toJSON = read(value, 'toJSON')
    if (typeof toJSON === 'function') return scrub(toJSON.call(value), depth + 1, walk)
    if (Array.isArray(value)) {
      const copy: unknown[] = []
      for (const item of value) {
        if (walk.budget <= 0) {
          copy.push(TRUNCATED)
          break
        }
        copy.push(scrub(item, depth + 1, walk))
      }
      return copy
    }
    const copy: Record<string, unknown> = {}
    for (const key of Object.keys(value)) {
      if (walk.budget <= 0) {
        define(copy, TRUNCATED, TRUNCATED)
        break
      }
      const item = read(value, key)
      walk.budget -= key.length + 4
      // An empty value hides nothing, and the marker would only make the report longer.
      const secret = !blank(item) && SECRET_KEYS.has(key.toLowerCase().replace(/[-_]/g, ''))
      define(copy, key, secret ? REDACTED : scrub(item, depth + 1, walk))
    }
    return copy
  } finally {
    walk.ancestors.delete(value)
  }
}

const scrubbed = (value: unknown, budget = PART_BUDGET) => scrub(value, 0, { budget, ancestors: new Set() })

function serializedLength(value: unknown): number {
  try {
    return JSON.stringify(value)?.length ?? 0
  } catch {
    return Infinity
  }
}

/** The newest entries whose JSON fits `limit`, measured as the notifier will serialize them. */
function newestThatFit(entries: unknown[], limit: number): unknown[] {
  const lengths = entries.map(serializedLength)
  let total = 2 + lengths.reduce((sum, length) => sum + length, 0) + Math.max(0, entries.length - 1)
  let start = 0
  while (total > limit && start < entries.length) {
    // The entry, and the comma after it while another entry follows.
    total -= lengths[start] + (start < entries.length - 1 ? 1 : 0)
    start++
  }
  return entries.slice(start)
}

/** An Airbrake filter: the notice with nothing in it that names a person or unlocks anything, and no longer than it
 *  came. A notice that cannot be checked is dropped (null), never sent as it was. */
export function redactNotice(notice: INotice): INotice | null {
  try {
    const { history, ...context } = notice.context ?? {}
    const entries = Array.isArray(history)
      ? newestThatFit(
          history.map(entry => scrubbed(entry, ENTRY_BUDGET)),
          Math.min(serializedLength(history) + MARKER_SLACK, HISTORY_MAX)
        )
      : undefined
    return {
      ...notice,
      errors: scrubbed(notice.errors) as INotice['errors'],
      context: { ...(scrubbed(context) as object), ...(entries ? { history: entries } : {}) },
      params: scrubbed(notice.params),
      session: scrubbed(notice.session),
      environment: scrubbed(notice.environment),
    }
  } catch {
    return null
  }
}
