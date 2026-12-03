import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { state, uiSet, lock, apiHeaders, request } = vi.hoisted(() => ({
  state: { ui: { offline: undefined as object | undefined } },
  uiSet: vi.fn(),
  lock: vi.fn(),
  apiHeaders: vi.fn(),
  request: vi.fn(),
}))
vi.mock('../store', () => ({
  store: { getState: () => state, dispatch: { ui: { set: uiSet }, accounts: { lock } } },
}))
// apiHeaders stands for the headers apiRequest hands its sender (undefined when signed out).
vi.mock('./remoteit', () => ({
  apiRequest: (method: string, url: string, send: (headers?: object) => Promise<unknown>) =>
    apiHeaders(method, url).then(send),
}))
vi.mock('../helpers/apiHelper', () => ({ getApiURL: () => 'https://api.test/graphql', getApiRestURL: () => 'https://api.test/graphql' }))
vi.mock('./Network', () => ({ default: { offline: vi.fn() } }))
vi.mock('axios', () => ({ default: { request, isAxiosError: (error: any) => !!error?.isAxiosError } }))
vi.mock('../helpers/sleep', async importOriginal => ({
  ...(await importOriginal<object>()),
  default: () => Promise.resolve(),
}))

import { post } from './post'
import { get } from './get'
import { graphQLBasicRequest, graphQLPartialRequest, graphQLRequestWithErrors, graphQLRequestWithReason } from './graphQL'
import { userPicture } from './userPictures'
import { OAUTH_ISSUER } from '../constants'

const requests = [
  () => post({}),
  () => get('/file'),
  () => graphQLBasicRequest('{ login { id } }'),
  () => graphQLPartialRequest('{ login { _0: account { id } } }'),
]

beforeEach(() => {
  state.ui.offline = undefined
  apiHeaders.mockReset().mockResolvedValue({ authorization: 'token' })
  request.mockReset()
  uiSet.mockReset()
  lock.mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('a request that is never sent', () => {
  it('offline: resolves to ERROR, silently', async () => {
    state.ui.offline = { severity: 'warning', title: 'Offline', message: '' }
    for (const send of requests) expect(await send()).toBe('ERROR')
    expect(request).not.toHaveBeenCalled()
    expect(uiSet).not.toHaveBeenCalled()
  })

  it('no auth token: resolves to ERROR, silently', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    apiHeaders.mockResolvedValue(undefined)
    for (const send of requests) expect(await send()).toBe('ERROR')
    expect(request).not.toHaveBeenCalled()
    expect(uiSet).not.toHaveBeenCalled()
  })
})

describe('graphQLBasicRequest', () => {
  it('passes a clean response through', async () => {
    const response = { data: { data: { login: { id: 'u1' } } }, headers: {} }
    request.mockResolvedValue(response)
    expect(await graphQLBasicRequest('{ login { id } }')).toBe(response)
  })

  it('turns a response carrying GraphQL errors into ERROR and shows the first one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    request.mockResolvedValue({ data: { errors: [{ message: 'denied' }] }, headers: {} })
    expect(await graphQLBasicRequest('{ login { id } }')).toBe('ERROR')
    expect(uiSet).toHaveBeenCalledWith({ errorMessage: 'GraphQL: denied' })
  })

  it('remembers the picture of each user the query asked it for', async () => {
    const contacts = [{ id: 'u2', email: 'ada@x.test', picture: 'https://login.test/avatar/u2' }]
    request.mockResolvedValue({ data: { data: { login: { contacts } } }, headers: {} })
    await graphQLBasicRequest('{ login { contacts { id email picture } } }')
    expect(userPicture('ada@x.test')).toBe('https://login.test/avatar/u2')
  })

  it('leaves pictures alone when the response it rejects nulled one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const query = '{ login { contacts { id email picture } } }'
    const contacts = (picture: string | null) => ({ login: { contacts: [{ id: 'u4', email: 'joy@x.test', picture }] } })
    request.mockResolvedValueOnce({ data: { data: contacts('https://login.test/avatar/u4') }, headers: {} })
    await graphQLBasicRequest(query)
    request.mockResolvedValueOnce({
      data: { data: contacts(null), errors: [{ message: 'picture failed' }] },
      headers: {},
    })
    expect(await graphQLBasicRequest(query)).toBe('ERROR')
    expect(userPicture('joy@x.test')).toBe('https://login.test/avatar/u4')
  })
})

