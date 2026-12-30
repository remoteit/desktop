import { describe, it, expect } from 'vitest'
import { errorName, openFailureMessage } from './openFailure'

describe('openFailureMessage', () => {
  it.each([
    ['https://user:pass@app.remote.it:8443/x?token=t', "Couldn't open app.remote.it:8443. Try again."],
    ['vnc://admin:hunter2@10.0.0.5:5900', 'No app on your device opens vnc links. Install one, then try again.'],
    [' //admin:hunter2@host/x', "Couldn't open the link. Try again."],
    ['/devices?code=c', "Couldn't open the link. Try again."],
    [undefined, "Couldn't open the link. Try again."],
  ])('%s', (url, message) => {
    expect(openFailureMessage(url)).toBe(message)
  })
})

describe('errorName', () => {
  it('names the kind, never the message', () => {
    expect(errorName(new TypeError('Invalid URL: https://a?login_hint=x'))).toBe('TypeError')
    expect(errorName('Invalid URL: https://a?login_hint=x')).toBe('string')
  })
})
