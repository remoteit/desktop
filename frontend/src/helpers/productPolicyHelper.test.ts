import { describe, it, expect } from 'vitest'
import { itemCount, itemName } from './productPolicyHelper'

// i18next's plural pick, enough for the defaults: _one for 1, _other else.
const t = ((_key: string, a: any, b?: any) => {
  const fill = (text: string, values: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? '')
  if (typeof a === 'string') return fill(a, b)
  return fill(a.count === 1 ? a.defaultValue_one : a.defaultValue_other, a)
}) as any

describe('a product’s items, said', () => {
  it('a location its devices join, as graphql names the kind', () => {
    expect(itemName(t, { kind: 'location', name: 'Office' })).toBe('Location Office')
    expect(itemCount(t, 'location', 1)).toBe('1 location')
    expect(itemCount(t, 'location', 2)).toBe('2 locations')
  })

  it('a kind it does not know, as an item', () => {
    expect(itemCount(t, 'proxy', 2)).toBe('2 items')
  })
})
