import { graphQLRequestWithReason } from './graphQL'

/* The flows through Remote.It's public exits (graphql adminExitFlows, resolvers/exit-flows-resolver.ts): each exit logs
   one record per flow it carried when the flow ends — its start and end, the account charged, the client device, the
   session, the address and port the internet saw, the destination, the bytes each way, the OS account on the client
   that opened it and the person signed in on that account. exitId is the member device that carried it; location, its
   location when read (none for one since deleted).

   A lookup answers a complaint: one of our addresses, a port, or both, and a time; the flows open within withinMinutes
   either side of it, across every exit, gone ones too, found up to laterHours after for those that ended later. Nothing
   else narrows it on graphql's side, and there is no cursor: a lookup gives at most `limit` flows, earliest first, and
   says when more matched. Remote.It admins alone, and graphql logs every lookup: who asked, what, how many it found. */

export type ExitFlow = {
  exitId: string
  location: { id: string; name: string } | null
  start: string
  end: string
  accountId: string | null // charged for the exit's session
  accountEmail: string | null
  clientId: string | null // the device that used the exit
  sessionId: string | null
  proto: string
  address: string // the address the internet saw
  port: number // and its port
  source: string // the exit's own address and port
  destination: string
  up: number // bytes to the destination
  down: number // and from it
  received: string
  localAccount: string | null // a UID, or a SID on Windows
  personId: string | null
  personEmail: string | null
}

export type ExitFlowsFound = { flows: ExitFlow[]; truncated: boolean; from: string | null; to: string | null }

export type ExitFlowLookup = {
  at: Date
  address?: string
  port?: number
  withinMinutes?: number
  laterHours?: number
  limit?: number
}

// graphql's own bounds (services/exit-flows.ts LIMITS, DEFAULTS); it refuses beyond them and says why.
export const WITHIN_MINUTES = [5, 15, 30, 60, 180]
export const LATER_HOURS = [0, 1, 6, 24]
export const LIMITS = [200, 500, 1000]
export const DEFAULTS = { withinMinutes: 15, laterHours: 1, limit: 200 }

const QUERY = `query AdminExitFlows($at: DateTime!, $address: String, $port: Int, $withinMinutes: Int, $laterHours: Int,
  $limit: Int) {
  adminExitFlows(at: $at, address: $address, port: $port, withinMinutes: $withinMinutes, laterHours: $laterHours,
    limit: $limit) {
    flows { exitId location { id name } start end accountId accountEmail clientId sessionId proto address port source
      destination up down received localAccount personId personEmail }
    truncated from to
  }
}`

/* One lookup. { reason } where graphql refused it — an address that is not one, neither address nor port, a window
   beyond its bounds, a stage that keeps no flow log — in its words; 'ERROR' where it could not be read at all. */
export async function fetchAdminExitFlows(
  lookup: ExitFlowLookup
): Promise<ExitFlowsFound | { reason: string } | 'ERROR'> {
  const result = await graphQLRequestWithReason(QUERY, {
    at: lookup.at.toISOString(),
    address: lookup.address?.trim() || undefined,
    port: lookup.port,
    withinMinutes: lookup.withinMinutes,
    laterHours: lookup.laterHours,
    limit: lookup.limit,
  })
  if (result === 'ERROR') return 'ERROR'
  if ('reason' in result) return { reason: result.reason }
  const found = result.data?.data?.adminExitFlows
  if (!found || !Array.isArray(found.flows)) return 'ERROR'
  return { flows: found.flows, truncated: !!found.truncated, from: found.from ?? null, to: found.to ?? null }
}

// Who on the client opened a flow: "pat@example.com on account 501", the person by ID where graphql has no email for
// them, the OS account alone where no one was signed in on it; null where the client said neither.
export function flowOpener(flow: Partial<Pick<ExitFlow, 'localAccount' | 'personId' | 'personEmail'>>): string | null {
  const person = flow.personEmail || flow.personId
  if (person && flow.localAccount) return `${person} on account ${flow.localAccount}`
  if (person) return person
  if (flow.localAccount) return `OS account ${flow.localAccount}`
  return null
}