describe('a request the network dropped in flight', () => {
  const dropped = () => Object.assign(new Error('Network Error'), { isAxiosError: true, code: 'ERR_NETWORK' })

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'trace').mockImplementation(() => {})
  })

  it('sends a read again with fresh headers and shows nothing', async () => {
    const response = { data: { data: { login: { id: 'u1' } } }, headers: {} }
    request.mockRejectedValueOnce(dropped()).mockResolvedValueOnce(response)
    expect(await graphQLBasicRequest('{ login { id } }')).toBe(response)
    expect(apiHeaders).toHaveBeenCalledTimes(2)
    expect(uiSet).not.toHaveBeenCalled()
  })

  it('shows the error when the read is dropped again', async () => {
    request.mockRejectedValue(dropped())
    expect(await graphQLPartialRequest('{ login { _0: account { id } } }')).toBe('ERROR')
    expect(request).toHaveBeenCalledTimes(2)
    expect(uiSet).toHaveBeenCalledOnce()
    expect(uiSet).toHaveBeenCalledWith({ errorMessage: 'Network Error' })
  })

  it('never sends a mutation twice', async () => {
    request.mockRejectedValue(dropped())
    expect(await graphQLBasicRequest(' mutation { deleteDevice(id: "d1") }')).toBe('ERROR')
    expect(request).toHaveBeenCalledOnce()
    expect(uiSet).toHaveBeenCalledWith({ errorMessage: 'Network Error' })
  })

  it('never resends a document it cannot tell is a read', async () => {
    request.mockRejectedValue(dropped())
    const query = '# remove it\n mutation { deleteDevice(id: "d1") }'
    expect(await graphQLBasicRequest(query)).toBe('ERROR')
    expect(request).toHaveBeenCalledOnce()
  })

  it('never resends a read the server answered', async () => {
    const answered = Object.assign(new Error('Request failed with status code 500'), {
      isAxiosError: true,
      code: 'ERR_BAD_RESPONSE',
      response: { status: 500 },
    })
    request.mockRejectedValue(answered)
    expect(await graphQLBasicRequest('{ login { id } }')).toBe('ERROR')
    expect(request).toHaveBeenCalledOnce()
  })

  it('never resends a plain post', async () => {
    request.mockRejectedValue(dropped())
    expect(await post({ type: 'event' }, '/event')).toBe('ERROR')
    expect(request).toHaveBeenCalledOnce()
  })
})

describe('graphQLPartialRequest', () => {
  const query = '{ login { _0: account { id } _1: account { id } } }'

  it('keeps the account aliases that resolved alongside the errors', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = {
      data: { data: { login: { _0: { id: 'a' }, _1: null } }, errors: [{ message: 'forbidden' }] },
      headers: {},
    }
    request.mockResolvedValue(response)
    expect(await graphQLPartialRequest(query)).toBe(response)
  })

  it('remembers the pictures in the account aliases that resolved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const member = { user: { id: 'u3', email: 'grace@x.test', picture: 'https://login.test/avatar/u3' } }
    request.mockResolvedValue({
      data: {
        data: { login: { _0: { organization: { members: [member] } }, _1: null } },
        errors: [{ message: 'forbidden' }],
      },
      headers: {},
    })
    await graphQLPartialRequest('{ login { _0: account { organization { members { user { id email picture } } } } } }')
    expect(userPicture('grace@x.test')).toBe('https://login.test/avatar/u3')
  })

  it('forgets a picture answered as none in an alias that resolved, not one an error nulled', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const member = (email: string, picture: string | null) => ({
      organization: { members: [{ user: { email, picture } }] },
    })
    const respond = (ida: string | null, bo: string | null, errors?: object[]) =>
      request.mockResolvedValueOnce({
        data: { data: { login: { _0: member('ida@x.test', ida), _1: member('bo@x.test', bo), _2: null } }, errors },
        headers: {},
      })
    const membersQuery = '{ login { _0: account { organization { members { user { email picture } } } } } }'
    respond('https://login.test/avatar/u5', 'https://login.test/avatar/u6')
    await graphQLPartialRequest(membersQuery)
    respond(null, null, [
      { message: 'forbidden', path: ['login', '_2'] },
      { message: 'picture failed', path: ['login', '_0', 'organization', 'members', 0, 'user', 'picture'] },
    ])
    await graphQLPartialRequest(membersQuery)
    expect(userPicture('ida@x.test')).toBe('https://login.test/avatar/u5')
    expect(userPicture('bo@x.test')).toBeUndefined()
  })

  it('fails when every account alias errored', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    request.mockResolvedValue({
      data: { data: { login: { _0: null, _1: null } }, errors: [{ message: 'forbidden' }] },
      headers: {},
    })
    expect(await graphQLPartialRequest(query)).toBe('ERROR')
  })

  it('fails when the whole query errored', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    request.mockResolvedValue({ data: { data: { login: null }, errors: [{ message: 'unauthorized' }] }, headers: {} })
    expect(await graphQLPartialRequest(query)).toBe('ERROR')
  })
})

describe('graphQLRequestWithReason', () => {
  it("gives a refusal's reason to the caller, with no snackbar", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    request.mockResolvedValue({
      data: { errors: [{ message: 'Invalid Arguments: no password here', extensions: { message: 'no password here' } }] },
      headers: {},
    })
    expect(await graphQLRequestWithReason('mutation { x }')).toEqual({ reason: 'No password here' })
    request.mockResolvedValue({ data: { errors: [{ message: 'denied' }] }, headers: {} })
    expect(await graphQLRequestWithReason('mutation { x }')).toEqual({ reason: 'Denied' })
    expect(uiSet).not.toHaveBeenCalled()
  })

  it('passes a clean response through', async () => {
    const response = { data: { data: { x: true } }, headers: {} }
    request.mockResolvedValue(response)
    expect(await graphQLRequestWithReason('mutation { x }')).toBe(response)
  })
})

