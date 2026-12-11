import { describe, expect, it, vi } from 'vitest'

// A tag made, renamed or deleted changes its account's tags as they are when the answer comes — never a copy read
// before the request, which would drop tags read meanwhile.
const { graphQLSetTag } = vi.hoisted(() => ({ graphQLSetTag: vi.fn(async () => ({ data: {} })) }))
vi.mock('../services/graphQLMutation', () => ({ graphQLSetTag }))
vi.mock('../services/graphQL', () => ({ graphQLBasicRequest: vi.fn() }))
vi.mock('../selectors/tags', () => ({ selectTags: () => [] }))
vi.mock('../selectors/organizations', () => ({ selectPermissions: vi.fn() }))
vi.mock('../helpers/selectedHelper', () => ({ eachSelectedDevice: vi.fn() }))
vi.mock('./labels', () => ({ getNextLabel: () => 3 }))
vi.mock('../i18n', () => ({ default: { t: (k: string) => k } }))

import tags from './tags'

const reducers = (tags as any).reducers
const held = () => ({
  all: {
    'org-b': [
      { name: 'Lab', color: 1 },
      { name: 'Read-meanwhile', color: 2 },
    ],
  },
})

describe('tags', () => {
  it('a new tag joins the tags of the account it was made in', async () => {
    const dispatch: any = { tags: { set: vi.fn(), putTag: vi.fn() } }
    await (tags as any).effects(dispatch).create({ tag: { name: 'Rack', color: 4 }, accountId: 'org-b' }, {})
    expect(graphQLSetTag).toHaveBeenCalledWith({ name: 'Rack', color: 4 }, 'org-b')
    expect(dispatch.tags.putTag).toHaveBeenCalledWith({ tag: { name: 'Rack', color: 4 }, accountId: 'org-b' })
  })

  it('is put into, renamed in or dropped from the list as it is now, and makes no list for an account not read', () => {
    expect(reducers.putTag(held(), { accountId: 'org-b', tag: { name: 'Rack', color: 4 } }).all['org-b']).toHaveLength(
      3
    )
    expect(reducers.putTag(held(), { accountId: 'org-b', tag: { name: 'lab', color: 9 } }).all['org-b'][0].color).toBe(
      9
    )
    expect(reducers.renameTag(held(), { accountId: 'org-b', from: 'LAB', to: 'Bench' }).all['org-b'][0].name).toBe(
      'Bench'
    )
    expect(reducers.dropTag(held(), { accountId: 'org-b', name: 'lab' }).all['org-b']).toEqual([
      { name: 'Read-meanwhile', color: 2 },
    ])
    expect(reducers.putTag(held(), { accountId: 'gone', tag: { name: 'Rack' } }).all.gone).toBeUndefined()
  })
})
