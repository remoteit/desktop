import { post } from './post'
import { graphQLBasicRequest, graphQLGetErrors, graphQLRequestWithReason } from './graphQL'
import { UNSUPPORTED, withoutDeviceSessions } from './graphQLDaemon'
import { endpointsChanged } from './endpointChanges'
import type { AddressMove, LocationPolicy, UserRef } from './graphQLLocations'

/* Public addresses (endpoints) and the names they are under (graphql-api docs/PROXY-GROUPS.md §14, docs/LOCATIONS.md):
   each is made on a location with its proxy role on (services/graphQLLocations) — its tcp and udp ones at the proxy's
   host, each at a port, its https ones at names of their own —, every name under the stage's proxy zone and its one
   certificate, or under the proxy's own name or its account's base once those are active. A refusal comes back in
   graphql's words. Device-session API only: an API without it answers UNSUPPORTED, for the caller to hide itself. */

// The stage's certificate, for every proxy name: held, or not issued yet.
export type ProxyCertificate = 'ready' | 'pending'

/* An own proxy's own name (§14, decision 48), at least one label under a domain its owner controls: office.example.com,
   never example.com itself. Three CNAMEs prove it is theirs: the name and *.<name> at the proxy's name, and
   _acme-challenge.<name> at a token of remote.it's, through which remote.it issues and renews its certificate. It is
   pending until they are all found, verified once they are (its addresses not moved yet), active once its addresses are
   moved under it and served, and broken once a record is gone or wrong after that: it keeps serving until its
   certificate would need renewing, which then fails. */
export type ProxyNameState = 'pending' | 'verified' | 'active' | 'broken'

// A record to add where the name's DNS is hosted, and what remote.it found of it at the last check: seen is what DNS
// answered instead, where it answered something else.
export type ProxyNameRecord = { name: string; type: string; value: string; found: boolean; seen: string | null }

// The own name's certificate, remote.it's to issue and renew through its _acme-challenge record.
export type ProxyNameCertificate = 'pending' | 'ready' | 'failed'

/* How a proxy has its own name: name, one of its own, claimed on its page by the three CNAMEs above; base, given by
   its account's base (AccountProxyBase) — <label>.<base>, its records and certificate remote.it's to keep —, with no
   records of its own, neither set nor removed on its page. */
export type ProxyNameVia = 'name' | 'base'

export type ProxyOwnName = {
  name: string
  state: ProxyNameState
  via: ProxyNameVia
  records: ProxyNameRecord[] // none for one given by the account's base
  certificate: ProxyNameCertificate | null
  checked: string | null // when its records were last checked
  problem: string | null // what is not right, in graphql's words
}

// An own name as a list of proxies shows it: the name, where it stands, and how it was given.
export type ProxyOwnNameBrief = Pick<ProxyOwnName, 'name' | 'state' | 'via'>

export type EndpointKind = 'https' | 'tcp' | 'udp'
export type EndpointAccess = 'public' | 'signed-in' | 'ip-locked' | 'latch' | 'cidr'
export type EndpointLifetime = 'temporary' | 'permanent'

export type Endpoint = {
  id: string
  serviceId: string
  // The location it is on: its policy (STAGE: public transfer charged as the stage's), and its proxy where you may see
  // it — its host and whether it is local.
  location: {
    id: string
    name: string
    remoteit: boolean
    settings: { policy: LocationPolicy }
    proxy: { host: string; local: boolean } | null
  }
  kind: EndpointKind
  lifetime: EndpointLifetime
  access: EndpointAccess
  lockedIp: string | null
  allow: string[] | null
  host: string
  port: number | null
  url: string
  // On a local proxy, where it is reached besides its public name: the .local name its devices announce on their
  // network, then — a tcp or udp one — each device's IP and port in service. An https one has no address at an IP: a
  // device tells which endpoint a visitor wants by the name asked for. None on an Internet proxy.
  localAddresses: string[]
  created: string
  // Who made it: the person who asked, or — one the cloud made for a connect link or a web address — its owner.
  createdBy: UserRef | null
  expires: string | null
  webAddress: boolean // its service's web address (services/webAddress): made again when removed
}

export type NewEndpoint = {
  kind: EndpointKind
  access: EndpointAccess
  lifetime: EndpointLifetime
  location?: string
  lockedIp?: string
  allow?: string[]
}

