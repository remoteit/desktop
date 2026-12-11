/* ONE place says a service's endpoints — its public addresses — changed: the requests that change them
   (services/graphQLProxy: one made, removed, or moved to another proxy, a proxy deleted or closed to public addresses
   with those it had), as each is answered — failed too, for a
   request whose answer was lost may have been made all the same. Whoever lists endpoints follows it and reads again:
   the Public addresses page, a service's own section. So a list still shown beside the page a change is made on (a
   panel beside it, the page gone back to) has the change at once, wherever it was made, and no page nudges another.
   The request does not wait for them — what it answers (a new address to open) is not held up by a list —; whoever
   shows a list and made the change waits for endpointsRead before it lets the list be used again. */
const followers = new Set<() => unknown>()
let reading: Promise<void> = Promise.resolve()

/** Follows every change to endpoints, with how to read them again. Answers how to stop. */
export function followEndpoints(read: () => unknown): () => void {
  followers.add(read)
  return () => {
    followers.delete(read)
  }
}

/** Endpoints changed: every list of them reads again. A read that fails stops no other. */
export function endpointsChanged(): Promise<void> {
  const round = Promise.all([...followers].map(async read => read()).map(each => each.catch(() => undefined))).then(
    () => undefined
  )
  reading = round
  return round
}

/** Done once the lists have read again for the last change said — one said meanwhile waited for too: a list keeps
 *  only its last read (hooks/useLastRead), so the earlier round's answer is not the list's. */
export async function endpointsRead(): Promise<void> {
  let round: Promise<void>
  do {
    round = reading
    await round
  } while (round !== reading)
}
