import { describe, it, expect } from 'vitest'
import { ConnectSituation, chooseRoutes } from './connectRoutes'

const none: ConnectSituation = { address: false, terminal: false, localPort: false }

describe('the service page’s primary way to connect', () => {
  it('the app with Access on: by the service’s address', () => {
    expect(chooseRoutes({ ...none, address: true, terminal: true, localPort: true })).toEqual({
      primary: 'address',
      others: ['terminal', 'localPort', 'public'],
    })
  })

  it('a browser and an ssh service: a terminal', () => {
    expect(chooseRoutes({ ...none, terminal: true })).toEqual({ primary: 'terminal', others: ['public'] })
  })

  it('a machine that offers a local port and nothing better: the local port', () => {
    expect(chooseRoutes({ ...none, localPort: true })).toEqual({ primary: 'localPort', others: ['public'] })
  })

  it('nothing else, a web service with no agent here included: through a public address', () => {
    expect(chooseRoutes(none)).toEqual({ primary: 'public', others: [] })
  })

  it('a route the person turned on leads: an open local port, or a connection through a public address', () => {
    expect(chooseRoutes({ ...none, terminal: true, localPort: true, localPortChosen: true }).primary).toBe('localPort')
    expect(chooseRoutes({ ...none, terminal: true, publicActive: true })).toEqual({
      primary: 'public',
      others: ['terminal'],
    })
  })
})

describe('a web service opened at its web address', () => {
  it('no agent here: its web address, and never a public address', () => {
    expect(chooseRoutes({ ...none, web: 'address' })).toEqual({ primary: 'webAddress', others: [] })
  })

  it('the app with Access on: by its address, its web address one step away', () => {
    expect(chooseRoutes({ ...none, address: true, web: 'address' })).toEqual({
      primary: 'address',
      others: ['webAddress'],
    })
  })

  it('could not be checked: that, and trying again, in place of a public address', () => {
    expect(chooseRoutes({ ...none, web: 'unchecked' })).toEqual({ primary: 'webUnchecked', others: [] })
    expect(chooseRoutes({ ...none, address: true, web: 'unchecked' })).toEqual({
      primary: 'address',
      others: ['webUnchecked'],
    })
  })

  it('not known yet: nothing to choose but its address', () => {
    expect(chooseRoutes({ ...none, web: 'pending' })).toEqual({ primary: 'checking', others: [] })
    expect(chooseRoutes({ ...none, address: true, web: 'pending' })).toEqual({ primary: 'address', others: [] })
  })

  it('a connection through a public address started already still leads', () => {
    expect(chooseRoutes({ ...none, web: 'address', publicActive: true })).toEqual({
      primary: 'public',
      others: ['webAddress'],
    })
  })
})


it('proxy off excludes both web and public addresses without suppressing a direct route', () => {
  expect(chooseRoutes({ ...none, publicDisabled: true, publicActive: true, web: 'address', address: true, localPort: true }))
    .toEqual({ primary: 'address', others: ['localPort'] })
  expect(chooseRoutes({ ...none, publicDisabled: true, web: 'unchecked' })).toEqual({ primary: 'checking', others: [] })
})
