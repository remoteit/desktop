import cloudSync from './CloudSync'
import { oidcClaims, oidcRenewShellGrant, oidcShellGrantStale, oidcShellSubscribe } from './oidc'

/* THE APP'S SIGN-IN RENEWED (services/oidc, "A sign-in older than the app"; thisDevice 1.15.0). Whether it is stale is
   the shell's word (oidcShellGrantStale); this is the one round that renews it, whichever notice asked — the app-wide
   one or a page whose read was refused — so they are busy together and say the same outcome.

   What the old grant was refused is read again when the shell says the sign-in is current again, however it came to be
   — this page's round, or one asked from another window of the app: the account's own reads here, and each mounted
   page's by `stale` turning false (hooks/useShellGrant). */

export type ShellRenewalState = {
  renewing: boolean
  /** Why the last round changed nothing: it left the sign-in as it was, an earlier one is still open in the browser, or
   *  it failed. A cancel says none. */
  problem?: 'unchanged' | 'busy' | 'failed'
}

let state: ShellRenewalState = { renewing: false }
const listeners = new Set<() => void>()
const set = (next: ShellRenewalState) => {
  state = next
  listeners.forEach(listener => listener())
}

export const shellRenewal = (): ShellRenewalState => state
export function subscribeShellRenewal(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** One round at a time: a second press while the browser is open opens no second one. */
export async function renewShellGrant(): Promise<void> {
  if (state.renewing) return
  set({ renewing: true })
  const outcome = await oidcRenewShellGrant()
  set({ renewing: false, problem: outcome === 'renewed' || outcome === 'cancelled' ? undefined : outcome })
}

// Stale, then current for the same person: memberships and organizations read again — what the grant added can change
// what this sign-in reaches (a joined account's). Signed out, there is no one to read for; another person's sign-in
// reloads the page, and nothing of theirs is read into this one.
const staleSub = () => (oidcShellGrantStale() ? oidcClaims()?.sub : undefined)
let wasStale = staleSub()
oidcShellSubscribe(() => {
  const now = staleSub()
  const renewed = !!wasStale && !now && oidcClaims()?.sub === wasStale
  wasStale = now
  if (renewed) void cloudSync.core()
})
