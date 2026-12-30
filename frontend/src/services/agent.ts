/**
 * Client for the ai-agent service (REST + SSE). Conversations are SERVER-side resources
 * now (permitteer docs/remoteit-ai-agent.md D11/Phase 5): each turn sends only the NEW
 * message; the server owns the durable transcript and journals every turn, so this
 * client's copy is a display cache, not the record.
 *
 * Auth rides the FIRST-PARTY session (permitteer docs/remoteit-ai-agent.md D2): every
 * request carries an agent-audience token from the oidc machinery plus a DPoP proof —
 * signed over the CANONICAL resource URL (audience + path), which is what the agent's
 * edge checks regardless of the proxy or override actually transporting the request.
 * No agent-specific credentials exist anywhere anymore.
 */
import { store } from '../store'
import { httpsOnly } from '../helpers/utilHelper'
import { oidcAuthorized, fetchAnswer, oidcAuthorizationEndpoint, oidcTokenSubject } from './oidc'
import { OAUTH_AGENT_RESOURCE, AGENT_URL } from '../constants'

/* The override must be https — the app's CSP blocks plain http. Shared with
   the Test Settings validation so what saves is exactly what engages. */
export const isSecureAgentURL = (url: string): boolean => !!httpsOnly(url)

/* Base URL for the agent service, resolved per request. A Test UI override wins while the API
   target is Custom (Test Settings → API Target, https only); otherwise the build's AGENT_URL. */
export function agentURL(): string {
  const { agentURL: override, customTarget } = store.getState().ui.apis
  if (customTarget && override && isSecureAgentURL(override)) return override.replace(/\/+$/, '')
  return AGENT_URL
}

/* The agent rejected our credential (401 reauth_required) — sign in again */
export class AgentAuthError extends Error {
  constructor() {
    super('Agent authentication required')
  }
}

/* The stream closed cleanly before a terminal event (done / error) — the server or an
   intermediary (a proxy idle timeout on a long turn, say) ended it mid-answer. Without this
   the turn resolved normally and a truncated answer looked complete. */
export class AgentStreamEndedError extends Error {
  constructor() {
    super('Agent stream ended before the turn completed')
    this.name = 'AgentStreamEndedError'
  }
}

/* A usage window (session/weekly) or the fleet is spent — the turn was refused before it ran.
   Carries when it resets so the UI can say "resets at 4:30pm". */
export class UsageLimitError extends Error {
  constructor(message: string, readonly resetsAt: string | null) {
    super(message)
  }
}

/* The signed-in user does not hold the ai-agent licence (403 not_licensed) — the turn was refused
   before it ran, so this window's view of the licence is stale. */
export class AgentNotLicensedError extends Error {
  constructor() {
    super('Remote.It Agent is not licensed for this user')
    this.name = 'AgentNotLicensedError'
  }
}

/* Every call to the agent: the URL off agentURL(), the token minted for the agent AUDIENCE
   (signed over the canonical resource, not the transport — a proxy or an override must not
   break the proof), and a 401 as AgentAuthError. That refusal is the one server fact the chat
   acts on, so it is recorded here (models/chat unauthorized) for every endpoint — the callers
   add only what their own screen should say — rather than at whichever catch remembered to.
   A 401 asking for a DPoP nonce is not that fact: oidcAuthorized resends the request with a new
   proof first, and only a refusal that survives it lands here. The nonce is the canonical
   resource's, the server the proof is checked by. */
async function agentRequest(
  method: string,
  path: string,
  init: { body?: unknown; signal?: AbortSignal; sentAs?: (subject: string | undefined) => void } = {}
): Promise<Response> {
  const response = await oidcAuthorized(
    method,
    `${OAUTH_AGENT_RESOURCE}${path}`,
    OAUTH_AGENT_RESOURCE,
    auth => {
      // Whose token this send carries (a nonce retry resends; the last send is the answer's)
      init.sentAs?.(oidcTokenSubject(auth.authorization))
      return fetch(`${agentURL()}${path}`, {
        method,
        headers: { ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...auth },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        signal: init.signal,
      })
    },
    fetchAnswer
  )
  if (response.status === 401) {
    store.dispatch.chat.unauthorized()
    throw new AgentAuthError()
  }
  return response
}

