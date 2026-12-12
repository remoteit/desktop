import { describe, it, expect, vi, beforeEach } from 'vitest'

const { graphQLNotificationSettings, graphQLUser, state } = vi.hoisted(() => ({
  graphQLNotificationSettings: vi.fn(),
  graphQLUser: vi.fn(),
  state: { auth: { user: { id: 'user-1' } as { id: string } | undefined } },
}))

vi.mock('../services/graphQLMutation', () => ({ graphQLNotificationSettings }))
vi.mock('../services/graphQLRequest', () => ({ graphQLUser }))
vi.mock('../services/remoteit', () => ({}))
vi.mock('../constants', () => ({}))
vi.mock('../i18n', () => ({ default: { t: (k: string) => k } }))
vi.mock('../store', () => ({ store: { getState: () => state } }))
vi.mock('axios', () => ({ default: {} }))

import userModel from './user'
import { EVERY_ACCOUNT, forgetAccounts } from './accountScope'
import { heldCalls } from '../test/heldCalls'

const deferred = () => {
  let resolve: (value: unknown) => void = () => {}
  const promise = new Promise(r => (resolve = r))
  return { promise, resolve }
}

let dispatch: any
const effects = () => (userModel as any).effects(dispatch)

beforeEach(() => {
  vi.resetAllMocks()
  state.auth.user = { id: 'user-1' }
  dispatch = { user: { set: vi.fn(), fetch: vi.fn() }, ui: { setLanguage: vi.fn() } }
  dispatch.user.parse = (result: any) => effects().parse(result)
  graphQLNotificationSettings.mockResolvedValue({ data: {} })
})

describe('updateNotificationSettings', () => {
  it('stores the switch before the request, so a second switch builds on it', async () => {
    const pending = deferred()
    graphQLNotificationSettings.mockReturnValueOnce(pending.promise)
    const done = effects().updateNotificationSettings({ pushCategories: ['state'] })
    expect(dispatch.user.set).toHaveBeenCalledWith({ notificationSettings: { pushCategories: ['state'] } })

    pending.resolve({ data: {} })
    await done
  })

  it('sends writes one at a time, in the order they were made', async () => {
    const first = deferred()
    graphQLNotificationSettings.mockReturnValueOnce(first.promise)
    const a = effects().updateNotificationSettings({ pushCategories: ['state'] })
    const b = effects().updateNotificationSettings({ pushCategories: [] })
    await Promise.resolve()
    expect(graphQLNotificationSettings).toHaveBeenCalledTimes(1)

    first.resolve({ data: {} })
    await Promise.all([a, b])
    expect(graphQLNotificationSettings.mock.calls.map(([metadata]) => metadata)).toEqual([
      { pushCategories: ['state'] },
      { pushCategories: [] },
    ])
    expect(dispatch.user.fetch).not.toHaveBeenCalled()
  })

  it('re-fetches after the newest write fails', async () => {
    graphQLNotificationSettings.mockResolvedValueOnce('ERROR')
    await effects().updateNotificationSettings({ pushCategories: ['state'] })

    await vi.waitFor(() => expect(dispatch.user.fetch).toHaveBeenCalledTimes(1))
  })

  it('leaves a failed write to a newer one, which resends its switches and settles the store', async () => {
    const first = deferred()
    const second = deferred()
    graphQLNotificationSettings.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const a = effects().updateNotificationSettings({ pushCategories: ['state'] })
    const b = effects().updateNotificationSettings({ pushCategories: ['state', 'connect'] })
    first.resolve('ERROR')
    await a
    const c = effects().updateNotificationSettings({ pushCategories: ['state', 'connect', 'access'] })

    second.resolve({ data: {} })
    await Promise.all([b, c])
    expect(graphQLNotificationSettings).toHaveBeenCalledTimes(3)
    expect(dispatch.user.fetch).not.toHaveBeenCalled()
    expect(dispatch.user.set).toHaveBeenLastCalledWith({
      notificationSettings: { pushCategories: ['state', 'connect', 'access'] },
    })
  })

  it('drops a queued write once the signed-in account changed', async () => {
    const first = deferred()
    graphQLNotificationSettings.mockReturnValueOnce(first.promise)
    const a = effects().updateNotificationSettings({ pushCategories: ['state'] })
    await vi.waitFor(() => expect(graphQLNotificationSettings).toHaveBeenCalledTimes(1))
    const b = effects().updateNotificationSettings({ pushCategories: [] })
    state.auth.user = { id: 'user-2' }

    first.resolve({ data: {} })
    await Promise.all([a, b])
    expect(graphQLNotificationSettings).toHaveBeenCalledTimes(1)
  })
})

/* Two syncs overlap (a reconnect's beside one still out): each reads the account, and the older answer may come last. */
describe('user.fetch', () => {
  const account = (language: string) => ({
    data: { data: { login: { account: { id: 'user-1', attributes: { $remoteit: { language } } } } } },
  })
  const signedIn = { auth: { user: { id: 'user-1' } } }

  beforeEach(() => vi.spyOn(console, 'log').mockImplementation(() => {}))

  it('the newest read stands: an older one answering after it does not undo the language it set', async () => {
    const answer = heldCalls(graphQLUser)
    const older = effects().fetch(undefined, signedIn)
    const newer = effects().fetch(undefined, signedIn)
    answer(1, account('de'))
    await newer
    answer(0, account('ja'))
    await older
    expect(dispatch.ui.setLanguage.mock.calls).toEqual([['de']])
    expect(dispatch.user.set).toHaveBeenCalledTimes(1)
  })

  it('an answer that comes after the sign-out is not written', async () => {
    const answer = heldCalls(graphQLUser)
    const read = effects().fetch(undefined, signedIn)
    forgetAccounts(EVERY_ACCOUNT)
    answer(0, account('ja'))
    await read
    expect(dispatch.user.set).not.toHaveBeenCalled()
    expect(dispatch.ui.setLanguage).not.toHaveBeenCalled()
  })
})
