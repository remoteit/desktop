import network from './Network'
import { store, dispatch } from '../store'
import { selectActiveAccountId } from '../selectors/accounts'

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
    // A refresh still out goes no further: its answers are the session's that ended.
    this.stop()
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

  // The refreshes begun (RefreshButton, whichever is mounted): only the latest one goes on.
  private refreshes = 0
  // The refresh running now, until it ends: the latest begun.
  private running?: number
  begin(): () => boolean {
    const run = ++this.refreshes
    this.running = run
    return () => run === this.refreshes
  }
  /** A refresh ended: running no longer, where it was the one running. */
  end(own: () => boolean) {
    if (own()) this.running = undefined
  }
  /** The refresh running stopped: it goes no further, and none is running. */
  stop() {
    this.refreshes++
    this.running = undefined
  }
  /** Whether a refresh is running now. */
  refreshing() {
    return this.running !== undefined
  }

  async cancel() {
    await dispatch.ui.set({ fetching: false })
  }

  /** Memberships first — they say which accounts are reached, and organization depends on them — then the account in
   *  use, read once, named to every read of it: another may be chosen while they are out, and each answer lands in the
   *  account it was read for (models/accountScope). Answers that account. */
  async core(spinner: boolean = false, readsAll = false, own: () => boolean = () => true): Promise<string> {
    // `readsAll`: the caller reads every list after (all), so an account found with another role is read by it.
    // `own`: whether the caller's sync is still the one wanted — one replaced starts nothing more.
    await this.call([() => dispatch.accounts.fetch({ syncing: readsAll })], false, spinner)
    const accountId = selectActiveAccountId(store.getState())
    if (!own()) return accountId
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
