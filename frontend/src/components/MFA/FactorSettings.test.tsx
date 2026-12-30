import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { MemoryRouter, Route } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const api = vi.hoisted(() => ({
  elevationStatus: vi.fn(),
  requestConfirmation: vi.fn(),
  verifyConfirmation: vi.fn(),
  elevateWithTotp: vi.fn(),
  sendElevationText: vi.fn(),
  elevateWithSms: vi.fn(),
  elevateWithStore: vi.fn(),
  answerElevationStore: vi.fn(),
  elevationReturnTicket: vi.fn(),
  totpOptions: vi.fn(),
  addTotp: vi.fn(),
  smsOptions: vi.fn(),
  addSms: vi.fn(),
  addStoreFactor: vi.fn(),
  answerStore: vi.fn(),
  confirmStore: vi.fn(),
  removeFactor: vi.fn(),
  preferFactor: vi.fn(),
  replaceRecoveryCodes: vi.fn(),
}))
vi.mock('../../services/accountSecurity', () => api)
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_: string, fallback: string, values?: Record<string, unknown>) =>
      fallback.replace(/{{(\w+)}}/g, (_m, name) => String(values?.[name] ?? '')),
  }),
}))
const shell = vi.hoisted(() => ({ browser: { isNative: false }, leaveTo: vi.fn(), uiSet: vi.fn() }))
vi.mock('../../services/browser', () => ({ default: shell.browser, leaveTo: shell.leaveTo }))
const auth = vi.hoisted(() => ({ user: { id: 'me' } }))
const claims = vi.hoisted(() => ({ sub: 'my-session' }))
vi.mock('../../services/oidc', () => ({ oidcClaims: () => claims }))
vi.mock('../../constants', () => ({ PROTOCOL: 'remoteit://' }))
vi.mock('react-redux', () => ({
  useDispatch: () => ({ ui: { set: shell.uiSet } }),
  useSelector: (select: (state: object) => unknown) => select({ auth }),
}))
vi.mock('../CopyCodeBlock', () => ({ CopyCodeBlock: ({ value }: { value: string }) => <pre>{value}</pre> }))

import { FactorSettings } from './FactorSettings'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const ok = <T,>(data: T) => ({ ok: true, data })
const refused = (error: string) => ({ ok: false, status: 403, error })
const totp = {
  id: 'f-totp',
  kind: 'totp',
  name: 'Phone app',
  createdAt: '2026-09-01',
  lastUsedAt: null,
  preferred: true,
  home: 'here',
}
const sms = {
  id: 'f-sms',
  kind: 'sms',
  name: 'Text',
  createdAt: '2026-09-02',
  lastUsedAt: null,
  preferred: false,
  home: 'here',
}
const passkey = {
  id: 'f-key',
  kind: 'passkey',
  name: 'Laptop',
  createdAt: '2026-09-03',
  lastUsedAt: null,
  preferred: false,
  home: 'here',
}
const status = (over: object = {}) =>
  ok({
    factors: [totp, sms],
    store: null,
    recoveryCodesRemaining: 10,
    elevated: null,
    lockedUntil: null,
    smsAvailable: true,
    smsPhone: null,
    ...over,
  })

let root: Root
let container: HTMLDivElement

