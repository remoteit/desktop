import { describe, it, expect, vi, beforeEach } from 'vitest'

const {
  graphQLAddDeviceProductService,
  graphQLDeleteDeviceProduct,
  graphQLDeviceProduct,
  graphQLRemoveDeviceProductService,
  graphQLRevokeDeviceProductCode,
  graphQLRotateDeviceProductCode,
  graphQLTransferDeviceProduct,
} = vi.hoisted(() => ({
  graphQLAddDeviceProductService: vi.fn(),
  graphQLDeleteDeviceProduct: vi.fn(),
  graphQLDeviceProduct: vi.fn(),
  graphQLRemoveDeviceProductService: vi.fn(),
  graphQLRevokeDeviceProductCode: vi.fn(),
  graphQLRotateDeviceProductCode: vi.fn(),
  graphQLTransferDeviceProduct: vi.fn(),
}))
vi.mock('../services/graphQLDeviceProducts', () => ({
  graphQLAddDeviceProductService,
  graphQLDeleteDeviceProduct,
  graphQLDeviceProduct,
  graphQLRemoveDeviceProductService,
  graphQLRevokeDeviceProductCode,
  graphQLRotateDeviceProductCode,
  graphQLTransferDeviceProduct,
}))
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: () => 'acct' }))

import products, { replacementOf } from './products'

const pump = { id: 'p1', name: 'Pump', services: [{ id: 's1' }] }
const valve = { id: 'p2', name: 'Valve', services: [] }
const state = { products: { acct: { initialized: true, fetching: false, all: [pump, valve], selected: ['p1', 'p2'] } } }
const ok = { data: { data: {} } }

let dispatch: {
  products: {
    set: ReturnType<typeof vi.fn>
    refreshCodes: ReturnType<typeof vi.fn>
    replaceService: ReturnType<typeof vi.fn>
    fetchSingle: ReturnType<typeof vi.fn>
    removeService: ReturnType<typeof vi.fn>
    setUpdating: ReturnType<typeof vi.fn>
    putProduct: ReturnType<typeof vi.fn>
    insertService: ReturnType<typeof vi.fn>
    dropService: ReturnType<typeof vi.fn>
  }
  ui: { set: ReturnType<typeof vi.fn> }
}
const effects = () => (products as any).effects(dispatch)

beforeEach(() => {
  vi.resetAllMocks()
  dispatch = {
    products: {
      set: vi.fn(),
      refreshCodes: vi.fn(),
      replaceService: vi.fn(),
      fetchSingle: vi.fn(),
      removeService: vi.fn(),
      setUpdating: vi.fn(),
      putProduct: vi.fn(),
      insertService: vi.fn(),
      dropService: vi.fn(),
    },
    ui: { set: vi.fn() },
  }
})

describe('a failed product request is not treated as a success', () => {
  it('delete keeps the product and reports failure', async () => {
    graphQLDeleteDeviceProduct.mockResolvedValue('ERROR')
    expect(await effects().delete('p1', state)).toBe(false)
    expect(dispatch.products.set).not.toHaveBeenCalled()
  })

  it('deleteSelected removes only the products whose delete succeeded', async () => {
    graphQLDeleteDeviceProduct.mockImplementation(async (id: string) => (id === 'p1' ? 'ERROR' : ok))
    await effects().deleteSelected(undefined, state)
    expect(dispatch.products.set).toHaveBeenCalledWith({ all: [pump], selected: [], accountId: 'acct' })
  })

  it('removeService keeps the service and reports failure', async () => {
    graphQLRemoveDeviceProductService.mockResolvedValue('ERROR')
    expect(await effects().removeService({ productId: 'p1', serviceId: 's1' }, state)).toBe(false)
    expect(dispatch.products.set).not.toHaveBeenCalled()
  })

  it('removeService keeps the service when the API reports it was not removed', async () => {
    graphQLRemoveDeviceProductService.mockResolvedValue({ data: { data: { removeDeviceProductService: false } } })
    expect(await effects().removeService({ productId: 'p1', serviceId: 's1' }, state)).toBe(false)
    expect(dispatch.products.set).not.toHaveBeenCalled()
  })

  it('transferProduct keeps the product, shows no success and clears transferring', async () => {
    graphQLTransferDeviceProduct.mockResolvedValue('ERROR')
    expect(await effects().transferProduct({ productId: 'p1', email: 'a@example.com' }, state)).toBe(false)
    expect(dispatch.products.set).not.toHaveBeenCalled()
    expect(dispatch.ui.set.mock.calls).toEqual([[{ transferring: true }], [{ transferring: false }]])
  })
})

