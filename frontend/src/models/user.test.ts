import { describe, it, expect, vi, beforeEach } from 'vitest'

const { graphQLNotificationSettings, graphQLUpdateAccount, graphQLUser, state } = vi.hoisted(() => ({
  graphQLNotificationSettings: vi.fn(),
  graphQLUpdateAccount: vi.fn(),
  graphQLUser: vi.fn(),
  state: { auth: { user: { id: 'user-1' } as { id: string } | undefined } },
}))

vi.mock('../services/graphQLMutation', () => ({ graphQLNotificationSettings, graphQLUpdateAccount }))
vi.mock('../services/graphQLRequest', () => ({ graphQLUser }))
vi.mock('../services/remoteit', () => ({}))
vi.mock('../services/oidc', () => ({ oidcIsSupportTab: () => false }))
vi.mock('../constants', () => ({}))
vi.mock('../i18n', () => ({ default: { t: (k: string) => k } }))
vi.mock('../store', () => ({ store: { getState: () => state } }))
vi.mock('axios', () => ({ default: {} }))

import userModel from './user'

const deferred = () => {
  let resolve: (value: unknown) => void = () => {}
  const promise = new Promise(r => (resolve = r))
  return { promise, resolve }
}

let dispatch: {
  user: {
    set: ReturnType<typeof vi.fn>
    fetch: ReturnType<typeof vi.fn>
    parse: ReturnType<typeof vi.fn>
    setTimezone: ReturnType<typeof vi.fn>
  }
  ui: { setLanguage: ReturnType<typeof vi.fn> }
}
const effects = () => (userModel as any).effects(dispatch)

beforeEach(() => {
  vi.resetAllMocks()
  state.auth.user = { id: 'user-1' }
  dispatch = {
    user: { set: vi.fn(), fetch: vi.fn(), parse: vi.fn(), setTimezone: vi.fn() },
    ui: { setLanguage: vi.fn() },
  }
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

describe('time zone', () => {
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone

  it('fills an unset account zone from this device, quietly', async () => {
    graphQLUser.mockResolvedValue({})
    dispatch.user.parse.mockResolvedValue({ id: 'user-1', timezone: null })
    await effects().fetch(undefined, state)
    expect(dispatch.user.setTimezone).toHaveBeenCalledWith({ timezone: device, silent: true })
  })

  it('leaves a zone the account already has', async () => {
    graphQLUser.mockResolvedValue({})
    dispatch.user.parse.mockResolvedValue({ id: 'user-1', timezone: 'Asia/Tokyo' })
    await effects().fetch(undefined, state)
    expect(dispatch.user.setTimezone).not.toHaveBeenCalled()
  })

  it('puts the previous zone back when the write fails', async () => {
    graphQLUpdateAccount.mockResolvedValue('ERROR')
    await effects().setTimezone({ timezone: 'Asia/Tokyo' }, { user: { timezone: 'UTC' } })
    expect(dispatch.user.set.mock.calls).toEqual([[{ timezone: 'Asia/Tokyo' }], [{ timezone: 'UTC' }]])
  })
})
