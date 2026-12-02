import { OAUTH_ACCOUNT_RESOURCE, OAUTH_ISSUER } from '../constants'
import { graphQLBasicRequest } from './graphQL'
import { oidcClaims, oidcResourceRequest, oidcReturnHere, oidcShell } from './oidc'
import { windowOpen } from './browser'

/* JOINED ACCOUNTS (multi-account design, "Company email and joining"; contract §1.6, §2.7, §4.1). The join itself is
   Permitteer's: who is joined to whom, read and ended through its account API (`/account/api/joins`), and made on its
   own page, in the browser this person signs in with (`ISS/account/joins/new`), since joining asks for a fresh
   sign-in as the account joined. What a join reaches is graphql's: each joined account's organizations and its state
   on this sign-in (`login { joinedAccounts }`), and where its notifications go (`setJoinNotifications`). */

export type JoinNotifications = 'BOTH' | 'JOINED' | 'PRIMARY'

/** A joined account, as both say it: Permitteer's join, and what graphql reaches through it. */
export type JoinedAccount = {
  id: string
  email: string
  created?: string
  suspended: boolean
  organizations: { id: string; name: string }[]
  /** graphql's word for it on this sign-in (`active`, or what it needs); none from an API without it. */
  status?: string
  notifications?: JoinNotifications
}

export type JoinedTo = { id: string; maskedEmail: string; created?: string }

export type Joins = { joined: JoinedAccount[]; joinedTo: JoinedTo | null }

type PermitteerJoins = {
  primaryOf?: { id: string; email: string; created_at?: string; suspended?: boolean }[]
  joinedTo?: { id: string; masked_email: string; created_at?: string } | null
}

const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase()

/** Both read and put together; undefined where Permitteer could not be read (graphql's half is optional). */
export async function readJoins(): Promise<Joins | undefined> {
  const [permitteer, reached] = await Promise.all([
    unreached(oidcResourceRequest<PermitteerJoins>(OAUTH_ACCOUNT_RESOURCE, '/joins')),
    graphQLJoinedAccounts(),
  ])
  if (permitteer.status !== 200 || !permitteer.body) return undefined
  const joined = (permitteer.body.primaryOf ?? []).map(join => {
    const there = reached.find(account => same(account.email, join.email))
    return {
      id: join.id,
      email: join.email,
      created: join.created_at,
      suspended: !!join.suspended,
      organizations: there?.organizations ?? [],
      status: there?.status,
      notifications: there?.notifications,
    }
  })
  const to = permitteer.body.joinedTo
  return {
    joined,
    joinedTo: to ? { id: to.id, maskedEmail: to.masked_email, created: to.created_at } : null,
  }
}

type Reached = {
  email: string
  organizations: { id: string; name: string }[]
  status?: string
  notifications?: JoinNotifications
}

// graphql's half, silent: an API without it reaches nothing through a join yet, which says nothing of the joins. The
// notification choice is read on its own, so an API without that field still lists the rest.
async function graphQLJoinedAccounts(): Promise<Reached[]> {
  const result = await graphQLBasicRequest(
    '{ login { joinedAccounts { email organizations { id name } status } } }',
    {},
    true
  )
  if (result === 'ERROR') return []
  const accounts: Reached[] = result.data?.data?.login?.joinedAccounts ?? []
  const choices = await graphQLBasicRequest('{ login { joinedAccounts { email notifications } } }', {}, true)
  if (choices !== 'ERROR')
    for (const each of choices.data?.data?.login?.joinedAccounts ?? []) {
      const account = accounts.find(a => same(a.email, each?.email))
      if (account && ['BOTH', 'JOINED', 'PRIMARY'].includes(each.notifications))
        account.notifications = each.notifications
    }
  return accounts
}

/** A join ended, from either side. */
export async function unjoin(id: string): Promise<boolean> {
  const r = await unreached(
    oidcResourceRequest(OAUTH_ACCOUNT_RESOURCE, `/joins/${encodeURIComponent(id)}`, { method: 'DELETE' })
  )
  return r.status >= 200 && r.status < 300
}

/** Permitteer out of reach (offline, a request that never got an answer) is an answer like any refusal: the callers say
 *  "could not" and let the person try again, rather than being left waiting on a rejection nobody catches. */
async function unreached<T>(request: Promise<{ status: number; body?: T }>): Promise<{ status: number; body?: T }> {
  try {
    return await request
  } catch (error) {
    console.warn('JOINS: Permitteer not reached —', error instanceof Error ? error.message : error)
    return { status: 0 }
  }
}

/** Where a joined account's notifications go: both, the joined account only, or the primary only. */
export async function setJoinNotifications(joinedEmail: string, mode: JoinNotifications): Promise<boolean> {
  const result = await graphQLBasicRequest(
    `mutation SetJoinNotifications($joinedEmail: String!, $mode: JoinNotifications!) {
      setJoinNotifications(joinedEmail: $joinedEmail, mode: $mode)
    }`,
    { joinedEmail, mode }
  )
  return result !== 'ERROR'
}

/** This portal's Joined accounts page (Router.tsx). */
export const JOINED_ROUTE = '/account/joined'

/** Permitteer's page that joins an account to this one: a new one, or `email` proved again (`resume`, a suspended join's
 *  id). It names THIS portal's account (`primary`, its Permitteer subject): the join is that account's whichever account
 *  the browser has active, and a browser not signed in as it asks the person to sign in as it first. On the web it comes
 *  back to this Joined accounts page when it is over (`return`). */
export function joinURL(email?: string, resume?: string): string {
  const url = new URL(`${OAUTH_ISSUER}/account/joins/new`)
  const primary = oidcClaims()?.sub
  if (primary) url.searchParams.set('primary', primary)
  if (email) url.searchParams.set('email', email)
  if (resume) url.searchParams.set('resume', resume)
  const back = oidcReturnHere(JOINED_ROUTE)
  if (back) url.searchParams.set('return', back)
  return url.toString()
}

/** Opens one of Permitteer's own pages where this person signs in, so its session is the one there: a tab on the web,
 *  the system browser from an app (the desktop app's windows go there; a phone's sign-in shares the system browser's). */
export async function openJoinPage(email?: string, resume?: string) {
  await windowOpen(joinURL(email, resume), '_blank', oidcShell())
}
