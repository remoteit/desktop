import network from './Network'
import { store, dispatch } from '../store'
import { selectDeviceModelAttributes } from '../selectors/devices'
import { selectActiveAccountId } from '../selectors/accounts'
import { readFor } from '../models/accountScope'

class CloudSync {
  initialized = false

  log(...args) {
    console.log(`%c${args[0]}`, 'color:magenta;font-weight:bold', ...args.slice(1))
  }

  init() {
    if (this.initialized) return
    this.initialized = true
    network.on('active', this.onNetworkActive)
  }

  reset() {
    this.initialized = false
    network.off('active', this.onNetworkActive)
  }

  // 'active' rather than 'connect' so a full re-sync waits until the window is in
  // front - sockets reconnect on 'connect' regardless, so nothing is missed.
  // Named so reset() can actually remove it: an inline closure left a listener
  // behind on every sign out, stacking a full sync per sign in cycle.
  onNetworkActive = async () => {
    await dispatch.devices.expire()
    this.all()
  }

  async call(methods: Methods, parallel?: boolean, spinner: boolean = true) {
    if (spinner) await dispatch.ui.set({ fetching: true })

    // One failed fetch must not stop the rest (or leave the spinner on): a throw in sessions
    // would otherwise abort the sync before the device list is ever fetched.
    const run = async (method: Methods[number]) => {
      try {
        await method()
      } catch (error) {
        console.error('CLOUD SYNC FAILED', method.name, error)
      }
    }
    if (parallel) await Promise.all(methods.map(run))
    else for (const method of methods) await run(method)

    if (spinner) await dispatch.ui.set({ fetching: false })
  }

  async cancel() {
    await dispatch.ui.set({ fetching: false })
  }

  /** Memberships first — they say which accounts are reached, and organization depends on them — then the account in
   *  use, read once, named to every read of it: another may be chosen while they are out, and each answer lands in the
   *  account it was read for (models/accountScope). Answers that account. */
  async core(spinner: boolean = false, readsAll = false): Promise<string> {
    // `readsAll`: the caller reads every list after (all), so an account found with another role is read by it.
    await this.call([() => dispatch.accounts.fetch({ syncing: readsAll })], false, spinner)
    const accountId = selectActiveAccountId(store.getState())
    await this.call(
      [
        dispatch.user.fetch,
        dispatch.organization.fetch,
        dispatch.sessions.fetch,
        () => dispatch.tags.fetch(accountId),
        dispatch.plans.fetch,
        dispatch.announcements.fetch,
        () => dispatch.applicationTypes.fetch(accountId),
      ],
      true,
      spinner
    )
    return accountId
  }

  // `prune`: whether a saved connection no device answered for is dropped (connections.fetch) — not where the sync is
  // to read again what an account's lock left out (accounts.reopen): a lock elsewhere may still hide one.
  all = async ({ prune = true }: { prune?: boolean } = {}) => {
    console.log('CLOUD SYNC ALL')
    const accountId = await this.core(false, true)
    // A list let go of meanwhile (accountScope: the account forgotten or let in) keeps the paging it was given then.
    const current = readFor(accountId)
    // Preserve pagination: re-fetch all loaded devices instead of resetting to first page.
    const deviceModel = selectDeviceModelAttributes(store.getState(), accountId)
    const loadedCount = deviceModel.from + deviceModel.size
    if (loadedCount > deviceModel.size) {
      await dispatch.devices.set({ from: 0, size: loadedCount, accountId })
    } else {
      await dispatch.devices.set({ from: 0, accountId })
    }
    await this.call([
      () => dispatch.files.fetch(accountId),
      () => dispatch.jobs.fetch({ accountId }),
      () => dispatch.devices.fetchList({ accountId }),
      () => dispatch.networks.fetch({ accountId }),
      () => dispatch.connections.fetch({ prune }),
      () => dispatch.products.fetch(accountId),
      () => dispatch.partnerStats.fetch(accountId),
    ])
    // Restore original pagination position after refresh
    if (loadedCount > deviceModel.size) {
      const from = current() ? { from: deviceModel.from } : {}
      await dispatch.devices.set({ ...from, size: deviceModel.size, accountId })
    }
  }
}

export default new CloudSync()