export type AgentEvent =
  | { type: 'turn'; turnId: string }
  | { type: 'text_delta'; text: string }
  | { type: 'tool_call_start'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_call_result'; id: string; name: string; result: string; isError: boolean; durationMs: number }
  | { type: 'confirmation_required'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'done'; stopReason: string | null }
  | { type: 'error'; message: string }

export type OrgSelection = { id: string; name: string }

/* Stream one chat turn: the NEW message only. Events arrive as SSE, opening with
   `turn {turnId}` — the id confirm() addresses. */
export async function streamChat(options: {
  conversationId: string
  text: string
  org?: OrgSelection
  signal?: AbortSignal
  onEvent: (event: AgentEvent) => void
}): Promise<void> {
  const { conversationId, text, org, signal, onEvent } = options
  const path = `/api/conversations/${encodeURIComponent(conversationId)}/messages`
  const response = await agentRequest('POST', path, { body: org ? { text, org } : { text }, signal })
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string; code?: string; resetsAt?: string }
    if (body.code === 'usage_limit')
      throw new UsageLimitError(body.error || 'Usage limit reached', body.resetsAt ?? null)
    if (body.code === 'not_licensed') throw new AgentNotLicensedError()
  }
  if (!response.ok || !response.body) throw new Error(`Agent request failed (${response.status})`)

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let terminal = false // a done or error event closed the turn — anything else at EOF is a cut-off
  const deliver = (block: string) => {
    let event = 'message'
    const dataLines: string[] = []
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
    }
    if (!dataLines.length) return
    if (event === 'done' || event === 'error') terminal = true
    onEvent({ type: event, ...JSON.parse(dataLines.join('\n')) } as AgentEvent)
  }
  /* An event ends at a blank line. SSE permits CRLF, LF or CR line endings, so normalise to LF
     before looking for it — a CRLF server would otherwise never produce the '\n\n' we search
     for, and every turn would finish silently empty. A CR at the very end of the buffer may be
     the first half of a CRLF split across reads, so it is held back for the next read. */
  const drain = (final = false) => {
    const hold = !final && buffer.endsWith('\r') ? '\r' : ''
    buffer = buffer.slice(0, buffer.length - hold.length).replace(/\r\n?/g, '\n') + hold
    let index: number
    while ((index = buffer.indexOf('\n\n')) !== -1) {
      deliver(buffer.slice(0, index))
      buffer = buffer.slice(index + 2)
    }
    // EOF: an event the server closed on without a trailing blank line is still an event.
    // EventSource discards it because it cannot know whether it is complete; our payloads are
    // JSON, so a successful parse IS that check — and a torn tail is dropped, not surfaced as
    // a parse error over a turn the user already watched finish.
    if (final && buffer.trim()) {
      try {
        deliver(buffer)
      } catch {
        /* truncated mid-event */
      }
      buffer = ''
    }
  }
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    drain()
  }
  buffer += decoder.decode() // flush a multi-byte sequence still pending in the decoder
  drain(true)
  // A clean close with no terminal event is a cut-off, not a completion. (A Stop never lands
  // here: aborting rejects reader.read() with an AbortError, which the caller ignores.)
  if (!terminal) throw new AgentStreamEndedError()
}

/* Approve or deny a write tool the agent paused on — addressed to the TURN */
export async function confirmTool(options: { turnId: string; toolUseId: string; approved: boolean }): Promise<void> {
  const path = `/api/turns/${encodeURIComponent(options.turnId)}/confirm`
  const response = await agentRequest('POST', path, {
    body: { toolUseId: options.toolUseId, approved: options.approved },
  })
  if (!response.ok) throw new Error(`Confirm failed (${response.status})`)
}

export type AgentHealth = 'ok' | 'unauthorized' | 'unreachable'

export async function agentHealth(): Promise<AgentHealth> {
  try {
    const response = await agentRequest('GET', '/api/health')
    if (!response.ok) return 'unreachable'
    const body = (await response.json()) as { ok?: boolean }
    return body.ok ? 'ok' : 'unreachable'
  } catch (error) {
    return error instanceof AgentAuthError ? 'unauthorized' : 'unreachable'
  }
}

export type ConversationSummary = { id: string; title: string | null; createdAt: string; updatedAt: string }

/* The user's conversations, newest first (D11) — the history picker's source. */
export async function listConversations(): Promise<ConversationSummary[]> {
  const response = await agentRequest('GET', '/api/conversations')
  // Don't turn a service failure (403/5xx) into an empty list — loadConversations would
  // overwrite the last-known history as though the user had none. Throw so its catch keeps it.
  if (!response.ok) throw new Error(`listConversations: ${response.status}`)
  return ((await response.json()) as { conversations: ConversationSummary[] }).conversations
}

/* The server-side transcript (D11) — the durable copy this client's display caches. */
export async function fetchConversation(
  conversationId: string
): Promise<{ title: string | null; messages: Array<{ role: string; content: string }> } | null> {
  const path = `/api/conversations/${encodeURIComponent(conversationId)}`
  const response = await agentRequest('GET', path)
  // null means GONE (callers clear the local copy). An auth/service failure is NOT a deletion —
  // throw it so callers preserve the transcript and report, instead of discarding a live chat.
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`fetchConversation: ${response.status}`)
  return (await response.json()) as { title: string | null; messages: Array<{ role: string; content: string }> }
}

