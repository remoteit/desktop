import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// agentURL() resolves the agent service base per request; isolate it from the store and the
// heavy oidc/constants modules it pulls in at import time.
const state: { ui: { apis: { agentURL?: string; switchApi?: boolean; customTarget?: boolean } } } = {
  ui: { apis: {} },
}
const { unauthorized, oidcAuthorized, oidcAuthorizationEndpoint } = vi.hoisted(() => ({
  unauthorized: vi.fn(),
  oidcAuthorizationEndpoint: vi.fn(),
  // Stands in for the oidc request wrapper: hands the sender no auth and returns its outcome.
  oidcAuthorized: vi.fn((_m: string, _u: string, _r: string, send: (auth: object) => Promise<unknown>) => send({})),
}))
vi.mock('../store', () => ({ store: { getState: () => state, dispatch: { chat: { unauthorized } } } }))
vi.mock('./oidc', () => ({
  oidcAuthorized,
  oidcAuthorizationEndpoint,
  // Stands in for decoding the token: the subject is whatever follows the scheme
  oidcTokenSubject: (authorization?: string) => authorization?.split(' ')[1],
  fetchAnswer: vi.fn(),
}))
vi.mock('../constants', () => ({ OAUTH_AGENT_RESOURCE: 'https://agent.remote.it', AGENT_URL: '/agent' }))

import {
  agentURL,
  isSecureAgentURL,
  streamChat,
  AgentStreamEndedError,
  AgentNotLicensedError,
  UsageLimitError,
  AgentAuthError,
  BackgroundEnrollmentError,
  startBackgroundEnrollment,
} from './agent'

beforeEach(() => {
  state.ui.apis = {}
})

describe('isSecureAgentURL', () => {
  it('accepts https only (CSP blocks plain http)', () => {
    expect(isSecureAgentURL('https://agent.dev.remote.it')).toBe(true)
    expect(isSecureAgentURL('http://agent.dev.remote.it')).toBe(false)
    expect(isSecureAgentURL('agent.dev.remote.it')).toBe(false)
  })
})

describe('agentURL', () => {
  it('honors a valid https override, trailing slash stripped', () => {
    state.ui.apis = { switchApi: true, customTarget: true, agentURL: 'https://my-agent.example.com/' }
    expect(agentURL()).toBe('https://my-agent.example.com')
  })

  it('ignores a saved override unless Custom is the API target, a registered target included', () => {
    for (const apis of [{ switchApi: false }, { switchApi: true }, { switchApi: true, customTarget: false }]) {
      state.ui.apis = { ...apis, agentURL: 'https://my-agent.example.com' }
      expect(agentURL()).toBe('/agent')
    }
  })

  it('ignores a non-https override and an unset override alike — falling back to the built-in', () => {
    // No toggle any more: a plain field controls it, but only when the value is a valid https URL.
    const fallback = agentURL() // unset
    state.ui.apis = { switchApi: true, customTarget: true, agentURL: 'http://insecure.example.com' }
    expect(agentURL()).toBe(fallback) // non-https override is ignored
    expect(fallback).not.toContain('insecure') // the fallback is the built-in, never the override
  })
})

/* The turn arrives as SSE. The spec allows CRLF, LF or CR line endings; the parser used to
   recognise only '\n\n', so a CRLF server delivered nothing and every turn finished empty. */
