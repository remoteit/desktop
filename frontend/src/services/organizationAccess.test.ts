import { beforeEach, describe, expect, it, vi } from 'vitest'

const { basic, reasoned, withErrors } = vi.hoisted(() => ({ basic: vi.fn(), reasoned: vi.fn(), withErrors: vi.fn() }))
vi.mock('./accessNeeds', () => ({
  accessNeedsOf: (errors: any[]) =>
    errors
      .filter(e => ['SSO_REQUIRED', 'STEP_UP_REQUIRED'].includes(e.extensions?.code) && e.extensions.url)
      .map(e => ({ code: e.extensions.code, accountId: e.extensions.accountId, url: e.extensions.url })),
}))
vi.mock('./graphQL', () => ({
  graphQLBasicRequest: basic,
  graphQLRequestWithReason: reasoned,
  graphQLRequestWithErrors: withErrors,
  refusalOf: (result: any) => (result === 'ERROR' ? '' : 'reason' in result ? result.reason : undefined),
}))

import {
  approveChild,
  linkChild,
  linkIdentity,
  readOrganizationAccess,
  removeExternalMember,
  setExternalMember,
  setSignInRule,
  unlinkChild,
} from './organizationAccess'

const answer = (organization: object) => ({ data: { data: { login: { account: { organization } } } } })

beforeEach(() => {
  basic.mockReset()
  reasoned.mockReset().mockResolvedValue({ data: { data: {} } })
  withErrors.mockReset().mockResolvedValue({ data: { data: {} } })
})

describe('readOrganizationAccess', () => {
  it('reads the rule, the identity link, external members, parent and children, and which links wait', async () => {
    basic
      .mockResolvedValueOnce(
        answer({
          signInRule: 'sso',
          acceptedIdentityOrgs: [{ id: 'p1', name: 'Acme' }],
          identityLink: { status: 'ACTIVE', permitteerOrgId: 'p1' },
          externalMembers: [
            { user: { email: 'mo@msp.test' }, level: 'PASSKEY', until: '2027-01-01T00:00:00Z' },
            { user: { email: 'au@audit.test' }, level: 'MFA', until: null },
          ],
          parent: null,
          children: [
            { id: 'C1', name: 'Acme Kids' },
            { id: 'C2', name: 'Acme Labs' },
          ],
        })
      )
      .mockResolvedValueOnce(answer({ parent: null, children: [{ id: 'C2', status: 'PENDING' }] }))
    expect(await readOrganizationAccess('ACME')).toEqual({
      rule: 'SSO',
      acceptedIdentityOrgs: [{ id: 'p1', name: 'Acme' }],
      identityLink: { status: 'active', permitteerOrgId: 'p1' },
      externalMembers: [
        { email: 'mo@msp.test', level: 'PASSKEY', until: '2027-01-01T00:00:00Z' },
        { email: 'au@audit.test', level: 'MFA' },
      ],
      parent: undefined,
      children: [
        { id: 'C1', name: 'Acme Kids' },
        { id: 'C2', name: 'Acme Labs', status: 'pending' },
      ],
    })
    expect(basic.mock.calls[0][1]).toEqual({ accountId: 'ACME' })
    expect(basic.mock.calls[0][2]).toBe(true) // silent
  })

  it('is nothing from an API without the rule', async () => {
    basic.mockResolvedValueOnce('ERROR')
    expect(await readOrganizationAccess('ACME')).toBeUndefined()
    basic.mockResolvedValueOnce(answer({ name: 'Acme' }))
    expect(await readOrganizationAccess('ACME')).toBeUndefined()
  })

  it('reads every link as made where the API cannot say which wait', async () => {
    basic
      .mockResolvedValueOnce(answer({ signInRule: 'none', parent: { id: 'P', name: 'Parent' }, children: [] }))
      .mockResolvedValueOnce('ERROR')
    expect(await readOrganizationAccess('KID')).toMatchObject({ rule: 'NONE', parent: { id: 'P', name: 'Parent' } })
  })
})

describe('changes', () => {
  it('say graphql’s refusal, and nothing where they went through', async () => {
    reasoned.mockResolvedValue({ reason: 'Not allowed' })
    expect(await linkIdentity('ACME')).toBe('Not allowed')
    reasoned.mockResolvedValue('ERROR')
    expect(await linkIdentity('ACME')).toBe('')
    reasoned.mockResolvedValue({ data: { data: {} } })
    expect(await linkIdentity('ACME')).toBeUndefined()
  })

  it('a rule change says how it went, its access needs not locking the account', async () => {
    expect(await setSignInRule('ACME', 'PASSKEY')).toEqual({ set: true })
    expect(withErrors.mock.calls[0][0]).toContain(
      'setOrganizationSignInRule(accountId: $accountId, rule: $rule, confirmOnlyMe: $confirmOnlyMe)'
    )
    expect(withErrors.mock.calls[0][1]).toEqual({ accountId: 'ACME', rule: 'PASSKEY' })
    expect(withErrors.mock.calls[0][2]).toEqual({ changeNeeds: true })
    await setSignInRule('ACME', 'MFA', true)
    expect(withErrors.mock.calls[1][1]).toEqual({ accountId: 'ACME', rule: 'MFA', confirmOnlyMe: true })
    const refusal = (extensions: object) => ({ reason: 'Refused', errors: [{ message: 'refused', extensions }] })
    withErrors.mockResolvedValue(refusal({ code: 'ONLY_SETTER_MEETS_RULE', accountId: 'ACME', rule: 'mfa' }))
    expect(await setSignInRule('ACME', 'MFA')).toEqual({ onlySetter: true })
    const url = 'https://login.test/upgrade?sid=S'
    withErrors.mockResolvedValue(refusal({ code: 'STEP_UP_REQUIRED', accountId: 'ACME', need: 'acr:mfa', url }))
    expect(await setSignInRule('ACME', 'MFA')).toEqual({ need: { code: 'STEP_UP_REQUIRED', accountId: 'ACME', url } })
    withErrors.mockResolvedValue(refusal({ code: 'FORBIDDEN' }))
    expect(await setSignInRule('ACME', 'SSO')).toEqual({ refused: 'Refused' })
    withErrors.mockResolvedValue('ERROR')
    expect(await setSignInRule('ACME', 'SSO')).toEqual({ refused: '' })
  })

  it('name each mutation as the contract does', async () => {
    await linkIdentity('A')
    await setExternalMember('A', 'mo@msp.test', 'MFA', '2027-01-01T00:00:00.000Z')
    await setExternalMember('A', 'au@audit.test', 'PASSKEY')
    await removeExternalMember('A', 'mo@msp.test')
    await linkChild('KID', 'A')
    await approveChild('A', 'KID')
    await unlinkChild('A', 'KID')
    const names = reasoned.mock.calls.map(([query]) => /\{\s*(\w+)\(/.exec(query)![1])
    expect(names).toEqual([
      'linkOrganizationIdentity',
      'setExternalMember',
      'setExternalMember',
      'removeExternalMember',
      'linkChildOrganization',
      'approveChildOrganization',
      'unlinkChildOrganization',
    ])
    expect(reasoned.mock.calls[1][1]).toEqual({
      accountId: 'A',
      email: 'mo@msp.test',
      level: 'MFA',
      until: '2027-01-01T00:00:00.000Z',
    })
    expect(reasoned.mock.calls[2][1].until).toBeNull()
    expect(reasoned.mock.calls[4][1]).toEqual({ accountId: 'KID', parentAccountId: 'A' })
  })
})
