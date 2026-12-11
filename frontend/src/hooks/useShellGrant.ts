import { useSyncExternalStore } from 'react'
import { oidcShellGrantStale, oidcShellSubscribe } from '../services/oidc'
import { shellRenewal, ShellRenewalState, subscribeShellRenewal } from '../services/shellGrant'

/** Whether the app's sign-in predates the app (`stale`: only ever in a shell that can renew it — and false again once
 *  it is renewed, which is when a page it refused reads again), and the round that renews it as it stands
 *  (services/shellGrant). */
export function useShellGrant(): ShellRenewalState & { stale: boolean } {
  const stale = useSyncExternalStore(oidcShellSubscribe, oidcShellGrantStale)
  const renewal = useSyncExternalStore(subscribeShellRenewal, shellRenewal)
  return { ...renewal, stale }
}
