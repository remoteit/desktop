import { describe, expect, it, vi } from 'vitest'

// A tag made, renamed or deleted changes its account's tags as they are when the answer comes — never a copy read
// before the request, which would drop tags read meanwhile.
const { graphQLSetTag, graphQLBasicRequest } = vi.hoisted(() => ({
  graphQLSetTag: vi.fn(async () => ({ data: {} })),
  graphQLBasicRequest: vi.fn(),
}))
vi.mock('../services/graphQLMutation', () => ({ graphQLSetTag }))
vi.mock('../services/graphQL', () => ({ graphQLBasicRequest }))
vi.mock('../selectors/tags', () => ({ selectTags: () => [] }))
vi.mock('../selectors/organizations', () => ({ selectPermissions: vi.fn() }))
vi.mock('../helpers/selectedHelper', () => ({ eachSelectedDevice: vi.fn() }))
vi.mock('./labels', () => ({ getNextLabel: () => 3 }))
vi.mock('../i18n', () => ({ default: { t: (k: string) => k } }))

import tags from './tags'
import { forgetAccounts } from './accountScope'
import { heldCalls } from '../test/heldCalls'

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

/* Two syncs overlap (a reconnect's beside one still out): each reads the account's tags, and the older answer may come
   last. */
describe('tags.fetch', () => {
  const answered = (name: string) => ({ data: { data: { login: { account: { tags: [{ name, color: 1 }] } } } } })
  const effects = () => {
    const dispatch: any = { tags: { setTags: vi.fn() } }
    const fx = (tags as any).effects(dispatch)
    dispatch.tags.parse = (result: any) => fx.parse(result)
    return { dispatch, fx }
  }
  const names = (dispatch: any) => dispatch.tags.setTags.mock.calls.map(([set]: any) => set.tags[0].name)

  it('the newest read stands: an older one answering after it does not overwrite it', async () => {
    const answer = heldCalls(graphQLBasicRequest)
    const { dispatch, fx } = effects()
    const older = fx.fetch('org-b')
    const newer = fx.fetch('org-b')
    answer(1, answered('Newer'))
    await newer
    answer(0, answered('Older'))
    await older
    expect(names(dispatch)).toEqual(['Newer'])
  })

  it("one account's read does not void another's", async () => {
    const answer = heldCalls(graphQLBasicRequest)
    const { dispatch, fx } = effects()
    const b = fx.fetch('org-b')
    const c = fx.fetch('org-c')
    answer(0, answered('B'))
    answer(1, answered('C'))
    await Promise.all([b, c])
    expect(names(dispatch)).toEqual(['B', 'C'])
  })

  it('an account forgotten while it is read gets nothing', async () => {
    const answer = heldCalls(graphQLBasicRequest)
    const { dispatch, fx } = effects()
    const read = fx.fetch('org-b')
    forgetAccounts(['org-b'])
    answer(0, answered('Gone'))
    await read
    expect(dispatch.tags.setTags).not.toHaveBeenCalled()
  })
})
