import { describe, it, expect, vi } from 'vitest'

const { graphQLFetchPlans } = vi.hoisted(() => ({ graphQLFetchPlans: vi.fn() }))
vi.mock('../services/graphQLRequest', () => ({ graphQLFetchPlans }))
vi.mock('../services/graphQLMutation', () => ({}))
vi.mock('../services/CloudSync', () => ({ default: {} }))
vi.mock('../selectors/organizations', () => ({}))
vi.mock('../selectors/accounts', () => ({}))
vi.mock('../selectors/devices', () => ({}))
vi.mock('../i18n', () => ({ default: { t: (k: string) => k } }))

import plans from './plans'
import { EVERY_ACCOUNT, forgetAccounts } from './accountScope'
import { heldCalls } from '../test/heldCalls'

/* Two syncs overlap (a reconnect's beside one still out): each reads the plans, and the older answer may come last. */
describe('plans.fetch', () => {
  const signedIn = { auth: { user: { id: 'USER' } } }
  const answered = (name: string) => ({ data: { data: { plans: [{ name }] } } })
  const effects = () => {
    const dispatch: any = { plans: { set: vi.fn() } }
    const fx = (plans as any).effects(dispatch)
    dispatch.plans.parse = (result: any) => fx.parse(result)
    return { dispatch, fx }
  }
  const written = (dispatch: any) => dispatch.plans.set.mock.calls.map(([set]: any) => set.plans[0].name)

  it('the newest read stands: an older one answering after it does not overwrite it', async () => {
    const answer = heldCalls(graphQLFetchPlans)
    const { dispatch, fx } = effects()
    const older = fx.fetch(undefined, signedIn)
    const newer = fx.fetch(undefined, signedIn)
    answer(1, answered('Newer'))
    await newer
    answer(0, answered('Older'))
    await older
    expect(written(dispatch)).toEqual(['Newer'])
  })

  it('an answer that comes after the sign-out is not written', async () => {
    const answer = heldCalls(graphQLFetchPlans)
    const { dispatch, fx } = effects()
    const read = fx.fetch(undefined, signedIn)
    forgetAccounts(EVERY_ACCOUNT)
    answer(0, answered('Gone'))
    await read
    expect(dispatch.plans.set).not.toHaveBeenCalled()
  })
})
