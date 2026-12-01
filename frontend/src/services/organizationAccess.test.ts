import { beforeEach, describe, expect, it, vi } from 'vitest'

const { basic, reasoned } = vi.hoisted(() => ({ basic: vi.fn(), reasoned: vi.fn() }))
vi.mock('./graphQL', () => ({
  graphQLBasicRequest: basic,
  graphQLRequestWithReason: reasoned,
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
    expect(await setSignInRule('ACME', 'PASSKEY')).toBeUndefined()
    expect(reasoned.mock.calls[0][0]).toContain('setOrganizationSignInRule(accountId: $accountId, rule: $rule)')
    expect(reasoned.mock.calls[0][1]).toEqual({ accountId: 'ACME', rule: 'PASSKEY' })
    reasoned.mockResolvedValue({ reason: 'Link your company identity first' })
    expect(await setSignInRule('ACME', 'SSO')).toBe('Link your company identity first')
    reasoned.mockResolvedValue('ERROR')
    expect(await linkIdentity('ACME')).toBe('')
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
