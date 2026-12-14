/* ONE place says locations changed: every change graphQLLocations makes — a location made, renamed, set, turned on or
   off, deleted, shared, tagged or offered; a member added, drained, resumed, retired or removed; a device's route —, as
   each is answered (refused or failed too: an answer lost may have been made all the same). Whoever keeps a list of
   locations follows it and reads again — the account's list (hooks/useAccountLocations) —, so a change made on a device's
   page, a dialog or the location's own page is in the list when it is next shown. Not waited for by the change; a page
   that must show the list as changed waits for locationsRead. */
const followers = new Set<() => unknown>()
let reading: Promise<void> = Promise.resolve()

/** Follows every change to locations, with how to read them again. Answers how to stop. */
export function followLocations(read: () => unknown): () => void {
  followers.add(read)
  return () => {
    followers.delete(read)
  }
}

/** Locations changed: every list of them reads again. A read that fails stops no other. */
export function locationsChanged(): Promise<void> {
  const round = Promise.all([...followers].map(async read => read()).map(each => each.catch(() => undefined))).then(
    () => undefined
  )
  reading = round
  return round
}

/** Done once the lists have read again for the last change said — one said meanwhile waited for too. */
export async function locationsRead(): Promise<void> {
  let round: Promise<void>
  do {
    round = reading
    await round
  } while (round !== reading)
}