describe('replacing a registration code keeps at most two in use', () => {
  const coded = {
    id: 'p3',
    name: 'Gateway',
    services: [],
    registrationCodes: [
      { code: 'C3', created: '2026-11-13T03:00:00Z', revoked: null },
      { code: 'C2', created: '2026-11-13T02:00:00Z', revoked: null },
      { code: 'C1', created: '2026-11-13T01:00:00Z', revoked: null },
      { code: 'C0', created: '2026-11-13T00:00:00Z', revoked: '2026-11-13T00:30:00Z' },
    ],
  }
  const codedState = { products: { acct: { initialized: true, fetching: false, all: [coded], selected: [] } } }
  const rotated = { data: { data: { rotateDeviceProductCode: { code: 'C4' } } } }
  const revoked = { data: { data: { revokeDeviceProductCode: { code: 'C' } } } }

  it('keeps the replaced code and revokes the older ones the API would keep', async () => {
    graphQLRotateDeviceProductCode.mockResolvedValue(rotated)
    graphQLRevokeDeviceProductCode.mockResolvedValue(revoked)

    expect(await effects().rotateCode({ productId: 'p3' }, codedState)).toBe(true)
    expect(graphQLRevokeDeviceProductCode.mock.calls).toEqual([
      ['p3', 'C2'],
      ['p3', 'C1'],
    ])
    expect(dispatch.products.refreshCodes).toHaveBeenCalledWith({ productId: 'p3', accountId: 'acct' })
  })

  it('revokes the replaced code too with revokePrevious', async () => {
    graphQLRotateDeviceProductCode.mockResolvedValue(rotated)
    graphQLRevokeDeviceProductCode.mockResolvedValue(revoked)

    await effects().rotateCode({ productId: 'p3', revokePrevious: true }, codedState)

    expect(graphQLRevokeDeviceProductCode.mock.calls.map(([, code]) => code)).toEqual(['C3', 'C2', 'C1'])
  })

  it('revokes nothing when the new code was not issued', async () => {
    graphQLRotateDeviceProductCode.mockResolvedValue('ERROR')

    expect(await effects().rotateCode({ productId: 'p3', revokePrevious: true }, codedState)).toBe(false)
    expect(graphQLRevokeDeviceProductCode).not.toHaveBeenCalled()
  })
})

