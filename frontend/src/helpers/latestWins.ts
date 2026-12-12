/* A latest-wins ticket for one kind of request: `take(key)` before the call, and apply the answer only if the ticket it
   returns still says it is the newest taken for that key — what the request is of (an account), or none where there is
   one thing to read. `invalidate()` retires everything in flight without starting anything (a sign-out, a switch of
   target). */
export const latestWins = () => {
  let taken = 0
  let retired = 0
  const newest = new Map<unknown, number>()
  return {
    take: (key?: unknown) => {
      const ticket = ++taken
      newest.set(key, ticket)
      return () => ticket > retired && newest.get(key) === ticket
    },
    invalidate: () => void (retired = taken),
  }
}