describe('streamChat — SSE framing', () => {
  // A 200 whose body streams the given chunks, one read each
  const sseResponse = (chunks: string[]) => {
    const encoder = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        chunks.forEach(chunk => controller.enqueue(encoder.encode(chunk)))
        controller.close()
      },
    })
    return new Response(body, { status: 200 })
  }
  // Runs a stream to the end, returning the delivered events and the terminal outcome
  const run = async (chunks: string[]) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse(chunks)))
    const events: unknown[] = []
    const outcome = await streamChat({ conversationId: 'c', text: 'hi', onEvent: event => events.push(event) })
      .then(() => 'completed' as const)
      .catch((error: unknown) => error)
    return { events, outcome }
  }
  const collect = async (chunks: string[]) => {
    const { events, outcome } = await run(chunks)
    expect(outcome).toBe('completed')
    return events
  }
  const turn = { type: 'turn', turnId: 't1' }
  const done = { type: 'done', stopReason: null }
  afterEach(() => vi.unstubAllGlobals())

  it('parses LF-delimited events (the baseline)', async () => {
    const events = await collect(['event: turn\ndata: {"turnId":"t1"}\n\nevent: done\ndata: {"stopReason":null}\n\n'])
    expect(events).toEqual([turn, done])
  })

  it('parses CRLF-delimited events identically', async () => {
    const events = await collect([
      'event: turn\r\ndata: {"turnId":"t1"}\r\n\r\nevent: done\r\ndata: {"stopReason":null}\r\n\r\n',
    ])
    expect(events).toEqual([turn, done])
  })

  it('handles a CRLF torn across reads — CR ending one chunk, LF opening the next', async () => {
    const events = await collect([
      'event: turn\r\ndata: {"turnId":"t1"}\r',
      '\n\r\nevent: done\r\ndata: {"stopReason":null}\r\n\r\n',
    ])
    expect(events).toEqual([turn, done])
  })

  it('delivers a final event the server closed on without a trailing blank line', async () => {
    const events = await collect(['event: turn\ndata: {"turnId":"t1"}\n\nevent: done\ndata: {"stopReason":null}'])
    expect(events).toEqual([turn, done])
  })

  /* A clean close with no done/error is a cut-off — a proxy idle timeout on a long turn, say.
     It used to resolve like a completion, leaving a truncated answer looking finished with
     the composer open for another send. */
  it('reports a clean EOF with no terminal event as a cut-off, after delivering what arrived', async () => {
    const { events, outcome } = await run([
      'event: turn\ndata: {"turnId":"t1"}\n\nevent: text_delta\ndata: {"text":"half an"}\n\n',
    ])
    expect(events).toEqual([turn, { type: 'text_delta', text: 'half an' }])
    expect(outcome).toBeInstanceOf(AgentStreamEndedError)
  })

  it('drops a torn tail rather than surfacing a parse error — and reports the cut-off', async () => {
    const { events, outcome } = await run([
      'event: turn\ndata: {"turnId":"t1"}\n\nevent: text_delta\ndata: {"text":"tru',
    ])
    expect(events).toEqual([turn])
    expect(outcome).toBeInstanceOf(AgentStreamEndedError)
  })

  it('an error event is terminal too (no cut-off on top of a reported failure)', async () => {
    const events = await collect(['event: turn\ndata: {"turnId":"t1"}\n\nevent: error\ndata: {"message":"boom"}\n\n'])
    expect(events).toEqual([turn, { type: 'error', message: 'boom' }])
  })
})

describe('streamChat — a refused turn', () => {
  const refuse = (status: number, body: unknown) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })))
    return streamChat({ conversationId: 'c', text: 'hi', onEvent: () => {} })
  }
  afterEach(() => vi.unstubAllGlobals())

  it('throws AgentNotLicensedError on 403 not_licensed', async () => {
    await expect(
      refuse(403, { error: "Remote.It AI isn't enabled for you.", code: 'not_licensed' })
    ).rejects.toBeInstanceOf(AgentNotLicensedError)
  })

  it('throws UsageLimitError with its reset time on usage_limit', async () => {
    const outcome = await refuse(429, {
      error: 'Weekly limit reached',
      code: 'usage_limit',
      resetsAt: '2026-10-23T00:00:00Z',
    }).catch((e: unknown) => e)
    expect(outcome).toBeInstanceOf(UsageLimitError)
    expect((outcome as UsageLimitError).resetsAt).toBe('2026-10-23T00:00:00Z')
  })

  it('keys on the code, not the message', async () => {
    await expect(
      refuse(403, { error: 'Remote.It AI is not available for this account.', code: 'not_licensed' })
    ).rejects.toBeInstanceOf(AgentNotLicensedError)
    const outcome = await refuse(403, { error: "Remote.It AI isn't enabled for you." }).catch((e: unknown) => e)
    expect(outcome).not.toBeInstanceOf(AgentNotLicensedError)
  })

  it('keeps any other 403 a plain request failure', async () => {
    const outcome = await refuse(403, { error: 'Forbidden', code: 'mcp_access' }).catch((e: unknown) => e)
    expect(outcome).not.toBeInstanceOf(AgentNotLicensedError)
    expect((outcome as Error).message).toBe('Agent request failed (403)')
  })
})

/* The DPoP nonce retry lives in oidcAuthorized; the agent's own 401 handling must read only the
   outcome it hands back, so a refusal the retry fixed never marks the chat unauthorized. */
describe('agentRequest — a DPoP nonce refusal', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    oidcAuthorized.mockClear()
    unauthorized.mockReset()
  })

  it('signs over the canonical agent resource, and reads the 401 only after the retry', async () => {
    const refusal = new Response('', { status: 401, headers: { 'DPoP-Nonce': 'n1' } })
    const answered = new Response('event: done\ndata: {"stopReason":null}\n\n', { status: 200 })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(refusal).mockResolvedValueOnce(answered))
    oidcAuthorized.mockImplementationOnce(async (_m, _u, _r, send) => {
      const first = (await send({})) as Response
      return first.status === 401 ? send({}) : first
    })

    await streamChat({ conversationId: 'c', text: 'hi', onEvent: () => {} })
    expect(oidcAuthorized.mock.calls[0].slice(0, 3)).toEqual([
      'POST',
      'https://agent.remote.it/api/conversations/c/messages',
      'https://agent.remote.it',
    ])
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(unauthorized).not.toHaveBeenCalled()
  })

  it('still treats a 401 that survives the retry as the agent refusing the credential', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 401 })))
    await expect(streamChat({ conversationId: 'c', text: 'hi', onEvent: () => {} })).rejects.toThrow(
      'Agent authentication required'
    )
    expect(unauthorized).toHaveBeenCalledTimes(1)
  })
})

