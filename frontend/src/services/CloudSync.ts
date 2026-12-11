import network from './Network'
import { store, dispatch } from '../store'
import { selectActiveAccountId } from '../selectors/accounts'

class CloudSync {
  initialized = false
  syncing = new Map<string, Promise<void>>()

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

  // Sign-in asks twice (the first network tick's 'active' and appReady): one sync per account at a time, and the sync
  // the tick owes the window's first focus is this one. A sync is kept under the account it reads — the one in use once
  // memberships are read (core), which may be another than the one in use when it was asked for: then the account asked
  // for is owed a sync of its own, and whoever asks for the account read joins this one.
  // `prune`: whether a saved connection no device answered for is dropped (connections.fetch) — not where the sync is
  // to read again what an account's lock left out (accounts.reopen): a lock elsewhere may still hide one. That sync is
  // always its own: one already out began while the account was locked, and its answer leaves out what the lock hid.
  all = ({ prune = true }: { prune?: boolean } = {}): Promise<void> => {
    if (!prune) return this.sync(prune)
    let key = selectActiveAccountId(store.getState())
    const out = this.syncing.get(key)
    if (out) return out
    network.shouldSync = false
    const release = () => this.syncing.get(key) === sync && this.syncing.delete(key)
    const sync: Promise<void> = this.sync(prune, accountId => {
      if (accountId === key) return
      release()
      key = accountId
      if (!this.syncing.has(key)) this.syncing.set(key, sync)
    }).finally(release)
    this.syncing.set(key, sync)
    return sync
  }

  /** `reads`: told the account it reads, once that is known. */
  sync = async (prune: boolean, reads?: (accountId: string) => void) => {
    console.log('CLOUD SYNC ALL')
    const accountId = await this.core(false, true)
    reads?.(accountId)
    await this.call([
      () => dispatch.files.fetch(accountId),
      () => dispatch.jobs.fetch({ accountId }),
      // Every page it had loaded, read again in place, page by page (models/lists).
      () => dispatch.devices.fetchList({ accountId, whole: true }),
      () => dispatch.networks.fetch({ accountId }),
      () => dispatch.connections.fetch({ prune }),
      () => dispatch.products.fetch(accountId),
      () => dispatch.partnerStats.fetch(accountId),
    ])
  }
}

export default new CloudSync()
