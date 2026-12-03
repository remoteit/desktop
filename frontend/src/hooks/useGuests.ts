import { useEffect, useSyncExternalStore } from 'react'
import { accountGeneration, subscribeForgettings } from '../models/accountScope'
import { useSelector, useDispatch } from 'react-redux'
import { Dispatch } from '../store'
import { selectOrganization } from '../selectors/organizations'
import { selectActiveAccountId } from '../selectors/accounts'

// Lazily loads the active org's guests (they are not part of the normal
// organization.fetch query) and returns them along with the loaded flag. Safe
// to call from any page that needs guest data — the fetch only fires once per
// account.
export function useGuests(): { guests: IGuest[]; guestsLoaded: boolean } {
  const dispatch = useDispatch<Dispatch>()
  const accountId = useSelector(selectActiveAccountId)
  const { guests, guestsLoaded } = useSelector(selectOrganization)
  // A read voided as the account is forgotten or let in never says it is loaded: read again.
  const generation = useSyncExternalStore(subscribeForgettings, () => accountGeneration(accountId))

  useEffect(() => {
    if (!guestsLoaded) dispatch.organization.fetchGuests(accountId)
  }, [guests, guestsLoaded, accountId, generation])

  return { guests, guestsLoaded }
}
