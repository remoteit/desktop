import { describe, it, expect, vi, afterAll } from 'vitest'
import { INotice, Notifier } from '@airbrake/browser'

import { redactNotice } from './redactNotice'

const EMAIL = 'person@example.com'
const ID_TOKEN = 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJzdWJfMSJ9.c2lnbmF0dXJl'
const AUTHORIZE = `https://login.remote.it/authorize?client_id=remoteit_desktop&login_hint=${encodeURIComponent(
  EMAIL
)}&state=st4te&code_challenge=ch4llenge`
const VIEW_AS = `https://login.remote.it/elevate/launch?user=u&id_token_hint=${ID_TOKEN}`
const SECRETS = [EMAIL, encodeURIComponent(EMAIL), ID_TOKEN, 'st4te', 'c0de', 'hunter2', 'at0ken', 'rt0ken']

const leaks = (value: unknown) => SECRETS.filter(secret => JSON.stringify(value).includes(secret))

describe('redactNotice', () => {
  it("strips a sign-in callback's code and state from the reported URL and navigation history", () => {
    const shared = { type: 'location', from: '/?code=abc123&state=xyz&next=1', to: '/' }
    const notice = redactNotice({
      errors: [],
      context: {
        url: 'http://127.0.0.1:29999/?state=xyz&code=abc123#/devices',
        history: [shared, { type: 'xhr', method: 'POST', url: 'https://login.remote.it/token', statusCode: 200 }],
      },
    })!

    expect(notice.context.url).toBe('http://127.0.0.1:29999/?state=[redacted]&code=[redacted]#/devices')
    expect(notice.context.history[0]).toEqual({
      type: 'location',
      from: '/?code=[redacted]&state=[redacted]&next=1',
      to: '/',
    })
    expect(notice.context.history[1].statusCode).toBe(200)
    expect(shared.from).toBe('/?code=abc123&state=xyz&next=1')
  })

  // The shapes the notifier's instrumentation records (scope.pushHistory): a console call keeps its arguments array.
  it('reaches into console arguments, nested objects and arrays, without touching the logged objects', () => {
    const date = new Date(0)
    const logged = { url: AUTHORIZE, nested: { list: [VIEW_AS, { idTokenHint: ID_TOKEN, keep: 'k' }] } }
    const notice: INotice = {
      errors: [{ type: 'Error', message: `failed at ${AUTHORIZE}`, backtrace: [] }],
      context: {
        severity: 'error',
        history: [
          { type: 'log', severity: 'log', arguments: ['WINDOW OPEN', logged], date },
          {
            type: 'log',
            severity: 'error',
            arguments: ['URL error:', {}, { url: 'ssh://admin:hunter2@10.0.0.5:22' }],
            date,
          },
          { type: 'xhr', method: 'GET', url: 'https://api.example/x#access_token=at0ken&refresh_token=rt0ken', date },
        ],
        url: 'https://app.remote.it/?code=c0de',
      },
      params: { info: { componentStack: 'at Thing' } },
      environment: {},
      session: { access_token: 'at0ken' },
    }

    const redacted = redactNotice(notice)!

    expect(leaks(redacted)).toEqual([])
    expect(redacted.context.history[0]).toEqual({
      type: 'log',
      severity: 'log',
      date,
      arguments: [
        'WINDOW OPEN',
        {
          url: 'https://login.remote.it/authorize?client_id=remoteit_desktop&login_hint=[redacted]&state=[redacted]&code_challenge=ch4llenge',
          nested: {
            list: [
              'https://login.remote.it/elevate/launch?user=u&id_token_hint=[redacted]',
              { idTokenHint: '[redacted]', keep: 'k' },
            ],
          },
        },
      ],
    })
    expect(redacted.context.history[1].arguments[2]).toEqual({ url: 'ssh://[redacted]@10.0.0.5:22' })
    expect(redacted.params).toEqual({ info: { componentStack: 'at Thing' } })
    expect(redacted.context.severity).toBe('error')
    // The app's own objects and the notifier's records are left as they were.
    expect(logged.url).toBe(AUTHORIZE)
    expect(notice.context.history[0].arguments[1]).toBe(logged)
  })

  it('serializes what JSON would (toJSON), and stops at cycles, depth and size instead of throwing', () => {
    const cyclic: Record<string, unknown> = { url: VIEW_AS }
    cyclic.self = cyclic
    let deep: Record<string, unknown> = { token: 'at0ken' }
    for (let i = 0; i < 20; i++) deep = { deep }
    const hostile = {
      get boom() {
        throw new Error('getter')
      },
    }
    const axiosLike = {
      toJSON: () => ({ config: { url: AUTHORIZE, headers: { Authorization: `Bearer ${ID_TOKEN}` } } }),
    }
    const notice = redactNotice({
      errors: [],
      context: {
        history: [
          {
            type: 'log',
            severity: 'error',
            arguments: [cyclic, deep, hostile, axiosLike, new URL(VIEW_AS), Array(10_000).fill(VIEW_AS)],
          },
        ],
      },
    })!

    expect(leaks(notice)).toEqual([])
    const [c, , h, a, u] = notice.context.history[0].arguments
    expect(c.self).toBe('[circular]')
    expect(h).toEqual({})
    expect(a.config.headers.Authorization).toBe('[redacted]')
    expect(u).toBe('https://login.remote.it/elevate/launch?user=u&id_token_hint=[redacted]')
    expect(JSON.stringify(notice)).toContain('[truncated]')
  })

  it('redacts a whole parameter value, as URLSearchParams reads it', () => {
    const text = [
      'https://app.remote.it/?code=c0de;st4te?x&state=st4te;c0de&keep=1',
      'https://app.remote.it/#/devices?code=c0de;x&next=2',
      'https://app.remote.it/cb?login%5Fhint=person%40example.com&id+token=1',
      'see #access_token=at0ken&refresh_token=rt0ken done',
    ].join(' ')
    const notice = redactNotice({ errors: [], context: { url: text } })!
    expect(notice.context.url).toBe(
      [
        'https://app.remote.it/?code=[redacted]&state=[redacted]&keep=1',
        'https://app.remote.it/#/devices?code=[redacted]&next=2',
        'https://app.remote.it/cb?login%5Fhint=[redacted]&id+token=1',
        'see #access_token=[redacted]&refresh_token=[redacted] done',
      ].join(' ')
    )
    expect(leaks(notice)).toEqual([])
  })

  it('removes userinfo however a browser would read it', () => {
    const urls = [
      'ssh://admin:hunter2@10.0.0.5',
      'https:\\\\admin:hunter2@host/x',
      ' //admin:hunter2@host/x',
      '\\\\admin:hunter2@host',
      'HtTpS://admin:hunter2@host',
    ]
    const notice = redactNotice({ errors: [], context: { history: [{ type: 'log', arguments: urls }] } })!
    expect(leaks(notice)).toEqual([])
    expect(notice.context.history[0].arguments[0]).toBe('ssh://[redacted]@10.0.0.5')
  })

  // The URL parser ends userinfo at the LAST `@` of the authority; a launch template fills a user or password in unencoded.
  it.each([
    ['ssh://person@example.com:hunter2@host', 'ssh://[redacted]@host'],
    ['ssh://admin:p@ss:w0rd!$%&*@10.0.0.5:22/x', 'ssh://[redacted]@10.0.0.5:22/x'],
    ['vnc://a:b@c@host:5900?x=y#z', 'vnc://[redacted]@host:5900?x=y#z'],
    [
      'two: ssh://person@example.com:hunter2@h1, then https://u:hunter2@h2/p?mail=a@b.com done',
      'two: ssh://[redacted]@h1, then https://[redacted]@h2/p?mail=a@b.com done',
    ],
    ['https:\\\\u@x:hunter2@host\\path', 'https:\\\\[redacted]@host\\path'],
    ['write to a@b.com or person@example.com:hunter2', 'write to a@b.com or person@example.com:hunter2'],
    ['mailto:a@b.com', 'mailto:a@b.com'],
    ['https://host/p/a@b.com', 'https://host/p/a@b.com'],
  ])('redacts userinfo through the last @: %s', (text, expected) => {
    const notice = redactNotice({ errors: [], context: { history: [{ type: 'log', arguments: [text] }] } })!
    expect(notice.context.history[0].arguments[0]).toBe(expected)
  })

  // The notifier throws, sending nothing, past 64,000 characters, and never trims history itself.
  it.each([
    ['3,500 objects with an empty token', () => Array.from({ length: 3500 }, () => ({ token: '' }))],
    ['10,000 empty objects', () => Array.from({ length: 10_000 }, () => ({}))],
    ['10,000 long strings', () => Array(10_000).fill(VIEW_AS)],
  ])('never makes a report longer: %s', (_, make) => {
    const original: INotice = {
      errors: [{ type: 'Error', message: 'boom', backtrace: [] }],
      context: { severity: 'error', history: [{ type: 'log', severity: 'log', arguments: ['BIG', make()] }] },
      params: {},
      environment: {},
      session: {},
    }
    const before = JSON.stringify(original.context.history).length
    const notice = redactNotice(original)!
    const after = JSON.stringify(notice.context.history).length
    expect(after).toBeLessThanOrEqual(before)
    expect(JSON.stringify(notice).length).toBeLessThan(64_000)
    // One marker for everything left out, not one per element.
    expect(JSON.stringify(notice).match(/\[truncated\]/g)?.length ?? 0).toBeLessThanOrEqual(1)
    expect(leaks(notice)).toEqual([])
  })

  it('keeps the newest entries when the history would not fit', () => {
    const entry = (n: number) => ({
      type: 'log',
      severity: 'log',
      arguments: Array(7).fill(`${n}`.padStart(1000, 'x')),
    })
    const history = Array.from({ length: 20 }, (_, n) => entry(n))
    const notice = redactNotice({ errors: [], context: { history } })!
    const kept = notice.context.history
    expect(kept.at(-1)).toEqual(history[19])
    expect(kept.length).toBeLessThan(20)
    expect(JSON.stringify(kept).length).toBeLessThanOrEqual(48_000)
  })

  it('works on a notice with no context', () => {
    expect(redactNotice({ errors: [] })).toMatchObject({ errors: [], context: {} })
  })
})

