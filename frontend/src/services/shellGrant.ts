import cloudSync from './CloudSync'
import { oidcRenewShellGrant } from './oidc'

/* THE APP'S SIGN-IN RENEWED (services/oidc, "A sign-in older than the app"; thisDevice 1.15.0). Whether it is stale is
   the shell's word (oidcShellGrantStale); this is the one round that renews it, whichever notice asked — the app-wide
   one or a page whose read was refused — so they are busy together and say the same outcome. Renewed, what the old
   grant was refused is read again: the account's own reads here, and each mounted page's by `renewals`. */

export type ShellRenewalState = {
  renewing: boolean
  /** Why the last round changed nothing: the browser answered as another account, or it failed. A cancel says none. */
  problem?: 'other' | 'failed'
  /** Rounds that replaced the grant: a page that was refused reads again when it grows. */
  renewals: number
}

let state: ShellRenewalState = { renewing: false, renewals: 0 }
const listeners = new Set<() => void>()
const set = (next: Partial<ShellRenewalState>) => {
  state = { ...state, ...next }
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
  set({ renewing: true, problem: undefined })
  const outcome = await oidcRenewShellGrant()
  if (outcome !== 'renewed') return set({ renewing: false, problem: outcome === 'cancelled' ? undefined : outcome })
  set({ renewing: false, renewals: state.renewals + 1 })
  // Memberships and organizations: what the grant added can change what this sign-in reaches (a joined account's).
  await cloudSync.core()
}
