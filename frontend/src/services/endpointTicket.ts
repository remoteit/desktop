import { graphQLGetErrors } from './graphQL'
import { httpsOnly } from '../helpers/utilHelper'
import { post } from './post'

// What asking for a ticket came to: where to go back to with it; refused — the person, or the link itself, whoever asks —;
// or not answered — the network, the server —, which may be asked again.
export type EndpointTicket = { url: string } | 'REFUSED' | 'GONE' | 'FAILED'

// graphql's refusals for who is asking.
const ACCESS = ['NO_ACCESS', 'NOT_AUTHORIZED']
// Its refusal of what is asked for: an endpoint that is gone, or a return address that is not its own.
const INVALID = 'INVALID_ARGUMENT'

/** A ticket for a signed-in endpoint, asked as the page's own person: what another account reaches comes through
 *  joining it to them (graphql resolves the join), never through asking as another sign-in. */
export async function endpointTicket(endpointId: string, returnUrl: string): Promise<EndpointTicket> {
  const query = ` mutation EndpointTicket($endpointId: String!, $returnUrl: String!) {
          endpointTicket(endpointId: $endpointId, returnUrl: $returnUrl)
        }`
  const variables = { endpointId, returnUrl }
  const response = await post({ query, variables })
  if (response === 'ERROR') return 'FAILED'
  const codes: string[] | undefined = response.data?.errors?.map((error: any) => error.extensions?.code ?? '')
  const errors = graphQLGetErrors(response, false, { query, variables })
  if (errors) return codes?.some(code => ACCESS.includes(code)) ? 'REFUSED' : codes?.includes(INVALID) ? 'GONE' : 'FAILED'
  const url = httpsOnly(response.data?.data?.endpointTicket)
  return url ? { url } : 'FAILED'
}