// The installed notifier end to end: its console instrumentation records the call, its filters build the notice, ours
// runs last, as ErrorBoundary adds it, and the reporter gets what would be sent.
describe('the notifier with redactNotice', () => {
  const methods = {
    log: console.log,
    error: console.error,
    warn: console.warn,
    info: console.info,
    debug: console.debug,
  }
  afterAll(() => Object.assign(console, methods))

  it('sends no console argument with a login_hint, an ID token or userinfo', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const sent: INotice[] = []
    const airbrake = new Notifier({
      projectId: 1,
      projectKey: 'key',
      environment: 'production',
      remoteConfig: false,
      reporter: notice => {
        sent.push(notice)
        return Promise.resolve(notice)
      },
    })
    airbrake.addFilter(redactNotice)

    console.log('WINDOW OPEN', { url: AUTHORIZE, windowName: undefined, external: undefined })
    console.error('URL error:', new Error('no handler'), { url: VIEW_AS })
    console.log('LAUNCH', ['ssh://admin:hunter2@10.0.0.5:22'])
    await airbrake.notify(new Error('boom in a test'))
    airbrake.close()

    expect(sent).toHaveLength(1)
    const history = sent[0].context.history
    expect(history.map((entry: { type: string }) => entry.type)).toEqual(['log', 'log', 'log'])
    expect(history[0].arguments[1].url).toContain('login_hint=[redacted]')
    expect(leaks(sent[0])).toEqual([])
  })

  it('still sends a report whose history held 10,000 empty objects', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const sent: INotice[] = []
    const airbrake = new Notifier({
      projectId: 1,
      projectKey: 'key',
      environment: 'production',
      remoteConfig: false,
      reporter: notice => {
        sent.push(notice)
        return Promise.resolve(notice)
      },
    })
    airbrake.addFilter(redactNotice)
    console.log(
      'BIG',
      Array.from({ length: 10_000 }, () => ({}))
    )
    await airbrake.notify(new Error('boom with a big history'))
    airbrake.close()
    expect(sent).toHaveLength(1)
  })
})
