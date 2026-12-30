import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { MemoryRouter, Route } from 'react-router-dom'
import { ThemeProvider, createTheme } from '@mui/material/styles'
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
vi.mock('../Icon', () => ({ Icon: () => null }))
vi.mock('../CopyCodeBlock', () => ({ CopyCodeBlock: ({ value }: { value: string }) => <pre>{value}</pre> }))

import { jssTheme } from '../../styling/theme'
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

const theme = createTheme(jssTheme(false))
let root: Root
let container: HTMLDivElement

const flush = () => act(async () => {})
/** At its route, as the app mounts it — `at` may carry the AS page's answer (?passkey=added). */
let routed = ''
const render = async (at = '/account/security', readOnly = false) => {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[at]}>
        <ThemeProvider theme={theme}>
          <FactorSettings readOnly={readOnly} />
        </ThemeProvider>
        <Route render={({ location }) => ((routed = location.pathname + location.search), null)} />
      </MemoryRouter>
    )
  )
  await flush()
}
/** Everything on screen: the steps are dialogs, which render outside the container. */
const shown = () => document.body.textContent
const dialog = () => document.querySelector('[role="dialog"]')
/** By name, in the open dialog when there is one. */
const button = (label: string) => {
  const found = [...(dialog() ?? container).querySelectorAll<HTMLElement>('button, [role="button"]')].find(
    b => (b.getAttribute('aria-label') ?? b.textContent) === label
  )
  if (!found) throw new Error(`no "${label}" in: ${shown()}`)
  return found
}
const click = async (label: string) => {
  await act(async () => button(label).click())
  await flush()
}
const press = (key: string) =>
  act(async () => {
    dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  })
const type = async (labelText: string, value: string) => {
  const label = [...document.querySelectorAll('label')].find(l => l.textContent?.startsWith(labelText))
  if (!label) throw new Error(`no field "${labelText}" in: ${shown()}`)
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
  it('an elevated session removes after one confirmation, and asks for no proof', async () => {
    api.elevationStatus.mockResolvedValue(status({ elevated: { until: '2099-01-01', with: 'totp' } }))
    api.removeFactor.mockResolvedValue(ok({ removed: true }))
    await render()
    await click('Remove Text')
    expect(shown()).toContain('Remove Text?')
    expect(shown()).not.toContain('Confirm it’s you')
    expect(api.removeFactor).not.toHaveBeenCalled()
    await click('Remove')
    expect(api.removeFactor).toHaveBeenCalledWith('f-sms', undefined)
    expect(dialog()).toBeNull()
  })

  it('an elevated session is asked before its recovery codes are replaced', async () => {
    api.elevationStatus.mockResolvedValue(status({ elevated: { until: '2099-01-01', with: 'totp' } }))
    api.replaceRecoveryCodes.mockResolvedValue(ok({ recoveryCodes: ['AAAA-1111'] }))
    await render()
    await click('Replace')
    await click('Cancel')
    expect(api.replaceRecoveryCodes).not.toHaveBeenCalled()
    await click('Replace')
    await click('Replace')
    expect(shown()).toContain('AAAA-1111')
  })

  it('a change that can be undone runs straight away in an elevated session', async () => {
    api.elevationStatus.mockResolvedValue(status({ elevated: { until: '2099-01-01', with: 'totp' } }))
    api.preferFactor.mockResolvedValue(ok({ preferred: 'f-sms' }))
    await render()
    await click('Make default')
    expect(api.preferFactor).toHaveBeenCalledWith('f-sms', undefined)
    expect(dialog()).toBeNull()
  })

  it('otherwise asks for a code from a factor it holds, then makes the change', async () => {
    api.elevationStatus.mockResolvedValue(status())
    api.elevateWithTotp.mockResolvedValue(ok({ elevated: { until: '2099-01-01', with: 'totp' } }))
    api.preferFactor.mockResolvedValue(ok({ preferred: 'f-sms' }))
    await render()
    await click('Make default')
    expect(shown()).toContain('Use one of your sign-in methods to continue.')
    await type('Authenticator code', '123456')
    await click('Verify')
    expect(api.elevateWithTotp).toHaveBeenCalledWith('123456')
    expect(api.preferFactor).toHaveBeenCalledWith('f-sms', undefined)
  })

  it('a recovery code pays for exactly the change it was given for', async () => {
    api.elevationStatus.mockResolvedValue(status())
    api.replaceRecoveryCodes.mockResolvedValue(ok({ recoveryCodes: ['AAAA-1111', 'BBBB-2222'] }))
    await render()
    await click('Replace')
    await click('Use a recovery code')
    await type('Recovery code', 'ZZZZ-9999')
    await click('Verify')
    expect(api.replaceRecoveryCodes).toHaveBeenCalledWith('ZZZZ-9999')
    expect(shown()).toContain('AAAA-1111')
  })

  it('cancelled while its code is being checked, is not made', async () => {
    let answerCode = (_: unknown) => {}
    api.elevationStatus.mockResolvedValue(status())
    api.elevateWithTotp.mockReturnValue(new Promise(resolve => (answerCode = resolve)))
    await render()
    await click('Remove Text')
    await type('Authenticator code', '123456')
    await click('Verify')
    await press('Escape')
    expect(dialog()).toBeNull()
    await act(async () => answerCode(ok({ elevated: { until: '2099-01-01', with: 'totp' } })))
    await flush()
    expect(api.removeFactor).not.toHaveBeenCalled()
    expect(dialog()).toBeNull()
  })

  it('a click outside does not cancel: the code is fetched in another window', async () => {
    api.elevationStatus.mockResolvedValue(status({ factors: [] }))
    api.requestConfirmation.mockResolvedValue(ok({ sent: true, expiresInSec: 600 }))
    await render()
    await click('Add an authenticator app')
    await act(async () => {
      const outside = document.querySelector<HTMLElement>('.MuiDialog-container')!
      outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      outside.click()
    })
    expect(dialog()).not.toBeNull()
    await press('Escape')
    expect(dialog()).toBeNull()
  })

  it('a recovery code that is wrong is asked for again; one that proves nothing brings back the other ways', async () => {
    api.elevationStatus.mockResolvedValue(status())
    api.replaceRecoveryCodes.mockResolvedValueOnce(refused('invalid_recovery_code'))
    api.replaceRecoveryCodes.mockResolvedValueOnce(refused('elevation_required'))
    await render()
    await click('Replace')
    await click('Use a recovery code')
    await type('Recovery code', 'ZZZZ-9999')
    await click('Verify')
    expect(dialog()!.textContent).not.toContain('Text me a code')
    await type('Recovery code', 'ZZZZ-8888')
    await click('Verify')
    expect(dialog()!.textContent).toContain('Confirm it’s you again to continue.')
    expect(dialog()!.textContent).toContain('Text me a code')
  })

  it('a stamp that lapsed mid-change asks again, saying why', async () => {
    api.elevationStatus.mockResolvedValue(status({ elevated: { until: '2099-01-01', with: 'totp' } }))
    api.removeFactor.mockResolvedValue(refused('elevation_required'))
    await render()
    await click('Remove Phone app')
    await click('Remove')
    expect(shown()).toContain('Confirm it’s you again to continue.')
    expect(shown()).toContain('Authenticator code')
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
    expect(shown()).toContain('SECRET')
    await type('Code', '111222')
    await click('Verify')
    expect(api.addTotp).toHaveBeenCalledWith('111222', undefined)
    expect(shown()).toContain('CODE-0001')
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
    expect(shown()).toContain('CODE-0002')
  })
})

