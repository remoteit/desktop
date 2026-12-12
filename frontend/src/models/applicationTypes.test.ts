import { describe, it, expect, vi } from 'vitest'

const { graphQLBasicRequest } = vi.hoisted(() => ({ graphQLBasicRequest: vi.fn() }))
import type { State } from '../store'

vi.mock('../services/graphQL', () => ({ graphQLBasicRequest }))
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: vi.fn() }))

import applicationTypes, { findType, isReverseProxy } from './applicationTypes'
import { forgetAccounts } from './accountScope'
import { heldCalls } from '../test/heldCalls'

const type = (id: number, name: string, proxy: boolean) =>
  ({ id, name, proxy, port: 1, scheme: '' } as IApplicationType)
// As the portal sorts them: ScreenView, proxied, is first.
const all = [type(48, 'ScreenView (beta)', true), type(7, 'HTTP', true), type(1, 'TCP', false)]
const state = (types: IApplicationType[]) => ({ applicationTypes: { all: types } } as State)

const MINECRAFT = 41
const MINECRAFT_BEDROCK = 32771

describe('findType', () => {
  it('is the listed type', () => expect(findType(all, 7)).toBe(all[1]))

  it('is itself for a type not listed, or before the list has loaded', () => {
    expect(findType(all, MINECRAFT)).toMatchObject({ id: MINECRAFT, name: 'Minecraft', proxy: false, protocol: 'TCP' })
    expect(findType(all, MINECRAFT_BEDROCK)).toMatchObject({ id: MINECRAFT_BEDROCK, protocol: 'UDP' })
    expect(findType([], 7)).toMatchObject({ id: 7, proxy: false })
    expect(findType(undefined, 7)).toMatchObject({ id: 7 })
  })

  it('is the first listed for no type', () => expect(findType(all)).toBe(all[0]))
})

describe('isReverseProxy', () => {
  it('is what the API says of the type, and not for one it does not list, none, or before it has', () => {
    expect(isReverseProxy(state(all), 48)).toBe(true)
    expect(isReverseProxy(state(all), 1)).toBe(false)
    expect(isReverseProxy(state(all), MINECRAFT)).toBe(false)
    expect(isReverseProxy(state(all), undefined)).toBe(false)
    expect(isReverseProxy(state([]), 48)).toBe(false)
  })
})

/* Two syncs overlap (a reconnect's beside one still out), and pages each read the whole list: the older answer may come
   last. */
describe('applicationTypes reads side by side', () => {
  const effects = () => {
    const dispatch: any = { applicationTypes: { setAccount: vi.fn(), set: vi.fn() } }
    return { dispatch, fx: (applicationTypes as any).effects(dispatch) }
  }
  const ofAccount = (name: string) => ({
    data: { data: { login: { account: { applicationTypes: [type(1, name, false)] } } } },
  })
  const ofAll = (name: string) => ({ data: { data: { applicationTypes: [type(1, name, false)] } } })

  it("the newest read of an account's types stands", async () => {
    const answer = heldCalls(graphQLBasicRequest)
    const { dispatch, fx } = effects()
    const older = fx.fetch('org-a')
    const newer = fx.fetch('org-a')
    answer(1, ofAccount('Newer'))
    await newer
    answer(0, ofAccount('Older'))
    await older
    expect(dispatch.applicationTypes.setAccount.mock.calls.map(([set]: any) => set.applicationTypes[0].name)).toEqual([
      'Newer',
    ])
  })

  it('an account forgotten while its types are read gets nothing', async () => {
    const answer = heldCalls(graphQLBasicRequest)
    const { dispatch, fx } = effects()
    const read = fx.fetch('org-a')
    forgetAccounts(['org-a'])
    answer(0, ofAccount('Gone'))
    await read
    expect(dispatch.applicationTypes.setAccount).not.toHaveBeenCalled()
  })

  it('the newest read of every type stands', async () => {
    const answer = heldCalls(graphQLBasicRequest)
    const { dispatch, fx } = effects()
    const older = fx.fetchAll()
    const newer = fx.fetchAll()
    answer(1, ofAll('Newer'))
    await newer
    answer(0, ofAll('Older'))
    await older
    expect(dispatch.applicationTypes.set.mock.calls.map(([set]: any) => set.all[0].name)).toEqual(['Newer'])
  })

  it('an older read of every type answering first lands: a page waiting on it finds them while a newer one is out', async () => {
    const answer = heldCalls(graphQLBasicRequest)
    const { dispatch, fx } = effects()
    const older = fx.fetchAll()
    void fx.fetchAll()
    answer(0, ofAll('Older'))
    await older
    expect(dispatch.applicationTypes.set.mock.calls.map(([set]: any) => set.all[0].name)).toEqual(['Older'])
  })
})