export const ENDPOINT_FIELDS = `id serviceId location { id name remoteit settings { policy } proxy { host local } } kind
  lifetime access
  lockedIp allow host port url localAddresses created createdBy { id email } expires webAddress`
const RECORD_FIELDS = 'records { name type value found seen }'

async function read<T>(query: string, variables: ILookup<any>, marker: string, pick: (data: any) => T) {
  const response = await post({ query, variables })
  if (response === 'ERROR') return 'ERROR' as const
  const errors = graphQLGetErrors(response, true, { query, variables })
  if (withoutDeviceSessions(errors, marker)) return UNSUPPORTED
  if (errors) return 'ERROR' as const
  return pick(response.data?.data)
}

async function names<T>(field: string, mutation: string, variables: ILookup<any>): Promise<T | { reason: string }> {
  const result = await graphQLRequestWithReason(mutation, variables)
  if (result === 'ERROR') return { reason: '' }
  if ('reason' in result) return result
  return result.data?.data?.[field] ?? { reason: '' }
}

/* An own name's addresses moved under it, or back: every endpoint address before and after, and the certificate its
   https endpoints are served with after. */
export type OwnNameMove = {
  addresses: AddressMove[]
  certificate: ProxyNameCertificate | ProxyCertificate
  applied: boolean
}

const OWN_NAME_MOVE_FIELDS = 'addresses { endpoint kind from to } certificate applied'

/* The account's base for its proxies' names (§14, decision 48, wave 3b), a paid feature — a plan that includes it;
   one per account: a subdomain the account controls, proxies.example.com, delegated to remote.it by NS records added
   at its DNS, to a zone remote.it makes for it. Pending until the delegation is seen; verified once it is (no proxy
   moved yet); active once the account's proxies are moved under it — each named <label>.<base>, but one with a name of
   its own, remote.it writing their records and keeping their certificates —; broken once a record is gone or wrong
   after that. For the account's admins: none for anyone else. Refused in graphql's words: a plan without it, a name
   reserved, not a subdomain or taken, a base verified or applied held ("remove … first": a pending one is replaced). */
export type ProxyBaseState = 'pending' | 'verified' | 'active' | 'broken'

export type AccountProxyBase = {
  base: string
  state: ProxyBaseState
  nameServers: string[] // the zone's, remote.it's: what its NS records name
  records: ProxyNameRecord[] // the NS records to add, each as the last check found it
  checked: string | null // when the delegation was last checked
  problem: string | null // what is not right, in graphql's words
  proxies: number // the account's proxies named under it
  removeAt?: string | null // when remote.it takes it away unless something changes first
  removeReason?: 'plan' | 'pending' | null // the plan no longer includes a base, or it is not delegated
}

const BASE_FIELDS = `base state nameServers ${RECORD_FIELDS} checked problem proxies removeAt removeReason`

/* The account's proxies moved under its base, or back to their names before: a names move a proxy — the proxy, its
   name after (under the base, <label>.<base>; back, its host), each endpoint address before and after, and the
   certificate its https endpoints are served with after (under the base, the base's: pending, ready or failed; back,
   the stage's) —, each proxy that moves; a proxy with a name of its own moves neither way. Whether it was done, or only
   said. */
export type ProxyMove = { location: { id: string; name: string }; host: string; ownName: string | null } & OwnNameMove
export type BaseMove = { moves: ProxyMove[]; applied: boolean }

const BASE_MOVE_FIELDS = `moves { location { id name } host ownName ${OWN_NAME_MOVE_FIELDS} } applied`

// The account's base as it stands, for an admin of it; none for another, or before one is set.
export const graphQLProxyBase = (accountId: string) =>
  read<AccountProxyBase | null>(
    `query ProxyBase($accountId: String) { proxyBase(accountId: $accountId) { ${BASE_FIELDS} } }`,
    { accountId },
    'proxyBase',
    data => data?.proxyBase ?? null
  )

// A base claimed: pending until its delegation is seen, with the NS records to add.
export const graphQLSetAccountProxyBase = (accountId: string, base: string) =>
  names<AccountProxyBase>(
    'setAccountProxyBase',
    ` mutation SetAccountProxyBase($accountId: String, $base: String!) {
      setAccountProxyBase(accountId: $accountId, base: $base) { ${BASE_FIELDS} }
    }`,
    { accountId, base }
  )

