import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { useSelector } from 'react-redux'
import { selectActiveAccountId } from '../selectors/accounts'
import { useDeviceSessions } from './useDeviceSessions'
import { useAccountLocked } from './useAccountLocked'
import { accountCache, accountGeneration, isForgotten, subscribeForgettings } from '../models/accountScope'
import {
  DeviceProductState,
  NOTHING_SERVED,
  ProductPolicy,
  ProductPolicyServed,
  graphQLDeviceProduct,
  graphQLProductPolicy,
  productPolicyServed,
} from '../services/productPolicy'

/* Product policy's reads (services/productPolicy), behind the device-sessions gate as the rest of Control Link is: what
   the API serves of it, a product's policy, and a device's product. A product's and a device's are shared by every part
   of a page that shows them, read when first asked for and again after a change (reload); undefined while read, null
   where they cannot be. */

// What the API serves; undefined while it is read, and nothing with the gate off.
export function useProductPolicyServed(): ProductPolicyServed | undefined {
  const enabled = useDeviceSessions()
  const [served, setServed] = useState<ProductPolicyServed>()

  useEffect(() => {
    if (!enabled) {
      setServed(undefined)
      return
    }
    let current = true
    productPolicyServed().then(answer => current && setServed(answer))
    return () => {
      current = false
    }
  }, [enabled])

  return enabled ? served : NOTHING_SERVED
}

// A shared read: each key (`account:id`) its answer, its listeners told when it changes. The latest read of a key wins:
// one started before a change cannot land after the read that follows it. A failed read is shown (null) but not kept:
// it is read again when next asked for, and when the account is let in (accounts.letIn forgets it). An account no longer
// reached (models/accountScope) takes its keys with it, and a read of them still out then lands nowhere.
function shared<T>(load: (...args: string[]) => Promise<T | 'ERROR'>) {
  const answers = new Map<string, T | null>()
  const latest = new Map<string, number>()
  const failed = new Set<string>()
  const listeners = new Set<() => void>()
  let count = 0

  accountCache(forgotten => {
    const gone = (key: string) => isForgotten(forgotten, key.slice(0, key.indexOf(':')))
    for (const key of [...latest.keys(), ...answers.keys()].filter(gone)) {
      latest.delete(key)
      answers.delete(key)
      failed.delete(key)
    }
    listeners.forEach(listener => listener())
  })

  const read = async (key: string, ...args: string[]) => {
    const request = ++count
    latest.set(key, request)
    failed.delete(key)
    const answer = await load(...args)
    if (latest.get(key) !== request) return
    if (answer === 'ERROR') failed.add(key)
    answers.set(key, answer === 'ERROR' ? null : answer)
    listeners.forEach(listener => listener())
  }

  // Read once, by whichever part of the page asks first; again where that read failed.
  const first = (key: string, ...args: string[]) => {
    if (!latest.has(key) || failed.has(key)) read(key, ...args)
  }

  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  const clear = () => {
    answers.clear()
    latest.clear()
    failed.clear()
  }

  return { answers, read, first, subscribe, clear }
}

const products = shared<ProductPolicy>((productId, accountId) => graphQLProductPolicy(productId, accountId))
const devices = shared<DeviceProductState>((deviceId, accountId) => graphQLDeviceProduct(deviceId, accountId))

// For tests, and for a change of sign-in.
export function resetProductPolicyReads() {
  products.clear()
  devices.clear()
}

export function useProductPolicy(productId?: string) {
  const served = useProductPolicyServed()
  const accountId = useSelector(selectActiveAccountId)
  const key = `${accountId}:${productId}`
  const enabled = !!served?.product && !!productId
  const locked = useAccountLocked(accountId)
  const policy = useSyncExternalStore(products.subscribe, () => (enabled ? products.answers.get(key) : null))

  // Forgotten while shown (another role, say): read again.
  const generation = useSyncExternalStore(subscribeForgettings, () => accountGeneration(accountId))

  useEffect(() => {
    if (enabled) products.first(key, productId!, accountId)
  }, [enabled, key, locked, generation])

  const reload = useCallback(
    () => (enabled ? products.read(key, productId!, accountId) : Promise.resolve()),
    [enabled, key]
  )
  // accountId: the account it was read under, whose catalogue names its apps' releases.
  return { served, policy, reload, accountId }
}

// A device's product: for a device of the account in view (its accountId), a virtual one has none of its own.
export function useDeviceProduct(device?: IDevice) {
  const served = useProductPolicyServed()
  const active = useSelector(selectActiveAccountId)
  const accountId = device?.accountId || active
  const deviceId = device && !device.virtual ? device.id : undefined
  const key = `${accountId}:${deviceId}`
  const enabled = !!served?.device && !!deviceId
  const locked = useAccountLocked(accountId)
  const state = useSyncExternalStore(devices.subscribe, () => (enabled ? devices.answers.get(key) : null))

  // Forgotten while shown (another role, say): read again.
  const generation = useSyncExternalStore(subscribeForgettings, () => accountGeneration(accountId))

  useEffect(() => {
    if (enabled) devices.first(key, deviceId!, accountId)
  }, [enabled, key, locked, generation])

  const reload = useCallback(
    () => (enabled ? devices.read(key, deviceId!, accountId) : Promise.resolve()),
    [enabled, key]
  )
  return { served, state, reload }
}
