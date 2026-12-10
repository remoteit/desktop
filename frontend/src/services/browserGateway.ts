import { graphQLBasicRequest } from './graphQL'
import { BROWSER_PLATFORM } from './browserClients'

/* What registers this browser's one shared remote.it client — connectd built for the browser (presence-server
   docs/browser-client-plan.md §5a): a one-time code and where to sign in, given to the client when it asks for them
   (services/browserClient). A client already registered ignores any code handed to it after.

   ONE CLIENT, ONE PERSON AT A TIME. The browser has one client, registered once as the page's own person, its maker:
   its code is always asked as them. The portal's current account is signed in on it (services/browserSignIns), and
   only that one: what other accounts reach comes through joining them to it, never through several sign-ins at once. */

export type Handoff = { code: string; presence: string[]; reflector: string }

// A browser's client is kept, and used again on the next visit; one never back — a browser given up, a profile deleted —
// is disabled by graphql's expiry after this long offline (reason expired), and restores itself if it does come back.
export const BROWSER_CLIENT_TIMEOUT_SECONDS = 30 * 24 * 60 * 60

export async function handoff(): Promise<Handoff | null> {
  const response = await graphQLBasicRequest(`query BrowserClientHandoff {
    deviceSessionServers { presence reflector }
    login { registrationCode(name: "browser", clientOnly: true, userMode: true, oneTimeUse: true, timeout: ${BROWSER_CLIENT_TIMEOUT_SECONDS}, platform: ${BROWSER_PLATFORM}) }
  }`)
  if (response === 'ERROR') return null
  const data = response.data?.data
  const servers = data?.deviceSessionServers
  const code = data?.login?.registrationCode
  if (!servers || !code) return null
  return { code, presence: servers.presence, reflector: servers.reflector }
}