describe('FactorSettings — passkeys', () => {
  it('are listed and removable here, and added on the AS’s own page', async () => {
    api.elevationStatus.mockResolvedValue(status({ factors: [passkey] }))
    api.elevationReturnTicket.mockResolvedValue(ok({ url: 'https://login.test/elevate?r=t1', expiresInSec: 900 }))
    await render()
    expect(shown()).toContain('Laptop')
    await click('Add a passkey')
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
    await click('Add a passkey')
    expect(api.elevationReturnTicket).toHaveBeenLastCalledWith('remoteit://account/security', 'add-passkey')
    await click('Make default')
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
    await click('Remove Laptop')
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
    expect(shown()).toContain('Use one of your sign-in methods to remove Laptop.')
    api.elevationStatus.mockResolvedValue(held({ elevated }))
    await focus()
    expect(api.removeFactor).toHaveBeenCalledTimes(1)
    expect(shown()).not.toContain('Confirm it’s you')
  })

  it('in the apps, a screen rebuilt meanwhile (the window resized) asks again and still finishes it', async () => {
    shell.browser.isNative = true
    await leave()
    await reload()
    expect(api.removeFactor).not.toHaveBeenCalled()
    expect(shown()).toContain('Use one of your sign-in methods to remove Laptop.')
    api.elevationStatus.mockResolvedValue(held({ elevated }))
    await focus()
    expect(api.removeFactor).toHaveBeenCalledTimes(1)
    expect(shown()).not.toContain('Confirm it’s you')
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
    await click('Remove Laptop')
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
    await click('Replace')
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
    expect(shown()).toContain('aaaa-1111')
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
    expect(shown()).not.toContain('Laptop')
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
    expect(shown()).toContain('Laptop')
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
    await click('Remove Phone app')
    await click('Use a passkey')
    api.elevationStatus.mockResolvedValue(
      status({ factors: [passkey], store: { ...store, reachable: false }, elevated })
    )
    await reload()
    expect(api.removeFactor).toHaveBeenCalledWith('f-totp', undefined)
    expect(shown()).toContain('The service that holds your password could not be reached. Try again soon.')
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
    expect(shown()).toContain('Something went wrong')
    expect(shell.uiSet).not.toHaveBeenCalled()
  })

  it('says a refusal on the way back, where it can be dismissed', async () => {
    await leave()
    api.elevationStatus.mockResolvedValue(held({ elevated }))
    api.removeFactor.mockResolvedValue(refused('failed'))
    await reload()
    expect(shown()).toContain('Something went wrong')
    await click('Close')
    expect(shown()).not.toContain('Something went wrong')
  })
})

