import { describe, it, expect, vi, beforeEach } from 'vitest'

const { graphQLBasicRequest, storeState } = vi.hoisted(() => ({
  graphQLBasicRequest: vi.fn(),
  storeState: { auth: { user: { id: 'USER-A' } as { id: string } | undefined } },
}))
vi.mock('../services/graphQL', () => ({ graphQLBasicRequest }))
vi.mock('../services/graphQLMutation', () => ({ graphQLReadNotice: vi.fn() }))
vi.mock('../store', () => ({ store: { getState: () => storeState } }))

import announcements from './announcements'
import { EVERY_ACCOUNT, forgetAccounts } from './accountScope'
import { heldCalls } from '../test/heldCalls'

const response = { data: { data: { notices: [] } } }
const signedInAs = (id: string) => ({ auth: { user: { id } } })

let dispatch: {
  announcements: { parse: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> }
  ui: { set: ReturnType<typeof vi.fn> }
}
const effects = () => (announcements as any).effects(dispatch)

beforeEach(() => {
  vi.resetAllMocks()
  graphQLBasicRequest.mockResolvedValue(response)
  dispatch = { announcements: { parse: vi.fn().mockResolvedValue([]), set: vi.fn() }, ui: { set: vi.fn() } }
  storeState.auth.user = { id: 'USER-A' }
})

describe('announcements.fetch', () => {
  it('stores the list and marks this session fetched', async () => {
    await effects().fetch(undefined, signedInAs('USER-A'))
    expect(dispatch.announcements.set).toHaveBeenCalledWith({ all: [] })
    expect(dispatch.ui.set).toHaveBeenCalledWith({ announcementsFetched: true })
  })

  it('drops a response that lands after the requesting account signed out', async () => {
    // Sign-out forgets every account's state, and voids each read of it still out (auth.resetAccountData).
    graphQLBasicRequest.mockImplementation(async () => {
      storeState.auth.user = undefined
      forgetAccounts(EVERY_ACCOUNT)
      return response
    })
    await effects().fetch(undefined, signedInAs('USER-A'))
    expect(dispatch.announcements.set).not.toHaveBeenCalled()
    expect(dispatch.ui.set).not.toHaveBeenCalled()
  })

  it('the newest read stands: an older one answering after it does not overwrite it', async () => {
    const answer = heldCalls(graphQLBasicRequest)
    dispatch.announcements.parse.mockImplementation(async (result: any) => result.notices)
    const older = effects().fetch(undefined, signedInAs('USER-A'))
    const newer = effects().fetch(undefined, signedInAs('USER-A'))
    answer(1, { notices: ['newer'] })
    await newer
    answer(0, { notices: ['older'] })
    await older
    expect(dispatch.announcements.set.mock.calls).toEqual([[{ all: ['newer'] }]])
  })

  it('a sign-out while the answer is parsed: nothing written', async () => {
    dispatch.announcements.parse.mockImplementation(async () => {
      forgetAccounts(EVERY_ACCOUNT)
      return []
    })
    await effects().fetch(undefined, signedInAs('USER-A'))
    expect(dispatch.announcements.set).not.toHaveBeenCalled()
    expect(dispatch.ui.set).not.toHaveBeenCalled()
  })
})