/* The delete that actually deletes (D9): messages, turns, journal all cascade server-side. */
export async function deleteConversation(conversationId: string): Promise<boolean> {
  const path = `/api/conversations/${encodeURIComponent(conversationId)}`
  return (await agentRequest('DELETE', path)).ok
}

// Usage meter (permitteer docs/usage-limits.md D6).

export type UsageWindow = {
  limitUsd: number
  spentUsd: number
  remainingUsd: number
  resetsAt: string | null
  unlimited: boolean
}
export type Usage = { session: UsageWindow; weekly: UsageWindow }

/* The user's two usage windows in dollars — drives the header meter. null on any failure. */
export async function fetchUsage(): Promise<Usage | null> {
  try {
    const response = await agentRequest('GET', '/api/usage')
    if (!response.ok) return null
    return (await response.json()) as Usage
  } catch {
    return null
  }
}

// Background work (permitteer docs/remoteit-ai-agent.md D6/Phase 6).

/* Why background work could not be enabled. `unsupported`: the agent has no app-started
   enrollment yet (no POST route, so 404/405) — there is deliberately no fallback to its old
   browser-only start, which carried no identity and enrolled whichever account the browser held
   at the AS. `forbidden`: the agent refused this user (403). `unreachable`: no answer, or the
   agent failed (5xx). `failed`: the agent answered, but with nothing the app can use — another
   4xx, or no consent URL on this stage's AS. A refused token is AgentAuthError, as for every
   call. */
export class BackgroundEnrollmentError extends Error {
  constructor(readonly reason: 'unsupported' | 'forbidden' | 'unreachable' | 'failed') {
    super(`Background work could not be enabled (${reason})`)
    this.name = 'BackgroundEnrollmentError'
  }
}

/* Starts enrollment as the signed-in user: the agent verifies who is asking (the same
   agent-audience token as every call), pins the flow to them, and answers the AS authorize URL
   the browser must visit to consent. That URL names the user (login_hint), so it is never
   logged. `subject` is whose token the request carried — the account the flow is pinned to,
   which the caller must check is the one it shows. `signal` ends the request (the caller gave
   up); an aborted request is `unreachable`. */
export async function startBackgroundEnrollment(
  signal?: AbortSignal
): Promise<{ url: string; subject: string | undefined }> {
  let response: Response
  let subject: string | undefined
  try {
    response = await agentRequest('POST', '/api/enrollment', { signal, sentAs: sent => (subject = sent) })
  } catch (error) {
    if (error instanceof AgentAuthError) throw error
    throw new BackgroundEnrollmentError('unreachable')
  }
  if (response.status === 404 || response.status === 405) throw new BackgroundEnrollmentError('unsupported')
  if (response.status === 403) throw new BackgroundEnrollmentError('forbidden')
  if (response.status >= 500) throw new BackgroundEnrollmentError('unreachable')
  if (!response.ok) throw new BackgroundEnrollmentError('failed')
  const body: unknown = await response.json().catch(() => undefined)
  const url = body && typeof body === 'object' ? (body as { url?: unknown }).url : undefined
  if (typeof url !== 'string' || !(await isAuthorizationURL(url))) throw new BackgroundEnrollmentError('failed')
  return { url, subject }
}

/* The consent page must be THIS stage's authorize page. The agent is reached through a configurable
   URL, and what it answers opens as the Remote.It sign-in carrying the user's email and the flow's
   state: so https, and the authorization endpoint discovered from the app's own issuer (the stage
   that issues every token the app holds) — its origin and path; only the query is the agent's. No
   discovery means no check, so no page. */
async function isAuthorizationURL(url: string): Promise<boolean> {
  try {
    const target = new URL(url)
    const endpoint = new URL(await oidcAuthorizationEndpoint())
    return target.protocol === 'https:' && target.origin === endpoint.origin && target.pathname === endpoint.pathname
  } catch {
    return false
  }
}

export async function backgroundStatus(signal?: AbortSignal): Promise<boolean> {
  try {
    const response = await agentRequest('GET', '/api/enrollment', { signal })
    if (!response.ok) return false
    return ((await response.json()) as { enrolled?: boolean }).enrolled === true
  } catch {
    return false
  }
}

/* Best-effort: revokes the agent's stored grant at the AS and empties its vault.
   Called from Background-work settings and from explicit sign-out (plan D8). */
export async function backgroundDisable(): Promise<void> {
  try {
    await agentRequest('DELETE', '/api/enrollment')
  } catch {
    /* best-effort by design */
  }
}