describe('FactorSettings — what is offered', () => {
  const chips = () => [...container.querySelectorAll('.MuiChip-root')].map(c => c.textContent)

  it('adds every kind from one place, passkeys included', async () => {
    api.elevationStatus.mockResolvedValue(status({ factors: [] }))
    await render()
    expect([...container.querySelectorAll('button')].map(b => b.textContent)).toEqual([
      'Add an authenticator app',
      'Add a text number',
      'Add a passkey',
    ])
  })

  it('marks a default only where there is a choice, and lets it move back from a passkey', async () => {
    api.elevationStatus.mockResolvedValue(status({ factors: [{ ...passkey, preferred: true }] }))
    await render()
    expect(chips()).toEqual([])
    api.elevationStatus.mockResolvedValue(
      status({
        factors: [
          { ...totp, preferred: false },
          { ...passkey, preferred: true },
        ],
      })
    )
    await act(async () => window.dispatchEvent(new Event('focus')))
    await flush()
    expect(chips()).toEqual(['Make default', 'Default'])
  })

  it('offers the default first when asking for proof', async () => {
    api.elevationStatus.mockResolvedValue(
      status({ factors: [{ ...totp, preferred: false }, sms, { ...passkey, preferred: true }] })
    )
    await render()
    await click('Remove Text')
    const ways = [...dialog()!.querySelectorAll('button')].map(b => b.textContent)
    expect(ways[0]).toBe('Use a passkey')
  })

  it('says which of two passkeys with the same name is being removed, however it is confirmed', async () => {
    const factors = [
      { ...passkey, id: 'k1', name: 'Passkey', createdAt: '2026-01-05T12:00:00Z' },
      { ...passkey, id: 'k2', name: 'Passkey', createdAt: '2026-11-20T12:00:00Z' },
    ]
    const removeSecond = async () => {
      await act(async () => container.querySelectorAll<HTMLElement>('[aria-label="Remove Passkey"]')[1].click())
      await flush()
    }
    api.elevationStatus.mockResolvedValue(status({ factors }))
    await render()
    await removeSecond()
    expect(dialog()!.textContent).toContain('Added Nov 20, 2026')
    await click('Cancel')
    api.elevationStatus.mockResolvedValue(status({ factors, elevated: { until: '2099-01-01', with: 'passkey' } }))
    await removeSecond()
    expect(dialog()!.textContent).toContain('Remove Passkey?')
    expect(dialog()!.textContent).toContain('Added Nov 20, 2026')
  })

  it('lists a kind this build does not know, and still asks with the ones it does', async () => {
    api.elevationStatus.mockResolvedValue(status({ factors: [{ ...totp, kind: 'hologram', name: 'New thing' }, sms] }))
    await render()
    expect(shown()).toContain('New thing')
    await click('Remove Text')
    expect([...dialog()!.querySelectorAll('button')].map(b => b.textContent)).toEqual([
      'Text me a code',
      'Use a recovery code',
      'Cancel',
    ])
  })

  it('recovery codes stay up until they are acknowledged', async () => {
    api.elevationStatus.mockResolvedValue(status({ elevated: { until: '2099-01-01', with: 'totp' } }))
    api.replaceRecoveryCodes.mockResolvedValue(ok({ recoveryCodes: ['AAAA-1111'] }))
    await render()
    await click('Replace')
    await click('Replace')
    await press('Escape')
    expect(shown()).toContain('AAAA-1111')
    await click('Done')
    expect(shown()).not.toContain('AAAA-1111')
  })

  it('a support session sees the list and can change nothing', async () => {
    api.elevationStatus.mockResolvedValue(status({ factors: [totp, sms, passkey] }))
    await render('/account/security', true)
    expect(shown()).toContain('Laptop')
    expect(container.querySelectorAll('button, [role="button"]')).toHaveLength(0)
  })
})