const flush = () => act(async () => {})
/** At its route, as the app mounts it — `at` may carry the AS page's answer (?passkey=added). */
let routed = ''
const render = async (at = '/account/security') => {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[at]}>
        <FactorSettings />
        <Route render={({ location }) => ((routed = location.pathname + location.search), null)} />
      </MemoryRouter>
    )
  )
  await flush()
}
const button = (label: string) => {
  const found = [...container.querySelectorAll('button, a')].find(b => b.textContent === label) as HTMLElement
  if (!found) throw new Error(`no "${label}" in: ${container.textContent}`)
  return found
}
const click = async (label: string) => {
  await act(async () => button(label).click())
  await flush()
}
const type = async (labelText: string, value: string) => {
  const label = [...container.querySelectorAll('label')].find(l => l.textContent?.startsWith(labelText))
  if (!label) throw new Error(`no field "${labelText}" in: ${container.textContent}`)
  const input = document.getElementById(label.htmlFor) as HTMLInputElement
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

beforeEach(() => {
  Object.values(api).forEach(fn => fn.mockReset())
  shell.leaveTo.mockReset()
  shell.uiSet.mockReset()
  shell.browser.isNative = false
  auth.user.id = 'me'
  claims.sub = 'my-session'
  sessionStorage.clear()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('FactorSettings — every change is proven first', () => {
  it('an elevated session changes straight away', async () => {
    api.elevationStatus.mockResolvedValue(status({ elevated: { until: '2099-01-01', with: 'totp' } }))
    api.removeFactor.mockResolvedValue(ok({ removed: true }))
    await render()
    await act(async () => [...container.querySelectorAll('button')].filter(b => b.textContent === 'Remove')[1].click())
    await flush()
    expect(api.removeFactor).toHaveBeenCalledWith('f-sms', undefined)
    expect(container.textContent).not.toContain('Confirm it’s you')
  })

  it('otherwise asks for a code from a factor it holds, then makes the change', async () => {
    api.elevationStatus.mockResolvedValue(status())
    api.elevateWithTotp.mockResolvedValue(ok({ elevated: { until: '2099-01-01', with: 'totp' } }))
    api.preferFactor.mockResolvedValue(ok({ preferred: 'f-sms' }))
    await render()
    await click('Ask for this first')
    expect(container.textContent).toContain('Confirm it’s you to continue.')
    await type('Authenticator code', '123456')
    await click('Use authenticator code')
    expect(api.elevateWithTotp).toHaveBeenCalledWith('123456')
    expect(api.preferFactor).toHaveBeenCalledWith('f-sms', undefined)
  })

  it('a recovery code pays for exactly the change it was given for', async () => {
    api.elevationStatus.mockResolvedValue(status())
    api.replaceRecoveryCodes.mockResolvedValue(ok({ recoveryCodes: ['AAAA-1111', 'BBBB-2222'] }))
    await render()
    await click('New recovery codes')
    await type('Recovery code', 'ZZZZ-9999')
    await click('Use a recovery code')
    expect(api.replaceRecoveryCodes).toHaveBeenCalledWith('ZZZZ-9999')
    expect(container.textContent).toContain('AAAA-1111')
  })

  it('a stamp that lapsed mid-change asks again, saying why', async () => {
    api.elevationStatus.mockResolvedValue(status({ elevated: { until: '2099-01-01', with: 'totp' } }))
    api.removeFactor.mockResolvedValue(refused('elevation_required'))
    await render()
    await act(async () => [...container.querySelectorAll('button')].filter(b => b.textContent === 'Remove')[0].click())
    await flush()
    expect(container.textContent).toContain('Confirm it’s you again to continue.')
    expect(container.textContent).toContain('Use authenticator code')
  })
})

describe('FactorSettings — the first factor', () => {
  it('is confirmed by an emailed code, then set up and handed its recovery codes', async () => {
    api.elevationStatus.mockResolvedValue(status({ factors: [] }))
    api.requestConfirmation.mockResolvedValue(ok({ sent: true, expiresInSec: 600 }))
    api.verifyConfirmation.mockResolvedValue(ok({ confirmed: true }))
    api.totpOptions.mockResolvedValue(
      ok({ qr: 'data:image/png;base64,x', secret: 'SECRET', otpauth: 'otpauth://x', expiresInSec: 600 })
    )
    api.addTotp.mockResolvedValue(ok({ recoveryCodes: ['CODE-0001'] }))
    await render()
    await click('Add an authenticator app')
    expect(api.requestConfirmation).toHaveBeenCalled()
    await type('Code', '654321')
    await click('Verify')
    expect(api.verifyConfirmation).toHaveBeenCalledWith('654321')
    expect(container.textContent).toContain('SECRET')
    await type('Code', '111222')
    await click('Verify')
    expect(api.addTotp).toHaveBeenCalledWith('111222', undefined)
    expect(container.textContent).toContain('CODE-0001')
  })

  it('held by the credential store asks for the password instead — the store checks it', async () => {
    api.elevationStatus.mockResolvedValue(status({ factors: [], store: { offers: ['totp', 'sms'], reachable: true } }))
    api.addStoreFactor.mockResolvedValue(
      ok({ step: 'qr', handle: 'h1', secret: 'STORESECRET', otpauth: 'x', qr: 'data:x' })
    )
    api.confirmStore.mockResolvedValue(ok({ step: 'done', recoveryCodes: ['CODE-0002'] }))
    await render()
    await click('Add an authenticator app')
    expect(api.requestConfirmation).not.toHaveBeenCalled()
    await type('Current Password', 'hunter22')
    await click('Continue')
    expect(api.addStoreFactor).toHaveBeenCalledWith('totp', 'hunter22', undefined, undefined)
    await type('Code', '333444')
    await click('Verify')
    expect(api.confirmStore).toHaveBeenCalledWith('h1', '333444')
    expect(container.textContent).toContain('CODE-0002')
  })
})

describe('FactorSettings — passkeys', () => {
  it('are listed and removable here, and added on the AS’s own page', async () => {
    api.elevationStatus.mockResolvedValue(status({ factors: [passkey] }))
    api.elevationReturnTicket.mockResolvedValue(ok({ url: 'https://login.test/elevate?r=t1', expiresInSec: 900 }))
    await render()
    expect(container.textContent).toContain('Laptop')
    await click('Add a Passkey')
    // The web app comes back to this screen on its own origin: the route is the hash.
    expect(api.elevationReturnTicket).toHaveBeenCalledWith(
      `${window.location.origin}${window.location.pathname}#/account/security`,
      'add-passkey'
    )
    expect(shell.leaveTo).toHaveBeenCalledWith('https://login.test/elevate?r=t1')
  })

  it('in the desktop and mobile apps, comes back on the app’s own scheme — and confirms with a passkey there too', async () => {
    shell.browser.isNative = true
    api.elevationStatus.mockResolvedValue(status({ factors: [passkey, totp] }))
    api.elevationReturnTicket.mockResolvedValue(ok({ url: 'https://login.test/elevate?r=t2', expiresInSec: 900 }))
    await render()
    await click('Add a Passkey')
    expect(api.elevationReturnTicket).toHaveBeenLastCalledWith('remoteit://account/security', 'add-passkey')
    await click('Ask for this first')
    await click('Use a passkey')
    expect(api.elevationReturnTicket).toHaveBeenLastCalledWith('remoteit://account/security')
    expect(shell.leaveTo).toHaveBeenLastCalledWith('https://login.test/elevate?r=t2')
  })

  it('back with passkey=added: reads the factors again, says so once, and drops the answer from the route', async () => {
    api.elevationStatus.mockResolvedValue(status())
    await render('/account/security?passkey=added')
    expect(api.elevationStatus).toHaveBeenCalledTimes(2)
    expect(shell.uiSet).toHaveBeenCalledWith({ successMessage: 'Passkey added' })
    expect(routed).toBe('/account/security')
  })

  it('back with passkey=cancelled: reads the factors again and says nothing', async () => {
    api.elevationStatus.mockResolvedValue(status())
    await render('/account/security?passkey=cancelled')
    expect(api.elevationStatus).toHaveBeenCalledTimes(2)
    expect(shell.uiSet).not.toHaveBeenCalled()
    expect(routed).toBe('/account/security')
  })

  it('reads the factors again whenever the window comes back to the front', async () => {
    api.elevationStatus.mockResolvedValue(status())
    await render()
    await act(async () => window.dispatchEvent(new Event('focus')))
    await flush()
    expect(api.elevationStatus).toHaveBeenCalledTimes(2)
  })
})

describe('FactorSettings — a change confirmed with a passkey', () => {
  const elevated = { until: '2099-01-01', with: 'passkey' }
  const held = (over: object = {}) => status({ factors: [passkey], ...over })

  /** Remove the passkey, and leave for the AS's page to confirm it. */
  const leave = async () => {
    api.elevationStatus.mockResolvedValue(held())
    api.elevationReturnTicket.mockResolvedValue(ok({ url: 'https://login.test/elevate?r=t3', expiresInSec: 900 }))
    api.removeFactor.mockResolvedValue(ok({ removed: true }))
    await render()
    await click('Remove')
    await click('Use a passkey')
    expect(shell.leaveTo).toHaveBeenCalledWith('https://login.test/elevate?r=t3')
    expect(api.removeFactor).not.toHaveBeenCalled()
  }
  /** The web app comes back by loading the page again. */
  const reload = async () => {
    act(() => root.unmount())
    root = createRoot(container)
    await render()
  }
  const focus = async () => {
    await act(async () => window.dispatchEvent(new Event('focus')))
    await flush()
  }

  it('is finished on the way back, once', async () => {
    await leave()
    api.elevationStatus.mockResolvedValue(held({ elevated }))
    await reload()
    expect(api.removeFactor).toHaveBeenCalledTimes(1)
    expect(api.removeFactor).toHaveBeenCalledWith('f-key', undefined)
    expect(shell.uiSet).toHaveBeenCalledWith({ successMessage: 'Passkey removed' })
    await reload()
    await focus()
    expect(api.removeFactor).toHaveBeenCalledTimes(1)
  })

  it('never rides the return URL', async () => {
    await leave()
    expect(api.elevationReturnTicket.mock.calls[0][0]).not.toContain('f-key')
  })

  it('cancelled there, is dropped — a later confirmation for something else does not run it', async () => {
    await leave()
    await reload()
    api.elevationStatus.mockResolvedValue(held({ elevated }))
    await focus()
    await reload()
    expect(api.removeFactor).not.toHaveBeenCalled()
  })

  it('in the apps, waits under the open prompt until the person has confirmed', async () => {
    shell.browser.isNative = true
    await leave()
    await focus()
    expect(api.removeFactor).not.toHaveBeenCalled()
    expect(container.textContent).toContain('Confirm it’s you to remove Laptop.')
    api.elevationStatus.mockResolvedValue(held({ elevated }))
    await focus()
    expect(api.removeFactor).toHaveBeenCalledTimes(1)
    expect(container.textContent).not.toContain('Confirm it’s you')
  })

  it('in the apps, a screen rebuilt meanwhile (the window resized) asks again and still finishes it', async () => {
    shell.browser.isNative = true
    await leave()
    await reload()
    expect(api.removeFactor).not.toHaveBeenCalled()
    expect(container.textContent).toContain('Confirm it’s you to remove Laptop.')
    api.elevationStatus.mockResolvedValue(held({ elevated }))
    await focus()
    expect(api.removeFactor).toHaveBeenCalledTimes(1)
    expect(container.textContent).not.toContain('Confirm it’s you')
  })

  it('in the apps, is dropped when the prompt is cancelled', async () => {
    shell.browser.isNative = true
    await leave()
    await click('Cancel')
    api.elevationStatus.mockResolvedValue(held({ elevated }))
    await focus()
    expect(api.removeFactor).not.toHaveBeenCalled()
  })

  it('is not held, and nobody is sent away, when the prompt is cancelled before the link arrives', async () => {
    let answerTicket = (_: unknown) => {}
    api.elevationStatus.mockResolvedValue(held())
    api.elevationReturnTicket.mockReturnValue(new Promise(resolve => (answerTicket = resolve)))
    await render()
    await click('Remove')
    await click('Use a passkey')
    await click('Cancel')
    await act(async () => answerTicket(ok({ url: 'https://login.test/elevate?r=t4', expiresInSec: 900 })))
    expect(shell.leaveTo).not.toHaveBeenCalled()
    api.elevationStatus.mockResolvedValue(held({ elevated }))
    await focus()
    expect(api.removeFactor).not.toHaveBeenCalled()
  })

  it('cancelled there, is dropped even when the first read on the way back fails', async () => {
    await leave()
    api.elevationStatus.mockResolvedValue(refused('failed'))
    await reload()
    api.elevationStatus.mockResolvedValue(held())
    await focus()
    api.elevationStatus.mockResolvedValue(held({ elevated }))
    await focus()
    expect(api.removeFactor).not.toHaveBeenCalled()
  })

  it('waits for the screen: new recovery codes are not made for a page already left', async () => {
    api.elevationStatus.mockResolvedValue(held())
    api.elevationReturnTicket.mockResolvedValue(ok({ url: 'https://login.test/elevate?r=t5', expiresInSec: 900 }))
    api.replaceRecoveryCodes.mockResolvedValue(ok({ recoveryCodes: ['aaaa-1111'] }))
    await render()
    await click('New recovery codes')
    await click('Use a passkey')
    let answerStatus = (_: unknown) => {}
    api.elevationStatus.mockReturnValueOnce(new Promise(resolve => (answerStatus = resolve)))
    await reload()
    act(() => root.unmount())
    await act(async () => answerStatus(held({ elevated })))
    expect(api.replaceRecoveryCodes).not.toHaveBeenCalled()
    api.elevationStatus.mockResolvedValue(held({ elevated }))
    root = createRoot(container)
    await render()
    expect(api.replaceRecoveryCodes).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain('aaaa-1111')
  })

  it('stays gone when an older read of the factors answers last', async () => {
    shell.browser.isNative = true
    await leave()
    let answerLate = (_: unknown) => {}
    api.elevationStatus
      .mockResolvedValueOnce(held({ elevated }))
      .mockReturnValueOnce(new Promise(resolve => (answerLate = resolve)))
      .mockResolvedValue(status({ factors: [], elevated }))
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await flush()
    await act(async () => answerLate(held({ elevated })))
    expect(api.removeFactor).toHaveBeenCalledTimes(1)
    expect(container.textContent).not.toContain('Laptop')
  })

  it('a newer read that never gets an answer does not blank what an earlier one found', async () => {
    let answerFirst = (_: unknown) => {}
    let dropSecond = (_: unknown) => {}
    api.elevationStatus
      .mockReturnValueOnce(new Promise(resolve => (answerFirst = resolve)))
      .mockReturnValueOnce(new Promise((_, reject) => (dropSecond = reject)))
    await render()
    const lost = new Promise(resolve => process.once('unhandledRejection', resolve))
    window.dispatchEvent(new Event('focus'))
    dropSecond(new TypeError('Failed to fetch'))
    await lost
    await act(async () => answerFirst(held()))
    expect(container.textContent).toContain('Laptop')
  })

  it('is not run for another account', async () => {
    await leave()
    auth.user.id = 'someone-else'
    api.elevationStatus.mockResolvedValue(held({ elevated }))
    await reload()
    expect(api.removeFactor).not.toHaveBeenCalled()
  })

  it('is not run as another account another tab has switched to while this page stayed open', async () => {
    await leave()
    claims.sub = 'someone-else'
    api.elevationStatus.mockResolvedValue(held({ elevated }))
    await focus()
    expect(api.removeFactor).not.toHaveBeenCalled()
  })

  it('is not run once the confirmation link would have expired', async () => {
    await leave()
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 901_000)
    api.elevationStatus.mockResolvedValue(held({ elevated }))
    await reload()
    clock.mockRestore()
    expect(api.removeFactor).not.toHaveBeenCalled()
  })

  it('for a factor the store holds, says the store is down rather than taking the factor for gone', async () => {
    const stored = { ...totp, home: 'store' }
    const store = { offers: ['totp'], reachable: true }
    api.elevationStatus.mockResolvedValue(status({ factors: [stored, passkey], store }))
    api.elevationReturnTicket.mockResolvedValue(ok({ url: 'https://login.test/elevate?r=t4', expiresInSec: 900 }))
    api.removeFactor.mockResolvedValue(refused('store_unavailable'))
    await render()
    await click('Remove')
    await click('Use a passkey')
    api.elevationStatus.mockResolvedValue(
      status({ factors: [passkey], store: { ...store, reachable: false }, elevated })
    )
    await reload()
    expect(api.removeFactor).toHaveBeenCalledWith('f-totp', undefined)
    expect(container.textContent).toContain(
      'The service that holds your password could not be reached. Try again soon.'
    )
  })

  it('is not run for a factor that is already gone', async () => {
    await leave()
    api.elevationStatus.mockResolvedValue(status({ elevated }))
    await reload()
    expect(api.removeFactor).not.toHaveBeenCalled()
  })

  it('says so when the request never reaches the server', async () => {
    await leave()
    api.elevationStatus.mockResolvedValue(held({ elevated }))
    api.removeFactor.mockRejectedValue(new TypeError('Failed to fetch'))
    await reload()
    expect(container.textContent).toContain('Something went wrong')
    expect(shell.uiSet).not.toHaveBeenCalled()
  })

  it('asks, and says a refusal, under the passkey rather than in the two-factor section', async () => {
    const underPasskeys = () => container.textContent!.split('Passkeys')[1]
    await leave()
    expect(underPasskeys()).toContain('Confirm it’s you to remove Laptop.')
    api.elevationStatus.mockResolvedValue(held({ elevated }))
    api.removeFactor.mockResolvedValue(refused('failed'))
    await reload()
    expect(underPasskeys()).toContain('Something went wrong')
  })
})
