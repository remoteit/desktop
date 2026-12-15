import { describe, it, expect } from 'vitest'
import { logSafeUrl, urlDestination } from '@common/logSafeUrl'

describe('logSafeUrl', () => {
  it.each([
    [
      'https://login.remote.it/authorize?login_hint=person%40example.com&state=s&code_challenge=c#frag',
      'https://login.remote.it/authorize',
    ],
    ['https://user:pass@app.remote.it:8443/devices/?code=c#/x', 'https://app.remote.it:8443/devices/'],
    ['HTTP://Example.COM', 'http://example.com/'],
    ['ssh://admin:hunter2@10.0.0.5:22', 'ssh:'],
    ['vnc://admin@10.0.0.5:5900', 'vnc:'],
    ['remoteit://authCallback?code=c&state=s', 'remoteit:'],
    ['mailto:person@example.com', 'mailto:'],
    ['https://exa mple.com/?login_hint=person%40example.com', 'https:'],
    ['http://[::1', 'http:'],
    ['signoutCallback?state=s', '/signoutCallback'],
    ['/graphql/v1?token=t#x', '/graphql/v1'],
    ['account/security#x', '/account/security'],
    // A browser reads each of these as a URL with userinfo, never as a path of this app.
    ['//user:pass@host/path?x', '[unparsed URL]'],
    [' //user:pass@host/path', '[unparsed URL]'],
    ['\\\\user:pass@host/path', '[unparsed URL]'],
    ['/\\user:pass@host/path', '[unparsed URL]'],
    ['\u0000//user:pass@host', '[unparsed URL]'],
    ['//user@app-route.invalid/x', '[unparsed URL]'],
    ['ht\u0001tp://user:pass@host', '[unparsed URL]'],
    ['ht\ttp://user:pass@host/x?y', 'http://host/x'],
    [' \n HtTpS://user:pass@Host/x?y', 'https://host/x'],
    ['https:\\\\user:pass@host\\x?y', 'https://host/x'],
    ['JavaScript:alert(1)', 'javascript:'],
    ['user:pass@host', 'user:'],
    // Userinfo holding an unescaped `@` or `:`: the parser takes the last `@`; nothing of it is ever returned.
    ['ssh://person@example.com:hunter2@host', 'ssh:'],
    ['ssh://person@example.com:hunter2@ho st', 'ssh:'],
    ['https://person@example.com:hunter2@host/x?y', 'https://host/x'],
    ['https://person@example.com:hunter2@ho st/x', 'https:'],
    ['//person@example.com:hunter2@host/x', '[unparsed URL]'],
    ['', ''],
    [undefined, ''],
    [null, ''],
  ])('%s → %s', (url, expected) => {
    expect(logSafeUrl(url)).toBe(expected)
  })
})

describe('urlDestination', () => {
  it.each([
    ['https://user:pass@homeassistant.on.remote.it:8443/x?token=t', 'homeassistant.on.remote.it:8443'],
    ['ssh://admin:hunter2@10.0.0.5:22', 'ssh:'],
    ['not a url?token=t', '/not%20a%20url'],
    [' //user:pass@host/x', '[unparsed URL]'],
    ['https://person@example.com:hunter2@host:8443/x', 'host:8443'],
    ['ssh://person@example.com:hunter2@ho st', 'ssh:'],
    [undefined, ''],
  ])('%s → %s', (url, expected) => {
    expect(urlDestination(url)).toBe(expected)
  })
})