/* An org whose sign-in rule this sign-in does not meet (services/accessNeeds): its account is locked, and nothing pops
   up — a background read must never. */
describe('a refusal for an org’s sign-in rule', () => {
  const UPGRADE = `${OAUTH_ISSUER}/upgrade?sid=s1&need=sso%3Aorg_1&account=evan%40acme.test&org=Acme`
  const sso = {
    message: 'Acme requires its sign-in',
    extensions: { code: 'SSO_REQUIRED', accountId: 'ACME', need: 'sso:org_1', account: 'evan@acme.test', url: UPGRADE },
  }

  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}))

  it('locks the account it names, quietly', async () => {
    request.mockResolvedValue({ data: { errors: [sso] }, headers: {} })
    expect(await graphQLBasicRequest('{ login { id } }')).toBe('ERROR')
    expect(lock).toHaveBeenCalledWith({
      needs: [{ code: 'SSO_REQUIRED', accountId: 'ACME', need: 'sso:org_1', account: 'evan@acme.test', url: UPGRADE }],
      at: expect.any(Number),
    })
    expect(uiSet).not.toHaveBeenCalled()
  })

  it('places each refusal by when its request started, not when it answered', async () => {
    let answerFirst: (value: unknown) => void = () => {}
    request
      .mockImplementationOnce(() => new Promise(resolve => (answerFirst = resolve)))
      .mockResolvedValueOnce({ data: { errors: [sso] }, headers: {} })
    const first = graphQLBasicRequest('{ login { id } }')
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce())
    await graphQLBasicRequest('{ login { id } }')
    answerFirst({ data: { errors: [sso] }, headers: {} })
    await first
    const [later, earlier] = lock.mock.calls.map(([{ at }]) => at)
    expect(earlier).toBeLessThan(later)
  })

  it('still shows any other error beside it', async () => {
    request.mockResolvedValue({ data: { errors: [sso, { message: 'denied' }] }, headers: {} })
    await graphQLBasicRequest('{ login { id } }')
    expect(lock).toHaveBeenCalledOnce()
    expect(uiSet).toHaveBeenCalledWith({ errorMessage: 'GraphQL: Acme requires its sign-in (+1 more errors)' })
  })

  it('a change refused for what it would make locks nothing: the need is the change’s, given to its caller', async () => {
    request.mockResolvedValue({ data: { errors: [sso] }, headers: {} })
    const refused = await graphQLRequestWithErrors('mutation { x }', {}, { changeNeeds: true })
    expect(refused).toMatchObject({ reason: 'Acme requires its sign-in', errors: [sso] })
    expect(lock).not.toHaveBeenCalled()
    expect(uiSet).not.toHaveBeenCalled()
    await graphQLRequestWithReason('mutation { x }')
    expect(lock).toHaveBeenCalledOnce()
  })

  it('locks nothing for an upgrade URL that is not one', async () => {
    const elsewhere = { ...sso, extensions: { ...sso.extensions, url: 'https://evil.test/upgrade' } }
    request.mockResolvedValue({ data: { errors: [elsewhere] }, headers: {} })
    await graphQLBasicRequest('{ login { id } }')
    expect(lock).not.toHaveBeenCalled()
    expect(uiSet).toHaveBeenCalled()
  })

  it('a REST 403 locks the account too, and checks nothing of the session', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'trace').mockImplementation(() => {})
    const body = { error: 'step_up_required', account_id: 'BETA', need: 'acr:mfa', account: 'a@x.test', url: UPGRADE }
    request.mockRejectedValue({ isAxiosError: true, message: 'Forbidden', response: { status: 403, data: body } })
    expect(await get('/file')).toBe('ERROR')
    expect(lock).toHaveBeenCalledWith({
      needs: [{ code: 'STEP_UP_REQUIRED', accountId: 'BETA', need: 'acr:mfa', account: 'a@x.test', url: UPGRADE }],
      at: expect.any(Number),
    })
    expect(uiSet).not.toHaveBeenCalled()
  })
})

describe('each attempt is placed by when it was sent', () => {
  it('one sent again after a newer request started is placed after it', async () => {
    const { sentInOrder, startOf, requestStarted } = await import('../models/accountScope')
    const first = await sentInOrder(async () => ({ attempt: 1 }))
    const between = requestStarted()
    const again = await sentInOrder(async () => ({ attempt: 2 }))
    expect(startOf(first)).toBeLessThan(between)
    expect(startOf(again)).toBeGreaterThan(between)
    const failed = await sentInOrder(async () => Promise.reject({ isAxiosError: true })).catch(error => error)
    expect(startOf(failed)).toBeGreaterThan(startOf(again))
  })
})