// Its delegation checked now (the base read again after says what was found): which proxies' addresses would move
// under it, and with apply — the delegation seen — moved.
export const graphQLVerifyAccountProxyBase = (accountId: string, apply: boolean) =>
  names<BaseMove>(
    'verifyAccountProxyBase',
    ` mutation VerifyAccountProxyBase($accountId: String, $apply: Boolean) {
      verifyAccountProxyBase(accountId: $accountId, apply: $apply) { ${BASE_MOVE_FIELDS} }
    }`,
    { accountId, apply }
  )

// The base given up: which proxies' addresses would move back, and with apply moved, its zone deleted.
export const graphQLRemoveAccountProxyBase = (accountId: string, apply: boolean) =>
  names<BaseMove>(
    'removeAccountProxyBase',
    ` mutation RemoveAccountProxyBase($accountId: String, $apply: Boolean) {
      removeAccountProxyBase(accountId: $accountId, apply: $apply) { ${BASE_MOVE_FIELDS} }
    }`,
    { accountId, apply }
  )

// A service's endpoints: all of them for whoever manages it, otherwise one's own.
export async function graphQLServiceEndpoints(
  deviceId: string,
  serviceId: string
): Promise<Endpoint[] | 'ERROR' | typeof UNSUPPORTED> {
  const query = `query ServiceEndpoints($id: [String!]!) {
      login { device(id: $id) { id services { id endpoints { ${ENDPOINT_FIELDS} } } } }
    }`
  const variables = { id: [deviceId] }
  const response = await post({ query, variables })
  if (response === 'ERROR') return 'ERROR'
  const errors = graphQLGetErrors(response, true, { query, variables })
  if (withoutDeviceSessions(errors, 'endpoints')) return UNSUPPORTED
  if (errors) return 'ERROR'
  return (
    response.data?.data?.login?.device?.[0]?.services?.find((s: { id: string }) => s.id === serviceId)?.endpoints ?? []
  )
}

// A change to endpoints, answered — made, refused or failed, its answer lost perhaps: every list of them reads again
// (services/endpointChanges). Not waited for: what the change answers is not held up by a list.
async function changing<T>(request: Promise<T>) {
  try {
    return await request
  } finally {
    void endpointsChanged()
  }
}

// Made on the location named, or on the pool's nearest the device in service.
export const graphQLCreateEndpoint = (serviceId: string, endpoint: NewEndpoint) =>
  changing(
    graphQLBasicRequest(
      ` mutation CreateEndpoint($serviceId: String!, $kind: String!, $access: String!, $lifetime: String,
        $location: ID, $lockedIp: String, $allow: [String!]) {
        createEndpoint(serviceId: $serviceId, kind: $kind, access: $access, lifetime: $lifetime, location: $location,
          lockedIp: $lockedIp, allow: $allow) { ${ENDPOINT_FIELDS} }
      }`,
      { serviceId, ...endpoint }
    )
  )

export const graphQLRemoveEndpoint = (id: string) =>
  changing(graphQLBasicRequest(` mutation RemoveEndpoint($id: String!) { removeEndpoint(id: $id) }`, { id }))

// Where an endpoint is reached, as a person would type it: graphql's url — under its proxy's own name once that is
// active —, an https one's whole, a tcp or udp one's host and port, its scheme dropped.
export const endpointAddress = (endpoint: Pick<Endpoint, 'kind' | 'url' | 'host' | 'port'>) =>
  endpoint.kind === 'https'
    ? endpoint.url
    : endpoint.url.startsWith(`${endpoint.kind}://`)
    ? endpoint.url.slice(endpoint.kind.length + 3)
    : `${endpoint.host}:${endpoint.port}`


export function graphQLSetServicePublicProxy(serviceId: string, enabled: boolean) {
  return names<boolean>(
    'setServicePublicProxy',
    'mutation SetServicePublicProxy($serviceId: String!, $enabled: Boolean!) { setServicePublicProxy(serviceId: $serviceId, enabled: $enabled) }',
    { serviceId, enabled }
  )
}