describe('editing a product service replaces it', () => {
  const input = { name: 'Web', type: '8', host: '192.168.1.20', port: 443, enabled: true }
  const edited = {
    id: 's2',
    name: 'Web',
    type: { id: 8, name: 'HTTPS' },
    host: '192.168.1.20',
    port: 443,
    enabled: true,
  }
  const added = { data: { data: { addDeviceProductService: edited } } }
  const removed = { data: { data: { removeDeviceProductService: true } } }

  it('adds the edited service, removes the old one and swaps it in', async () => {
    graphQLAddDeviceProductService.mockResolvedValue(added)
    graphQLRemoveDeviceProductService.mockResolvedValue(removed)

    expect(await effects().updateService({ productId: 'p1', serviceId: 's1', input }, state)).toBe(edited)
    expect(graphQLAddDeviceProductService).toHaveBeenCalledWith('p1', input)
    expect(graphQLRemoveDeviceProductService.mock.calls).toEqual([['s1']])
    expect(dispatch.products.replaceService).toHaveBeenCalledWith({
      accountId: 'acct',
      productId: 'p1',
      serviceId: 's1',
      service: edited,
    })
  })

  it('keeps the old service when the edited one is not added', async () => {
    graphQLAddDeviceProductService.mockResolvedValue('ERROR')

    expect(await effects().updateService({ productId: 'p1', serviceId: 's1', input }, state)).toBeNull()
    expect(graphQLRemoveDeviceProductService).not.toHaveBeenCalled()
    expect(dispatch.products.replaceService).not.toHaveBeenCalled()
  })

  const both = { ...pump, services: [{ id: 's1' }, edited] }

  it('takes the added service back out when the old one is still there', async () => {
    graphQLAddDeviceProductService.mockResolvedValue(added)
    graphQLRemoveDeviceProductService.mockResolvedValue('ERROR')
    dispatch.products.fetchSingle.mockResolvedValue(both)

    expect(await effects().updateService({ productId: 'p1', serviceId: 's1', input }, state)).toBeNull()
    expect(dispatch.products.fetchSingle).toHaveBeenCalledWith({ id: 'p1', accountId: 'acct' })
    expect(dispatch.products.removeService).toHaveBeenCalledWith({
      productId: 'p1',
      serviceId: 's2',
      accountId: 'acct',
    })
    expect(dispatch.products.replaceService).not.toHaveBeenCalled()
  })

  it('takes it back out when the API reports the old one was not removed', async () => {
    graphQLAddDeviceProductService.mockResolvedValue(added)
    graphQLRemoveDeviceProductService.mockResolvedValue({ data: { data: { removeDeviceProductService: false } } })
    dispatch.products.fetchSingle.mockResolvedValue(both)

    expect(await effects().updateService({ productId: 'p1', serviceId: 's1', input }, state)).toBeNull()
    expect(dispatch.products.removeService).toHaveBeenCalledWith({
      productId: 'p1',
      serviceId: 's2',
      accountId: 'acct',
    })
  })

  it('keeps the edit when the old one went although its removal seemed to fail', async () => {
    graphQLAddDeviceProductService.mockResolvedValue(added)
    graphQLRemoveDeviceProductService.mockResolvedValue('ERROR')
    dispatch.products.fetchSingle.mockResolvedValue({ ...pump, services: [edited] })

    expect(await effects().updateService({ productId: 'p1', serviceId: 's1', input }, state)).toBe(edited)
    expect(dispatch.products.removeService).not.toHaveBeenCalled()
    expect(dispatch.products.replaceService).toHaveBeenCalledWith({
      accountId: 'acct',
      productId: 'p1',
      serviceId: 's1',
      service: edited,
    })
  })

  it('takes nothing out, and lists the added one, when the product cannot be read again', async () => {
    graphQLAddDeviceProductService.mockResolvedValue(added)
    graphQLRemoveDeviceProductService.mockResolvedValue('ERROR')
    dispatch.products.fetchSingle.mockResolvedValue(null)

    expect(await effects().updateService({ productId: 'p1', serviceId: 's1', input }, state)).toBeNull()
    expect(dispatch.products.removeService).not.toHaveBeenCalled()
    expect(dispatch.products.insertService).toHaveBeenCalledWith({
      accountId: 'acct',
      productId: 'p1',
      service: edited,
    })
  })

  it('swaps the service in place in the account it was edited in', () => {
    const other = { id: 's3', name: 'SSH' }
    const before = { acct: { ...state.products.acct, all: [{ ...pump, services: [{ id: 's1' }, other] }, valve] } }
    const after = (products as any).reducers.replaceService(before, {
      accountId: 'acct',
      productId: 'p1',
      serviceId: 's1',
      service: edited,
    })

    expect(after.acct.all[0].services).toEqual([edited, other])
    expect(after.acct.all[1]).toBe(valve)
  })

  it('lists the edited service once when a refresh already brought it in', () => {
    const before = { acct: { ...state.products.acct, all: [{ ...pump, services: [{ id: 's1' }, edited] }] } }
    const after = (products as any).reducers.replaceService(before, {
      accountId: 'acct',
      productId: 'p1',
      serviceId: 's1',
      service: edited,
    })

    expect(after.acct.all[0].services).toEqual([edited])
  })

  it('adds the edited service when a refresh already took the old one out', () => {
    const before = { acct: { ...state.products.acct, all: [{ ...pump, services: [] }] } }
    const after = (products as any).reducers.replaceService(before, {
      accountId: 'acct',
      productId: 'p1',
      serviceId: 's1',
      service: edited,
    })

    expect(after.acct.all[0].services).toEqual([edited])
  })

  it('leads an old id to the latest copy of its service', () => {
    const swap = (before: any, serviceId: string, service: any) =>
      (products as any).reducers.replaceService(before, { accountId: 'acct', productId: 'p1', serviceId, service })
    const once = swap(state.products, 's1', edited)
    const twice = swap(once, 's2', { ...edited, id: 's3' })

    expect(replacementOf(once.acct, 's1')).toBe('s2')
    expect(replacementOf(twice.acct, 's1')).toBe('s3')
    expect(replacementOf(twice.acct, 's3')).toBeUndefined()
  })

  it('marks the service as updating while the edit runs', async () => {
    graphQLAddDeviceProductService.mockResolvedValue('ERROR')

    await effects().updateService({ productId: 'p1', serviceId: 's1', input }, state)
    expect(dispatch.products.setUpdating.mock.calls).toEqual([
      [{ accountId: 'acct', serviceId: 's1', updating: true }],
      [{ accountId: 'acct', serviceId: 's1', updating: false }],
    ])
  })

  it('neither edits nor removes a service whose edit is still running', async () => {
    const running = { products: { acct: { ...state.products.acct, updating: ['s1'] } } }

    expect(await effects().updateService({ productId: 'p1', serviceId: 's1', input }, running)).toBeNull()
    expect(await effects().removeService({ productId: 'p1', serviceId: 's1' }, running)).toBe(false)
    expect(graphQLAddDeviceProductService).not.toHaveBeenCalled()
    expect(graphQLRemoveDeviceProductService).not.toHaveBeenCalled()
  })

  it('keeps one mark per service being updated', () => {
    const mark = (before: any, serviceId: string, updating: boolean) =>
      (products as any).reducers.setUpdating(before, { accountId: 'acct', serviceId, updating })
    const marked = mark(mark(mark(state.products, 's1', true), 's1', true), 's3', true)

    expect(marked.acct.updating).toEqual(['s1', 's3'])
    expect(mark(marked, 's1', false).acct.updating).toEqual(['s3'])
  })

  it('stores no product read that an edit of its services overlapped', async () => {
    let read: (response: unknown) => void = () => {}
    graphQLDeviceProduct.mockReturnValue(new Promise(resolve => (read = resolve)))
    graphQLAddDeviceProductService.mockResolvedValue(added)
    graphQLRemoveDeviceProductService.mockResolvedValue(removed)
    const stale = { ...pump, services: [{ id: 's1' }, edited] }

    const fetching = effects().fetchSingle('p1', state)
    await effects().updateService({ productId: 'p1', serviceId: 's1', input }, state)
    read({ data: { data: { login: { account: { deviceProducts: { items: [stale] } } } } } })

    expect(await fetching).toBe(stale)
    expect(dispatch.products.putProduct).not.toHaveBeenCalled()
  })

  it('stores a product read that no edit overlapped', async () => {
    graphQLDeviceProduct.mockResolvedValue({
      data: { data: { login: { account: { deviceProducts: { items: [pump] } } } } },
    })

    expect(await effects().fetchSingle('p1', state)).toBe(pump)
    expect(dispatch.products.putProduct).toHaveBeenCalledWith({ accountId: 'acct', product: pump })
  })

  it('removes a service from the store as it is when the removal returns', async () => {
    graphQLRemoveDeviceProductService.mockResolvedValue(removed)

    expect(await effects().removeService({ productId: 'p1', serviceId: 's1' }, state)).toBe(true)
    expect(dispatch.products.dropService).toHaveBeenCalledWith({ accountId: 'acct', productId: 'p1', serviceId: 's1' })
    expect(dispatch.products.set).not.toHaveBeenCalled()
  })

  it('keeps a replacement made while another service was being removed', () => {
    const other = { id: 's3', name: 'SSH' }
    const before = { acct: { ...state.products.acct, all: [{ ...pump, services: [{ id: 's1' }, other] }] } }
    const reducers = (products as any).reducers
    const replaced = reducers.replaceService(before, {
      accountId: 'acct',
      productId: 'p1',
      serviceId: 's1',
      service: edited,
    })
    const after = reducers.dropService(replaced, { accountId: 'acct', productId: 'p1', serviceId: 's3' })

    expect(after.acct.all[0].services).toEqual([edited])
  })

  it('adds a service once to its product and swaps in a fresh product', () => {
    const reducers = (products as any).reducers
    const once = reducers.insertService(state.products, { accountId: 'acct', productId: 'p2', service: edited })
    const twice = reducers.insertService(once, { accountId: 'acct', productId: 'p2', service: edited })
    const fresh = { ...pump, name: 'Pump 2' }

    expect(twice.acct.all[1].services).toEqual([edited])
    expect(reducers.putProduct(twice, { accountId: 'acct', product: fresh }).acct.all[0]).toBe(fresh)
  })
})
