import { describe, it, expect, vi, beforeEach } from 'vitest'

const { graphQLNotificationSettings, graphQLSetAttributes, graphQLUpdateAccount, graphQLUser, state } = vi.hoisted(
  () => ({
    graphQLNotificationSettings: vi.fn(),
    graphQLSetAttributes: vi.fn(),
    graphQLUpdateAccount: vi.fn(),
    graphQLUser: vi.fn(),
    state: {
      auth: { user: { id: 'user-1' } as { id: string } | undefined },
      user: {} as { timezone?: string | null; attributes?: ILookup<any> },
    },
  })
)

vi.mock('../services/graphQLMutation', () => ({
  graphQLNotificationSettings,
  graphQLSetAttributes,
  graphQLUpdateAccount,
}))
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
  }
  ui: { setLanguage: ReturnType<typeof vi.fn>; syncGuides: ReturnType<typeof vi.fn> }
}
const effects = () => (userModel as any).effects(dispatch)

beforeEach(() => {
  vi.resetAllMocks()
  state.auth.user = { id: 'user-1' }
  state.user = {}
  dispatch = {
    user: { set: vi.fn(params => Object.assign(state.user, params)), fetch: vi.fn(), parse: vi.fn() },
    ui: { setLanguage: vi.fn(), syncGuides: vi.fn() },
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

  it('fills an unset account zone from this device, quietly, once per account', async () => {
    graphQLUser.mockResolvedValue({})
    graphQLUpdateAccount.mockResolvedValue('ERROR')
    dispatch.user.parse.mockResolvedValue({ id: 'user-1', timezone: null })
    await effects().fetch(undefined, state)
    await effects().fetch(undefined, state)
    await Promise.resolve()
    expect(dispatch.user.set).toHaveBeenCalledWith({ timezone: device })
    expect(graphQLUpdateAccount.mock.calls).toEqual([[device, true]])
  })

  it('leaves a zone the account already has', async () => {
    state.auth.user = { id: 'user-2' }
    graphQLUser.mockResolvedValue({})
    dispatch.user.parse.mockResolvedValue({ id: 'user-2', timezone: 'Asia/Tokyo' })
    await effects().fetch(undefined, state)
    expect(graphQLUpdateAccount).not.toHaveBeenCalled()
  })

  it('refetches the account when a chosen zone fails to save', async () => {
    graphQLUpdateAccount.mockResolvedValue('ERROR')
    await effects().setTimezone('Asia/Tokyo')
    expect(dispatch.user.set).toHaveBeenCalledWith({ timezone: 'Asia/Tokyo' })
    expect(dispatch.user.fetch).toHaveBeenCalledTimes(1)
  })

  it('a fetch that read the account before a chosen zone saved keeps the choice, and fills nothing over it', async () => {
    state.auth.user = { id: 'user-3' }
    const read = deferred()
    graphQLUser.mockReturnValue(read.promise)
    graphQLUpdateAccount.mockResolvedValue({ data: {} })
    dispatch.user.parse.mockResolvedValue({ id: 'user-3', timezone: null })
    const fetching = effects().fetch(undefined, structuredClone(state))
    await effects().setTimezone('Asia/Tokyo')
    read.resolve({})
    await fetching
    expect(dispatch.user.set).toHaveBeenLastCalledWith({ id: 'user-3', timezone: 'Asia/Tokyo' })
    expect(graphQLUpdateAccount.mock.calls).toEqual([['Asia/Tokyo']])
  })

  it('a fetch that lands while a chosen zone is still saving keeps the choice, and queues no fill behind it', async () => {
    state.auth.user = { id: 'user-4' }
    const read = deferred()
    const save = deferred()
    graphQLUser.mockReturnValue(read.promise)
    graphQLUpdateAccount.mockReturnValue(save.promise)
    dispatch.user.parse.mockResolvedValue({ id: 'user-4', timezone: null })
    const fetching = effects().fetch(undefined, structuredClone(state))
    const picking = effects().setTimezone('Asia/Tokyo')
    read.resolve({})
    await fetching
    expect(state.user.timezone).toBe('Asia/Tokyo')
    save.resolve({ data: {} })
    await picking
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(graphQLUpdateAccount.mock.calls).toEqual([['Asia/Tokyo']])
  })

  it('the refetch after a chosen zone fails to save restores the account zone', async () => {
    state.auth.user = { id: 'user-5' }
    graphQLUser.mockResolvedValue({})
    graphQLUpdateAccount.mockResolvedValue('ERROR')
    dispatch.user.parse.mockResolvedValue({ id: 'user-5', timezone: 'Europe/Paris' })
    dispatch.user.fetch.mockImplementation(() => effects().fetch(undefined, structuredClone(state)))
    await effects().setTimezone('Asia/Tokyo')
    expect(state.user.timezone).toBe('Europe/Paris')
  })

  it('a fetch that read the account before the fill saved keeps the filled zone', async () => {
    state.auth.user = { id: 'user-6' }
    const fill = deferred()
    graphQLUser.mockResolvedValue({})
    graphQLUpdateAccount.mockReturnValue(fill.promise)
    dispatch.user.parse.mockResolvedValue({ id: 'user-6', timezone: null })
    await effects().fetch(undefined, structuredClone(state))
    await effects().fetch(undefined, structuredClone(state))
    expect(state.user.timezone).toBe(device)
    fill.resolve({ data: {} })
    await vi.waitFor(() => expect(graphQLUpdateAccount.mock.calls).toEqual([[device, true]]))
  })
})

describe('setAttribute', () => {
  it('sends only the changed keys, folding a change made while a write is queued into it', async () => {
    state.user = { attributes: { connectionDefaults: { a: 1 } } }
    graphQLSetAttributes.mockResolvedValue({ data: {} })
    const first = effects().setAttribute({ language: 'de' }, structuredClone(state))
    const second = effects().setAttribute({ guides: 'x' }, structuredClone(state))
    await Promise.all([first, second])
    expect(graphQLSetAttributes.mock.calls).toEqual([[{ language: 'de', guides: 'x' }]])
    expect(state.user.attributes).toEqual({ connectionDefaults: { a: 1 }, language: 'de', guides: 'x' })
  })
})