/* Enrollment starts from the app, as the signed-in user: an authenticated POST whose answer is
   the AS authorize URL. An agent without that route must fail visibly — never fall back to the
   old browser-only start, which enrolled whichever account the browser held at the AS. */
describe('startBackgroundEnrollment', () => {
  const URL_OK = 'https://login.remote.it/authorize?client_id=svc_ai_agent&state=s'
  const answer = (status: number, body?: unknown) =>
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(body === undefined ? '' : JSON.stringify(body), { status }))
    )
  const reason = (promise: Promise<unknown>) =>
    promise.then(
      () => 'resolved',
      (error: unknown) => (error instanceof BackgroundEnrollmentError ? error.reason : error)
    )

  beforeEach(() => {
    unauthorized.mockReset()
    oidcAuthorizationEndpoint.mockReset().mockResolvedValue('https://login.remote.it/authorize')
  })

  it('POSTs /api/enrollment with the agent-audience token and returns the URL to open', async () => {
    const url = 'https://login.remote.it/authorize?client_id=svc_ai_agent&state=s'
    answer(200, { url })
    await expect(startBackgroundEnrollment()).resolves.toEqual({ url, subject: undefined })
    expect(oidcAuthorized.mock.lastCall?.slice(0, 3)).toEqual([
      'POST',
      'https://agent.remote.it/api/enrollment',
      'https://agent.remote.it',
    ])
    expect(fetch).toHaveBeenCalledWith('/agent/api/enrollment', expect.objectContaining({ method: 'POST' }))
  })

  it('reads an agent without the route (404, 405) as unsupported, and opens nothing of its own', async () => {
    for (const status of [404, 405]) {
      answer(status)
      expect(await reason(startBackgroundEnrollment())).toBe('unsupported')
    }
  })

  it('reads 403 as forbidden; a 5xx or no answer as unreachable; another 4xx as failed', async () => {
    answer(403, { error: 'no' })
    expect(await reason(startBackgroundEnrollment())).toBe('forbidden')
    for (const status of [500, 502, 503]) {
      answer(status, { error: 'Could not start enabling background work' })
      expect(await reason(startBackgroundEnrollment())).toBe('unreachable')
    }
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    expect(await reason(startBackgroundEnrollment())).toBe('unreachable')
    answer(400, { error: 'bad request' })
    expect(await reason(startBackgroundEnrollment())).toBe('failed')
  })

  it("opens only an https page on the configured issuer's authorization origin", async () => {
    for (const url of [
      42,
      'https://',
      'not a url',
      '/relative',
      'javascript:alert(1)',
      'http://login.remote.it/authorize',
      'https://login.remote.it.evil.example/authorize',
      'https://evil.example/authorize',
      'https://login.dev.remote.it/authorize',
      // the issuer's own origin, but not its authorize page
      'https://login.remote.it/logout?id_token_hint=x',
      'https://login.remote.it/authorize/extra',
      'https://login.remote.it/',
    ]) {
      answer(200, { url })
      expect(await reason(startBackgroundEnrollment())).toBe('failed')
    }
    for (const body of [{}, null, 42, 'https://login.remote.it/authorize', [URL_OK]]) {
      answer(200, body)
      expect(await reason(startBackgroundEnrollment())).toBe('failed')
    }
  })

  it('says whose token the request carried: the last send, after a nonce retry', async () => {
    answer(200, { url: URL_OK })
    oidcAuthorized.mockImplementationOnce(async (_m, _u, _r, send) => {
      await send({ authorization: 'DPoP sub-a' })
      return send({ authorization: 'DPoP sub-b' })
    })
    await expect(startBackgroundEnrollment()).resolves.toEqual({ url: URL_OK, subject: 'sub-b' })
  })

  it('opens nothing when the issuer cannot be discovered', async () => {
    oidcAuthorizationEndpoint.mockRejectedValue(new Error('discovery unreachable'))
    answer(200, { url: 'https://login.remote.it/authorize' })
    expect(await reason(startBackgroundEnrollment())).toBe('failed')
  })

  it('hands its signal to the request, and an aborted request is unreachable', async () => {
    const controller = new AbortController()
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_, reject) =>
            init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
          )
      )
    )
    const pending = reason(startBackgroundEnrollment(controller.signal))
    controller.abort()
    expect(await pending).toBe('unreachable')
  })

  it('keeps a 401 the agent refusal every call reports', async () => {
    answer(401, { code: 'reauth_required' })
    await expect(startBackgroundEnrollment()).rejects.toBeInstanceOf(AgentAuthError)
    expect(unauthorized).toHaveBeenCalledTimes(1)
  })
})
