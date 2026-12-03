import { useEffect, useState, useSyncExternalStore } from 'react'
import { multiPortServicesOn } from '../services/multiPortServices'
import { accountGeneration, subscribeForgettings } from '../models/accountScope'

// Whether the account's services take a list of ports (services/multiPortServices): false until it is known. Asked
// again where the account is forgotten or let in while shown (models/accountScope) — what was known stays meanwhile,
// so an open form keeps its ports — and an answer to a read made before is not taken.
export function useMultiPortServices(accountId?: string): boolean {
  const [known, setKnown] = useState<{ accountId?: string; on: boolean }>({ on: false })
  const generation = useSyncExternalStore(subscribeForgettings, () => (accountId ? accountGeneration(accountId) : ''))
  useEffect(() => {
    let current = true
    multiPortServicesOn(accountId).then(on => current && setKnown({ accountId, on }))
    return () => {
      current = false
    }
  }, [accountId, generation])
  return known.accountId === accountId && known.on
}
