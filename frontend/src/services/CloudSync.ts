import network from './Network'
import { store, dispatch } from '../store'
import { selectActiveAccountId } from '../selectors/accounts'
import { readFor } from '../models/accountScope'

class CloudSync {
  initialized = false
  // What is out now: the memberships read, and each account's sync with whether its answers still land. `session`
  // changes at each sign-out: what a sign-in before left out is never joined.
  reaching?: Promise<void>
  syncing = new Map<string, { sync: Promise<void>; current: () => boolean }>()
  // The one sync more that follows what was out when a reconnect asked (all, `fresh`), until it begins.
  following?: Promise<void>
  session = 0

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
    this.reaching = undefined
    this.following = undefined
    this.syncing.clear()
    network.off('active', this.onNetworkActive)
  }

  // 'active' rather than 'connect' so a full re-sync waits until the window is in
  // front - sockets reconnect on 'connect' regardless, so nothing is missed.
  // Named so reset() can actually remove it: an inline closure left a listener
  // behind on every sign out, stacking a full sync per sign in cycle.
  // The network tick has taken its debt by now (services/Network connect): this ask is the sync the reconnect is owed.
  onNetworkActive = async () => {
    await dispatch.devices.expire()
    this.all({ fresh: true })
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

  /* Everything read again (sign-in, the window back in front after a reconnect). Asked for often at once — sign-in asks
     twice, the first network tick's 'active' and appReady — and made once:
     - the memberships are read once for everyone asking while they are out;
     - then each ask takes the account in use, and that account has one sync out at a time: asked for again, it is
       joined. An ask is never joined to another account's sync, and never to one whose account was forgotten since it
       began (another role found: its answers land nowhere, models/accountScope) — that account is read anew.
     An ask with no memberships read out joins the sync of the account in use, where there is one, without another.
     Signed out (reset), nothing out is joined by the next sign-in, and an ask still waiting starts nothing.
     `prune`: whether a saved connection no device answered for is dropped (connections.fetch) — not where the sync is
     to read again what an account's lock left out (accounts.reopen): a lock elsewhere may still hide one. That sync is
     always its own, memberships and all: one already out began while the account was locked, and its answer leaves
     out what the lock hid.
     `fresh`: the sync a reconnect is owed, every read of which begins after it. What is out began before — a read of
     it may have failed offline, or answered with what was — so it is not joined but followed: once nothing is out,
     one sync more is made. One, for however many reconnects ask while it waits; one that asks once it has begun is
     followed in turn. */
  all = async ({ prune = true, fresh = false }: { prune?: boolean; fresh?: boolean } = {}): Promise<void> => {
    if (!prune) {
      await this.memberships(false, true)
      return this.sync(selectActiveAccountId(store.getState()), prune)
    }
    if (fresh) {
      if (this.following) return this.following
      if (this.out().length) {
        const session = this.session
        // Until nothing is out: the account's sync an ask out now begins once its memberships are read is of it too.
        const ended = async () => {
          for (let out = this.out(); out.length; out = this.out()) await Promise.allSettled(out)
        }
        const following: Promise<void> = ended().then(() => {
          if (this.following === following) this.following = undefined
          if (session === this.session) return this.all()
        })
        this.following = following
        return following
      }
    }
    const session = this.session
    const joined = this.joinable(selectActiveAccountId(store.getState()))
    if (joined && !this.reaching) return joined
    // The sync the network tick owes the window's next focus after a reconnect (services/Network) is paid by an ask
    // whose every read begins from here on: one that begins the memberships read and then its account's sync. A
    // reconnect while they are out owes another; an ask that only joins what was out pays nothing.
    let pays = false
    if (!this.reaching) {
      pays = network.shouldSync
      network.shouldSync = false
      const reaching: Promise<void> = this.memberships(false, true).finally(() => {
        if (this.reaching === reaching) this.reaching = undefined
      })
      this.reaching = reaching
    }
    await this.reaching
    if (session !== this.session) return
    const accountId = selectActiveAccountId(store.getState())
    const out = this.joinable(accountId)
    if (out) {
      if (pays) network.shouldSync = true
      return out
    }
    // Still the sync to make: not once signed out, or once its account is forgotten — it is read anew then.
    const read = readFor(accountId)
    const current = () => session === this.session && read()
    const sync: Promise<void> = this.sync(accountId, prune, current).finally(() => {
      if (this.syncing.get(accountId)?.sync === sync) this.syncing.delete(accountId)
    })
    this.syncing.set(accountId, { sync, current })
    return sync
  }

  /** What is out now that an ask would join: the memberships read, and the sync of the account in use. Another
   *  account's sync is not waited on: it reads nothing of this one. */
  out() {
    const sync = this.joinable(selectActiveAccountId(store.getState()))
    return [...(this.reaching ? [this.reaching] : []), ...(sync ? [sync] : [])]
  }

  /** The account's sync out now, where its answers still land. */
  joinable(accountId: string) {
    const out = this.syncing.get(accountId)
    return out?.current() ? out.sync : undefined
  }

  /** An account read whole, its memberships read already. `current`: whether it is still the sync to make — one that
   *  is not starts no read more, so it never reads beside the sync that took its place. */
  sync = async (accountId: string, prune: boolean, current: () => boolean = () => true) => {
    console.log('CLOUD SYNC ALL')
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
