import { describe, it, expect, vi } from 'vitest'

vi.mock('../services/graphQL', () => ({ graphQLBasicRequest: vi.fn() }))
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: vi.fn() }))

import { findExactType, findType, isReverseProxy } from './applicationTypes'

const type = (id: number, proxy: boolean) => ({ id, proxy } as IApplicationType)
const all = [type(48, true), type(8, true), type(28, false)]
const state = { applicationTypes: { all } } as any

describe('application type lookup', () => {
  it('does not treat a type missing from the list as a reverse proxy', () => {
    expect(findExactType(all, 33)).toBeUndefined()
    expect(isReverseProxy(state, 33)).toBe(false)
  })

  it('reads the proxy flag of a listed type', () => {
    expect(isReverseProxy(state, 8)).toBe(true)
    expect(isReverseProxy(state, 28)).toBe(false)
  })

  it('still falls back to the first type for forms', () => {
    expect(findType(all, 33).id).toBe(48)
  })
})
