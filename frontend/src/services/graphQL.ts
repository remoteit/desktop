import { AxiosResponse } from 'axios'
import { post, resetErrorCount } from './post'
import { rememberPictures } from './userPictures'
import { store } from '../store'
import { accessNeedsOf, noteAccessNeeds, onlyAccessNeeds } from './accessNeeds'
import { startOf } from '../models/accountScope'

const CLIENT_DEPRECATED = '121'

// A dropped mutation may still have reached the server, so only reads are safe to resend.
const isRead = (query: String) => /^\s*(query\b|\{)/.test(String(query))

export async function graphQLBasicRequest(query: String, variables: ILookup<any> = {}, silent = false) {
  const response = await post({ query, variables }, '', silent, isRead(query))
  if (response === 'ERROR') return response
  const errors = graphQLGetErrors(response, silent, { query, variables })
  if (!errors && query.includes('picture')) rememberPictures(response.data?.data)
  return errors ? 'ERROR' : response
}

// A request whose refusal the caller shows itself, in graphql's own words — a refusal's reason (extensions.message),
// else the error's message, as a sentence — rather than the generic snackbar.
export async function graphQLRequestWithReason(query: String, variables: ILookup<any> = {}) {
  const result = await graphQLRequestWithErrors(query, variables)
  return result === 'ERROR' || !('reason' in result) ? result : { reason: result.reason }
}

// The same, with the errors beside the reason, for a caller that answers a code. `changeNeeds`: an access need it is
// refused with is the change's — what the session lacks for what the change would make (a stricter sign-in rule), not
// for the account as it is — so the account is not locked for it.
export async function graphQLRequestWithErrors(
  query: String,
  variables: ILookup<any> = {},
  { changeNeeds = false }: { changeNeeds?: boolean } = {}
) {
  const response = await post({ query, variables })
  if (response === 'ERROR') return response
  const errors = graphQLGetErrors(response, true, { query, variables }, !changeNeeds) as
    | undefined
    | (Error & { extensions?: { message?: string; code?: string } & ILookup<any> })[]
  if (!errors) return response
  const reason = errors[0]?.extensions?.message || errors[0]?.message || ''
  return { reason: reason.charAt(0).toUpperCase() + reason.slice(1), errors }
}

// A refusal's words, from a request made with graphQLRequestWithReason: '' where none was said; none for one that went
// through.
export const refusalOf = (result: Awaited<ReturnType<typeof graphQLRequestWithReason>>): string | undefined =>
  result === 'ERROR' ? '' : 'reason' in result ? result.reason : undefined

// For batched per-account queries: one account the token can't read must not discard the ones that resolved.
export async function graphQLPartialRequest(query: String, variables: ILookup<any> = {}) {
  const response = await post({ query, variables }, '', false, isRead(query))
  if (response === 'ERROR') return response
  graphQLGetErrors(response, false, { query, variables })
  if (query.includes('picture')) rememberPictures(response.data?.data, response.data?.errors)
  const fields = Object.values(response.data?.data || {})
  const resolved = fields.some(field => Object.values(field || {}).some(alias => alias != null))
  return resolved ? response : 'ERROR'
}

export function graphQLGetErrors(
  response: AxiosResponse,
  silent?: boolean,
  details?: { query: String; variables: ILookup<any> },
  noteNeeds = true
) {
  const { ui } = store.dispatch

  const errors: undefined | Error[] = response.data?.errors
  const warning: undefined | string = response.headers?.['X-R3-Warning']

  if (warning) {
    const code = warning.split(' ')[0]
    if (code === CLIENT_DEPRECATED) ui.deprecated()
  }

  if (errors) {
    errors.forEach(error => {
      console.error('graphQL error:', JSON.stringify(error, null, 2))
      if (details) console.error('graphQL error details:', JSON.stringify(details, null, 2))
    })
    // An org whose sign-in rule this sign-in does not meet: its account is locked in the switcher, and opening it asks
    // the person (services/accessNeeds). Said nowhere else: a background read must never pop up.
    if (noteNeeds) noteAccessNeeds(accessNeedsOf(errors), startOf(response))
    if (!silent && !onlyAccessNeeds(errors))
      store.dispatch.ui.set({
        errorMessage:
          'GraphQL: ' + errors[0].message + (errors.length > 1 ? ` (+${errors.length - 1} more errors)` : ''),
      })
  } else {
    resetErrorCount()
  }

  return errors
}
