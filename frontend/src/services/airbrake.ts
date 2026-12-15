import { INotice, Notifier } from '@airbrake/browser'
import { AIRBRAKE_ID, AIRBRAKE_KEY } from '../constants'
import browser from './browser'

// A sign-in callback's URL carries the OAuth code and state, and Airbrake reports the page URL and its navigation history.
const OAUTH_PARAMS = /([?&](?:code|state)=)[^&#]*/g
const redact = (value: unknown) => (typeof value === 'string' ? value.replace(OAUTH_PARAMS, '$1[redacted]') : value)

export function redactOAuthParams(notice: INotice) {
  if (!notice.context) return notice
  notice.context = {
    ...notice.context,
    url: redact(notice.context.url),
    history: notice.context.history?.map((entry: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(entry).map(([key, value]) => [key, redact(value)]))
    ),
  }
  return notice
}

let notifier: Notifier | undefined

// The one notifier, made on first use (the ErrorBoundary's mount): it also reports uncaught errors and unhandled
// rejections, so a second would report each twice.
export function airbrake(): Notifier {
  if (!notifier) {
    notifier = new Notifier({ projectId: AIRBRAKE_ID, projectKey: AIRBRAKE_KEY, environment: browser.environment() })
    notifier.addFilter(redactOAuthParams)
  }
  return notifier
}
