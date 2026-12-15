import React, { Component, ErrorInfo } from 'react'
import { AIRBRAKE_ID, AIRBRAKE_KEY } from '../constants'
import { INotice, Notifier } from '@airbrake/browser'
import { version } from '../helpers/versionHelper'
import { Store } from '../store'
import browser from '../services/browser'

/* What an error report never carries. With each error the notifier sends the page URL and the page's last 20 events:
   console calls with their arguments as given (objects and arrays, serialized whole: the notifier truncates params,
   never context), fetches and XHRs with their URLs, navigations. A sign-in callback's URL holds the OAuth code and
   state, an authorize URL a login_hint (an email), a view-as an id_token_hint (an ID token), a launch URL a user and
   password. So every string anywhere in the notice loses those query parameters, URL userinfo and JWTs, and every
   object key naming a token or a credential loses its value. Copies, never edits: history entries are the notifier's
   own records and console arguments the app's live objects. */
const PARAM =
  /([?&#;](?:login_hint|id_token_hint|code|state|access_token|refresh_token|id_token|token)=)[^&#;\s"'<>]*/gi
const USERINFO = /(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/?#@"'<>]*@/gi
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
const MAX_DEPTH = 8
const MAX_NODES = 5000

type Walk = { budget: number; ancestors: Set<object> }

const redactText = (text: string) =>
  text.replace(PARAM, `$1${REDACTED}`).replace(USERINFO, `$1${REDACTED}@`).replace(JWT, REDACTED)

function read(value: object, key: string): unknown {
  try {
    return (value as Record<string, unknown>)[key]
  } catch {
    return undefined
  }
}

/** The value as JSON.stringify would send it, redacted. Past the depth or node budget, or round a cycle, a marker. */
function scrub(value: unknown, depth: number, walk: Walk): unknown {
  if (typeof value === 'string') return redactText(value)
  if (value === null || typeof value !== 'object' || value instanceof Date) return value
  if (depth >= MAX_DEPTH || --walk.budget < 0) return '[truncated]'
  if (walk.ancestors.has(value)) return '[circular]'
  walk.ancestors.add(value)
  try {
    const toJSON = read(value, 'toJSON')
    if (typeof toJSON === 'function') return scrub(toJSON.call(value), depth + 1, walk)
    if (Array.isArray(value)) return value.map(item => scrub(item, depth + 1, walk))
    const copy: Record<string, unknown> = {}
    for (const key of Object.keys(value)) {
      const secret = SECRET_KEYS.has(key.toLowerCase().replace(/[-_]/g, ''))
      Object.defineProperty(copy, key, {
        value: secret ? REDACTED : scrub(read(value, key), depth + 1, walk),
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
    return copy
  } finally {
    walk.ancestors.delete(value)
  }
}

const scrubbed = (value: unknown) => scrub(value, 0, { budget: MAX_NODES, ancestors: new Set() })

/** An Airbrake filter: the notice with nothing in it that names a person or unlocks anything. A notice that cannot be
 *  checked is dropped (null), never sent as it was. */
export function redactNotice(notice: INotice): INotice | null {
  try {
    const { history, ...context } = notice.context ?? {}
    return {
      ...notice,
      errors: scrubbed(notice.errors) as INotice['errors'],
      // Each entry its own budget, so a large logged object cannot leave the rest unchecked.
      context: {
        ...(scrubbed(context) as object),
        ...(Array.isArray(history) ? { history: history.map(scrubbed) } : {}),
      },
      params: scrubbed(notice.params),
      session: scrubbed(notice.session),
      environment: scrubbed(notice.environment),
    }
  } catch {
    return null
  }
}

type ErrorBoundaryProps = {
  store?: Store
  children: React.ReactNode
}

type ErrorBoundaryState = {
  hasError: boolean
  error?: Error
  info?: ErrorInfo
  userId?: string
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  private airbrake = new Notifier({
    projectId: AIRBRAKE_ID,
    projectKey: AIRBRAKE_KEY,
    environment: browser.environment(),
  })

  constructor(props: ErrorBoundaryProps) {
    super(props)
    this.state = { hasError: false }
    this.airbrake.addFilter(redactNotice)
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    const userId = this.props.store?.getState().user.id

    this.setState({ hasError: true, error, info, userId })
    this.airbrake.notify({ error, params: { info }, context: { version, userId } })
  }

  render() {
    if (this.state.hasError) {
      return (
        <>
          {this.props.children}
          <div className="error">
            <div className="body">
              <h2>An error occurred!</h2>
              <p>
                <button
                  className="restart"
                  onClick={() => {
                    window.location.hash = ''
                    window.location.reload()
                  }}
                >
                  Restart
                </button>
              </p>
              <p>{this.state.userId && this.state.userId}</p>
              <p>{this.state.error && this.state.error.toString()}</p>
              {this.state.error && (
                <>
                  <h4>Stack trace:</h4>
                  <pre>{this.state.error.stack}</pre>
                </>
              )}
              <button
                className="close"
                onClick={e => {
                  e.preventDefault()
                  this.setState({ hasError: false })
                }}
              >
                +
              </button>
            </div>
          </div>
        </>
      )
    }
    return this.props.children
  }
}
