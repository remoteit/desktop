import { beforeEach, describe, expect, it, vi } from 'vitest'

const { post, said } = vi.hoisted(() => ({ post: vi.fn(), said: vi.fn() }))
vi.mock('./post', () => ({ post }))
vi.mock('./graphQL', () => ({
  graphQLGetErrors: (response: any, silent: boolean) => {
    if (response.data?.errors && !silent) said(response.data.errors)
    return response.data?.errors
  },
}))

import { endpointTicket } from './endpointTicket'

const BACK = 'https://web-acme.solo.r3proxy.com/page'
const URL = `${BACK}?__r3_ticket=T`
const given = (url: unknown = URL) => ({ data: { data: { endpointTicket: url } } })
const refused = (code?: string) => ({ data: { errors: [{ message: 'no', extensions: code && { code } }] } })
const answer = (value: unknown) => post.mockResolvedValue(value)

beforeEach(() => {
  post.mockReset()
  said.mockReset()
})

describe('a ticket for an endpoint', () => {
  it('is asked as the page’s own person', async () => {
    answer(given())
    expect(await endpointTicket('EP-1', BACK)).toEqual({ url: URL })
    expect(post).toHaveBeenCalledOnce()
    expect(post.mock.calls[0]).toHaveLength(1)
    expect(post.mock.calls[0][0].query).toContain('endpointTicket(')
    expect(post.mock.calls[0][0].variables).toEqual({ endpointId: 'EP-1', returnUrl: BACK })
  })

  it.each(['NO_ACCESS', 'NOT_AUTHORIZED'])('is refused where they may not (%s), and that is said once', async code => {
    answer(refused(code))
    expect(await endpointTicket('EP-1', BACK)).toBe('REFUSED')
    expect(said).toHaveBeenCalledOnce()
  })

  it.each([
    ['the network', 'ERROR'],
    ['the server', refused('INTERNAL')],
    ['an answer that says no code', refused()],
  ])('a failure of %s is no refusal', async (_what, failure) => {
    answer(failure)
    expect(await endpointTicket('EP-1', BACK)).toBe('FAILED')
  })

  it('an endpoint that is gone, or an address not its own, is gone', async () => {
    answer(refused('INVALID_ARGUMENT'))
    expect(await endpointTicket('EP-1', BACK)).toBe('GONE')
  })

  it.each(['javascript:alert(1)', 'http://web-acme.solo.r3proxy.com/', null, 7])(
    'goes back to no address but an https one: %j',
    async url => {
      answer(given(url))
      expect(await endpointTicket('EP-1', BACK)).toBe('FAILED')
    }
  )
})
