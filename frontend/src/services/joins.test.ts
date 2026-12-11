import { beforeEach, describe, expect, it, vi } from 'vitest'

// Joined accounts read from both sides — Permitteer's joins, graphql's reach — and joined on Permitteer's own page.

const { resource, graphql, windowOpen, shell, claims } = vi.hoisted(() => ({
  resource: vi.fn(),
  graphql: vi.fn(),
  windowOpen: vi.fn(),
  shell: { value: false },
  claims: { value: undefined as { sub: string } | undefined },
}))
vi.mock('./oidc', () => ({
  oidcResourceRequest: resource,
  oidcShell: () => shell.value,
  oidcClaims: () => claims.value,
  oidcReturnHere: (route?: string) => (shell.value ? undefined : `https://app.test/#${route}`),
}))
vi.mock('./graphQL', () => ({ graphQLBasicRequest: graphql }))
vi.mock('./browser', () => ({ windowOpen }))
vi.mock('../constants', () => ({
  OAUTH_ISSUER: 'https://login.test',
  OAUTH_ACCOUNT_RESOURCE: 'https://login.test/account/api',
}))

import { joinURL, openJoinPage, readJoins, setJoinNotifications, unjoin } from './joins'

const PERMITTEER = {
  primaryOf: [
    { id: 'j1', email: 'evan@acme.test', created_at: '2026-12-01T00:00:00Z' },
    { id: 'j2', email: 'evan@lab.test' },
  ],
  joinedTo: null,
}
const reached = (accounts: object[]) => ({ data: { data: { login: { joinedAccounts: accounts } } } })

beforeEach(() => {
  resource.mockReset()
  graphql.mockReset()
  windowOpen.mockReset()
  shell.value = false
})

describe('readJoins', () => {
  it('puts Permitteer’s joins and graphql’s reach together, by address', async () => {
    resource.mockResolvedValue({ status: 200, body: PERMITTEER })
    graphql
      .mockResolvedValueOnce(
        reached([{ email: 'EVAN@acme.test', organizations: [{ id: 'ACME', name: 'Acme' }], status: 'active' }])
      )
      .mockResolvedValueOnce(reached([{ email: 'evan@acme.test', notifications: 'JOINED' }]))
    expect(await readJoins()).toEqual({
      joined: [
        {
          id: 'j1',
          email: 'evan@acme.test',
          created: '2026-12-01T00:00:00Z',
          organizations: [{ id: 'ACME', name: 'Acme' }],
          status: 'active',
          notifications: 'JOINED',
        },
        { id: 'j2', email: 'evan@lab.test', created: undefined, organizations: [] },
      ],
      joinedTo: null,
    })
    expect(resource).toHaveBeenCalledWith('https://login.test/account/api', '/joins')
  })

  it('lists the joins where graphql has nothing of them, and says the account joined to', async () => {
    resource.mockResolvedValue({
      status: 200,
      body: { primaryOf: [], joinedTo: { id: 'j9', masked_email: 'e•••@p•••.com', created_at: 'x' } },
    })
    graphql.mockResolvedValue('ERROR')
    expect(await readJoins()).toEqual({
      joined: [],
      joinedTo: { id: 'j9', maskedEmail: 'e•••@p•••.com', created: 'x' },
    })
  })

  it('is nothing where Permitteer could not be read', async () => {
    resource.mockResolvedValue({ status: 401 })
    graphql.mockResolvedValue('ERROR')
    expect(await readJoins()).toBeUndefined()
  })

  it('says refused where Permitteer would not let this sign-in read them', async () => {
    resource.mockResolvedValue({ status: 403, body: { error: 'insufficient_scope' } })
    graphql.mockResolvedValue('ERROR')
    expect(await readJoins()).toBe('refused')
  })
})

describe('changes', () => {
  it('unjoins through Permitteer', async () => {
    resource.mockResolvedValue({ status: 204 })
    expect(await unjoin('j/1')).toBe(true)
    expect(resource).toHaveBeenCalledWith('https://login.test/account/api', '/joins/j%2F1', { method: 'DELETE' })
    resource.mockResolvedValue({ status: 404 })
    expect(await unjoin('j1')).toBe(false)
  })

  it('says it could not when Permitteer is out of reach, rather than leaving the page waiting', async () => {
    resource.mockRejectedValueOnce(new Error('offline'))
    expect(await unjoin('j1')).toBe(false)
    resource.mockRejectedValueOnce(new Error('offline'))
    graphql.mockResolvedValue('ERROR')
    expect(await readJoins()).toBeUndefined()
  })

  it('sets where a joined account’s notifications go, in graphql', async () => {
    graphql.mockResolvedValue({ data: { data: { setJoinNotifications: true } } })
    expect(await setJoinNotifications('evan@acme.test', 'PRIMARY')).toBe(true)
    expect(graphql.mock.calls[0][0]).toContain('setJoinNotifications(joinedEmail: $joinedEmail, mode: $mode)')
    expect(graphql.mock.calls[0][1]).toEqual({ joinedEmail: 'evan@acme.test', mode: 'PRIMARY' })
  })

  it('joins on Permitteer’s page: a tab on the web that comes back to Joined accounts, the system browser from an app', async () => {
    const back = '&return=' + encodeURIComponent('https://app.test/#/account/joined')
    expect(joinURL()).toBe('https://login.test/account/joins/new?' + back.slice(1))
    expect(joinURL('a+b@x.test')).toBe('https://login.test/account/joins/new?email=a%2Bb%40x.test' + back)
    await openJoinPage()
    expect(windowOpen).toHaveBeenLastCalledWith('https://login.test/account/joins/new?' + back.slice(1), '_blank', false)
    shell.value = true
    await openJoinPage('evan@lab.test')
    expect(windowOpen).toHaveBeenLastCalledWith(
      'https://login.test/account/joins/new?email=evan%40lab.test',
      '_blank',
      true
    )
  })

  it('names this portal’s own account (primary)', async () => {
    shell.value = false
    claims.value = { sub: 'sub_primary' }
    const url = new URL(joinURL('evan@lab.test'))
    expect(url.searchParams.get('primary')).toBe('sub_primary')
    expect(url.searchParams.get('email')).toBe('evan@lab.test')
    expect(url.searchParams.get('resume')).toBeNull()
    await openJoinPage('evan@lab.test')
    expect(new URL(windowOpen.mock.lastCall![0]).searchParams.get('primary')).toBe('sub_primary')
    claims.value = undefined
  })
})
