import network from './Network'
import { store, dispatch } from '../store'
import { selectActiveAccountId } from '../selectors/accounts'
import { readFor } from '../models/accountScope'

class CloudSync {
  initialized = false
  // Changed by each sign-out: a sync asked for before it starts no read after it.
  session = 0
  // The calls out that show the spinner: syncs overlap (a reconnect's beside one still out), so it is on while any is —
  // the first to finish must not clear it under another. Stopped (cancel), those out let go of it.
  private spinning = new Set<object>()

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
    this.session++
    // The spinner went with the rest of the state (ui.reset): a call out from before does not hold it after.
    this.spinning.clear()
    network.off('active', this.onNetworkActive)
  }

  // 'active' rather than 'connect' so a full re-sync waits until the window is in
  // front - sockets reconnect on 'connect' regardless, so nothing is missed.
  // Named so reset() can actually remove it: an inline closure left a listener
  // behind on every sign out, stacking a full sync per sign in cycle.
  // The one sync a sign-in makes, and each reconnect's (services/Network signedIn, connect).
  onNetworkActive = async () => {
    await dispatch.devices.expire()
    this.all()
  }

  async call(methods: Methods, parallel?: boolean, spinner: boolean = true) {
    const out = {}
    if (spinner) await this.spin(out, true)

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

    if (spinner) await this.spin(out, false)
  }

  // A call out, or ended: the spinner on while any is out. One let go of by cancel ends without turning it on again.
  private async spin(call: object, out: boolean) {
    if (out) this.spinning.add(call)
    else if (!this.spinning.delete(call)) return
    await dispatch.ui.set({ fetching: this.spinning.size > 0 })
  }

  async cancel() {
    this.spinning.clear()
    await dispatch.ui.set({ fetching: false })
  }

  /** The memberships: which accounts are reached, and the account in use follows from them. `readsAll`: the caller
   *  reads every list after, so an account found with another role is read by it (accounts.fetch). */
  memberships(spinner: boolean = false, readsAll = false) {
    return this.call([() => dispatch.accounts.fetch({ syncing: readsAll })], false, spinner)
  }

  /** What every page needs of an account, named to every read of it: another may be chosen while they are out, and
   *  each answer lands in the account it was read for (models/accountScope). */
  account(accountId: string, spinner: boolean = false) {
    return this.call(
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
  }

  /** Memberships first — organization depends on them — then the account in use once they are read. Answers it. */
  async core(spinner: boolean = false, readsAll = false): Promise<string> {
    await this.memberships(spinner, readsAll)
    const accountId = selectActiveAccountId(store.getState())
    await this.account(accountId, spinner)
    return accountId
  }

  /* Everything read again: a sign-in's first sync and each reconnect's (both asked by the network's 'active'), and the
     sync after an account is let in (accounts.reopen). Every ask is a sync of its own.
     `prune`: whether a saved connection no device answered for is dropped (connections.fetch) — not where the sync is
     to read again what an account's lock left out (accounts.reopen): a lock elsewhere may still hide one. */
  all = async ({ prune = true }: { prune?: boolean } = {}) => {
    console.log('CLOUD SYNC ALL')
    const session = this.session
    await this.memberships(false, true)
    if (session !== this.session) return
    const accountId = selectActiveAccountId(store.getState())
    // Signed out, or the account forgotten (read anew by whatever forgot it), the sync starts no read more: one begun
    // now would be current again (models/accountScope) and land beside the next sign-in's state.
    const read = readFor(accountId)
    const current = () => session === this.session && read()
    await this.account(accountId)
    const lists: Methods = [
      () => dispatch.files.fetch(accountId),
      () => dispatch.jobs.fetch({ accountId }),
      // Every page it had loaded, read again in place, page by page (models/lists).
      () => dispatch.devices.fetchList({ accountId, whole: true }),
      () => dispatch.networks.fetch({ accountId }),
      () => dispatch.connections.fetch({ prune }),
      () => dispatch.products.fetch(accountId),
      () => dispatch.partnerStats.fetch(accountId),
    ]
    await this.call(
      lists.map(list => async () => {
        if (current()) await list()
      })
    )
  }
}

export default new CloudSync()
