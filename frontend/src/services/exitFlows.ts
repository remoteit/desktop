import { graphQLRequestWithErrors } from './graphQL'
import { UNSUPPORTED, withoutDeviceSessions } from './graphQLDaemon'
import type { ExitFlow } from './adminExitFlows'

/* The flows through exits a person may see (graphql exitFlows; graphql-api docs/PROXY-GROUPS.md §15, "Exit flows: who
   may see them"): their own, through any exit; every flow of a device they manage — made through an exit, or carried as
   one —; every flow through an exit they manage. graphql decides: asked for a device they do not manage, it gives their
   own from it alone. Only a location under the stage's policy (policy STAGE) keeps a flow log; another has none.

   Newest first, a page at a time: each page hands back `next` to go on from, until there is none. A page reads a
   bounded part of the log, so over hours with few of these flows it may come back short, or empty, with a `next` still.
   A record logged twice can come again on a later page under the same id: kept once here.

   Device-session API only: an API without it answers UNSUPPORTED. */

// A device's flows, or a location's exit's.
export type ExitFlowsScope = { deviceId: string } | { location: string }

// location: the carrying member's location when read.
export type UserExitFlow = ExitFlow & { id: string; location?: { id: string; name: string } | null }

export type ExitFlowsPage = { flows: UserExitFlow[]; next: string | null; from: string | null; to: string | null }

// How far back people look (graphql moves from up to it; remote.it admins look further through Admin → Exit flows), and
// the windows offered, in hours: the longest is the whole of it.
export const LOOK_BACK_DAYS = 31
export const WINDOWS = [1, 24, 24 * 7, 24 * LOOK_BACK_DAYS]
export const DEFAULT_WINDOW = 24
export const PAGE_SIZE = 50

const FLOW_FIELDS = `id exitId start end destination up down location { id name } proto clientId accountId accountEmail
  address port localAccount personId personEmail`

const QUERY = `query ExitFlows($deviceId: String, $location: ID, $from: DateTime, $to: DateTime, $limit: Int, $after: String) {
  exitFlows(deviceId: $deviceId, location: $location, from: $from, to: $to, limit: $limit, after: $after) {
    flows { ${FLOW_FIELDS} } next from to
  }
}`

/* One page. UNSUPPORTED where the API has none; { reason } where graphql refused — a device or exit not there, a window
   beyond its bounds, a stage that keeps no flow log — in its words; 'ERROR' where it could not be read at all. */
export async function fetchExitFlows(
  scope: ExitFlowsScope,
  window: { hours: number; now?: Date },
  after?: string,
  limit = PAGE_SIZE
): Promise<ExitFlowsPage | { reason: string } | 'ERROR' | typeof UNSUPPORTED> {
  const to = window.now ?? new Date()
  const from = new Date(to.getTime() - window.hours * 3600000)
  const variables = {
    deviceId: 'deviceId' in scope ? scope.deviceId : undefined,
    location: 'location' in scope ? scope.location : undefined,
    from: from.toISOString(),
    to: to.toISOString(),
    limit,
    after,
  }
  const result = await graphQLRequestWithErrors(QUERY, variables)
  if (result === 'ERROR') return 'ERROR'
  if ('reason' in result)
    return withoutDeviceSessions(result.errors, 'exitFlows') ? UNSUPPORTED : { reason: result.reason }
  const page = result.data?.data?.exitFlows
  if (!page || !Array.isArray(page.flows)) return 'ERROR'
  return { flows: page.flows, next: page.next ?? null, from: page.from ?? null, to: page.to ?? null }
}

// Pages put together: a flow already shown (the same id) is not shown again.
export function appendFlows(shown: UserExitFlow[], page: UserExitFlow[]): UserExitFlow[] {
  const ids = new Set(shown.map(flow => flow.id))
  return [...shown, ...page.filter(flow => !ids.has(flow.id) && ids.add(flow.id))]
}
