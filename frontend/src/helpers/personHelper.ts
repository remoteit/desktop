// A person graphql names by reference (its UserReference): who set, chose, consented to or opened something.
export type PersonRef = { id: string; email: string | null }

// A person as a line names them: their email; their id where graphql has none (an account since deleted).
export const personName = (person: PersonRef | null | undefined): string | null =>
  person ? person.email || person.id : null
