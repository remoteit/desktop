import { describe, it, expect, vi } from 'vitest'

/* Every graphql read goes through post: one of an account forgotten while it was out has no answer, whoever reads it
   (models/accountScope). A change is answered whatever: it was made. */

const { request } = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock('../store', () => ({
  store: { getState: () => ({ ui: {} }), dispatch: { ui: { set: vi.fn() } } },
}))
vi.mock('./remoteit', () => ({ apiRequest: vi.fn((_method, _url, send) => send({ authorization: 'token' })) }))
vi.mock('../helpers/apiHelper', () => ({ getApiURL: () => 'https://api.test/graphql', getApiRestURL: () => '' }))
vi.mock('./Network', () => ({ default: { offline: vi.fn() } }))
vi.mock('axios', () => ({ default: { request, isAxiosError: () => false } }))

import { post } from './post'
import { EVERY_ACCOUNT, forgetAccounts } from '../models/accountScope'

const answered = { data: { data: {} } }

async function outWhile(data: object, forget: () => void) {
  let answer: (value: unknown) => void = () => {}
  request.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
  const response = post(data)
  await vi.waitFor(() => expect(request).toHaveBeenCalled())
  forget()
  answer(answered)
  const result = await response
  request.mockReset()
  return result
}

describe('a graphql read out as an account is forgotten', () => {
  it('has no answer where it names the account', async () => {
    const read = { query: 'query Devices($accountId: String) { x }', variables: { accountId: 'ORG' } }
    expect(await outWhile(read, () => forgetAccounts(['ORG']))).toBe('ERROR')
    const listed = { query: '{ x }', variables: { ids: ['A', 'ORG'] } }
    expect(await outWhile(listed, () => forgetAccounts(['ORG']))).toBe('ERROR')
  })

  it('is answered where it names another, and none where every account is forgotten', async () => {
    const read = { query: 'query Devices($accountId: String) { x }', variables: { accountId: 'MINE' } }
    expect(await outWhile(read, () => forgetAccounts(['ORG']))).toBe(answered)
    expect(await outWhile(read, () => forgetAccounts(EVERY_ACCOUNT))).toBe('ERROR')
  })

  it('a change is answered: it was made', async () => {
    const change = { query: ' mutation Leave($id: String!) { x }', variables: { id: 'ORG' } }
    expect(await outWhile(change, () => forgetAccounts(['ORG']))).toBe(answered)
  })
})
