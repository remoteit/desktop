import { describe, expect, it } from 'vitest'
import { resourceForApiURL } from './constants'

describe('resourceForApiURL', () => {
  it('takes the leaf off a unified front, on its stage name or a name of its own', () => {
    expect(resourceForApiURL('https://cloud.remote.it/api/graphql')).toBe('https://cloud.remote.it/api')
    expect(resourceForApiURL('https://cloud.solo.remote.it/api/graphql')).toBe('https://cloud.solo.remote.it/api')
    expect(resourceForApiURL('https://accountscloud-evan.on.solo.remote.it/api/graphql')).toBe('https://accountscloud-evan.on.solo.remote.it/api')
  })

  it('keeps a legacy per-stage graphql URL whole: there it is the identifier', () => {
    expect(resourceForApiURL('https://graphql.dev.remote.it/graphql')).toBe('https://graphql.dev.remote.it/graphql')
    expect(resourceForApiURL('https://api.remote.it/graphql/v1')).toBe('https://api.remote.it/graphql/v1')
  })
})
