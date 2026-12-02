import { describe, expect, it, vi } from 'vitest'

// A tag made for a device's account joins that account's tags — whichever account is being looked at.
const { graphQLSetTag, selectTags } = vi.hoisted(() => ({
  graphQLSetTag: vi.fn(async () => ({ data: {} })),
  selectTags: vi.fn((_state: unknown, accountId?: string) =>
    accountId === 'org-b' ? [{ name: 'Lab', color: 1 }] : [{ name: 'Home', color: 2 }]
  ),
}))
vi.mock('../services/graphQLMutation', () => ({ graphQLSetTag }))
vi.mock('../services/graphQL', () => ({ graphQLBasicRequest: vi.fn() }))
vi.mock('../selectors/tags', () => ({ selectTags }))
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: () => 'org-a' }))
vi.mock('../selectors/organizations', () => ({ selectPermissions: vi.fn() }))
vi.mock('../helpers/selectedHelper', () => ({ eachSelectedDevice: vi.fn() }))
vi.mock('./labels', () => ({ getNextLabel: () => 3 }))
vi.mock('../i18n', () => ({ default: { t: (k: string) => k } }))

import tags from './tags'

describe('tags.create', () => {
  it('adds the new tag to the tags of the account it was made in', async () => {
    const dispatch: any = { tags: { set: vi.fn(), setTags: vi.fn() } }
    await (tags as any).effects(dispatch).create({ tag: { name: 'Rack', color: 4 }, accountId: 'org-b' }, {})
    expect(graphQLSetTag).toHaveBeenCalledWith({ name: 'Rack', color: 4 }, 'org-b')
    expect(dispatch.tags.setTags).toHaveBeenCalledWith({
      tags: [
        { name: 'Lab', color: 1 },
        { name: 'Rack', color: 4 },
      ],
      accountId: 'org-b',
    })
  })
})
