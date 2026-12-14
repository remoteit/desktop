import { describe, it, expect } from 'vitest'
import { locationChoice, madeBy, openable, whoMayUse } from './publicAddressWords'

const t = ((_key: string, text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? '')) as any

describe('a location offered to make a public address on', () => {
  it('Remote.It’s by its badge and place; one’s own by its proxy server’s host; a local one marked so', () => {
    expect(
      locationChoice(t, {
        name: 'Portland',
        remoteit: true,
        place: { latitude: null, longitude: null, provider: 'AWS us-west-2' },
        proxy: { host: 'pdx1a-r3.example.com', local: false } as any,
      })
    ).toBe('Portland · Remote.It · AWS us-west-2')
    expect(
      locationChoice(t, {
        name: 'Printers',
        remoteit: false,
        place: null,
        proxy: { host: 'printers-acme.example.com', local: true } as any,
      })
    ).toBe('Printers · printers-acme.example.com · Local network')
  })
})

describe('a public address said', () => {
  it('who may use it, and whether a browser opens it', () => {
    expect(whoMayUse(t, { access: 'cidr', lockedIp: null, allow: ['203.0.113.0/24'] })).toBe('Only 203.0.113.0/24')
    expect(openable({ kind: 'https', url: 'https://pi.example.com' })).toBe(true)
    expect(openable({ kind: 'tcp', url: 'tcp://gw.example.com:30001' })).toBe(false)
  })
})

describe('who made a public address', () => {
  it('by email; by id where there is none to show; nothing where graphql names no one', () => {
    expect(madeBy(t, { createdBy: { id: 'U1', email: 'pat@example.com' } })).toBe('Made by pat@example.com')
    expect(madeBy(t, { createdBy: { id: 'ORG-1', email: null } })).toBe('Made by ORG-1')
    expect(madeBy(t, { createdBy: null })).toBe('')
  })
})
