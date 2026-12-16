import { describe, it, expect, vi } from 'vitest'

vi.mock('./oidc', () => ({ oidcAccessToken: vi.fn(), oidcAuthorized: vi.fn() }))
vi.mock('../helpers/apiHelper', () => ({ getApiResource: vi.fn(), getTestHeader: vi.fn() }))

import { AxiosHeaders } from 'axios'
import { sentAuthorization } from './remoteit'

describe('sentAuthorization', () => {
  it('reads the header a request was sent with, as axios keeps it', () => {
    const headers = new AxiosHeaders({ authorization: 'DPoP abc', DPoP: 'proof' })
    expect(sentAuthorization({ config: { headers } } as any)).toBe('DPoP abc')
  })

  it('reads a plain header object', () => {
    expect(sentAuthorization({ config: { headers: { authorization: 'Bearer x' } } } as any)).toBe('Bearer x')
  })

  it('is undefined when nothing was sent or there is no answer', () => {
    expect(sentAuthorization({ config: { headers: new AxiosHeaders() } } as any)).toBeUndefined()
    expect(sentAuthorization(undefined)).toBeUndefined()
  })
})
