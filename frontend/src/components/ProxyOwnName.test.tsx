import React, { act, useState } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { setName, verify, remove, readAgain, busyCalls, inline, admin } = vi.hoisted(() => ({
  setName: vi.fn(async (_location: string, _name: string) => ({} as any)),
  verify: vi.fn(async (_location: string) => ({} as any)),
  remove: vi.fn(async (_location: string) => true as any),
  // The location as its page reads it again after a change.
  readAgain: vi.fn((): any => undefined),
  busyCalls: [] as boolean[],
  // Each inline field's props, by its label: its value, its checks and its save.
  inline: {} as Record<string, any>,
  // Whether you administer the account acting as, and the accounts it was asked of.
  admin: { value: true, asked: [] as any[] },
}))
vi.mock('../services/graphQLLocations', () => ({
  graphQLSetLocationOwnName: setName,
  graphQLVerifyLocationOwnName: verify,
  graphQLRemoveLocationOwnName: remove,
  isRefused: (value: any) => !!value && typeof value === 'object' && 'reason' in value,
}))
vi.mock('./InlineTextFieldSetting', () => ({
  InlineTextFieldSetting: (props: any) => {
    inline[props.label] = props
    return <div data-inline={props.label} data-value={props.value} data-disabled={props.disabled ? '' : undefined} />
  },
}))
// A line, by its icon: what it says, and its button.
vi.mock('./ListItemSetting', () => ({
  ListItemSetting: ({ icon, iconColor, label, subLabel, button, buttonDisabled, onButtonClick }: any) => (
    <div data-setting={icon} data-color={iconColor}>
      <span data-label>{label}</span>
      <span data-sublabel>{subLabel}</span>
      {button && (
        <button disabled={buttonDisabled} onClick={onButtonClick}>
          {button}
        </button>
      )}
    </div>
  ),
}))
vi.mock('./Confirm', () => ({
  Confirm: ({ open, title, action, disabled, children, onConfirm, onDeny }: any) =>
    open ? (
      <div data-confirm>
        <div data-confirm-title>{title}</div>
        {children}
        <button data-confirm-action disabled={disabled} onClick={onConfirm}>
          {action}
        </button>
        <button data-deny onClick={onDeny} />
      </div>
    ) : null,
}))
vi.mock('./Notice', () => ({
  Notice: ({ severity, children, onClose }: any) => (
    <div data-notice={severity ?? 'info'}>
      {children}
      {onClose && <button data-close onClick={onClose} />}
    </div>
  ),
}))
vi.mock('../buttons/CopyIconButton', () => ({
  CopyIconButton: ({ value, title }: any) => <span data-copy={value} title={title} />,
}))
vi.mock('./Timestamp', () => ({ Timestamp: ({ date }: any) => <>{date.toISOString()}</> }))
vi.mock('../hooks/useAccountAdmin', () => ({
  useAccountAdmin: (accountId?: string | null) => {
    admin.asked.push(accountId)
    return admin.value
  },
}))
vi.mock('./Link', () => ({
  Link: ({ to, children, ...props }: any) => (
    <a data-to={to} data-own-name-base-link={props['data-own-name-base-link'] ? '' : undefined}>
      {children}
    </a>
  ),
}))
vi.mock('./Icon', () => ({ Icon: ({ name, color }: any) => <i data-icon={name} data-color={color} /> }))
vi.mock('./LoadingMessage', () => ({ LoadingMessage: () => <div data-loading /> }))
vi.mock('react-i18next', () => {
  const fill = (text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? '')
  return { useTranslation: () => ({ t: (_key: string, text: string, values?: any) => fill(text, values) }) }
})

import { ProxyOwnName, ownCertificateLine, ownNameProblem, recordState } from './ProxyOwnName'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const t = ((_key: string, text: string, values?: any) => text.replace(/{{(\w+)}}/g, (_, k) => values?.[k] ?? '')) as any

const LABEL = 'Address'
const HINT =
  'Use a name under a domain you control. Add these records where your DNS is hosted. Remote.It checks them and renews the certificate.'
const TOKEN = '3f9a1c2b4d5e6f70.challenge.dev.r3proxy.com'

// Its three records, each found or not — and, not found, what DNS answered instead where it answered something.
const records = (...found: (true | null | string)[]) =>
  [
    ['office.example.com', 'gw-acme-corp.dev.r3proxy.com'],
    ['*.office.example.com', 'gw-acme-corp.dev.r3proxy.com'],
    ['_acme-challenge.office.example.com', TOKEN],
  ].map(([name, value], n) => ({
    name,
    type: 'CNAME',
    value,
    found: found[n] === true,
    seen: typeof found[n] === 'string' ? found[n] : null,
  }))
const own = (state: string, fields: any = {}) => ({
  name: 'office.example.com',
  state,
  via: 'name',
  records: records(true, true, true),
  certificate: null,
  checked: '2026-11-08T23:00:00.000Z',
  problem: null,
  ...fields,
})
// A location with its proxy server on, as its page reads it: its own name whole.
const GATEWAY = {
  id: 'L1',
  name: 'Gateway',
  owner: { id: 'ACCOUNT', email: 'pat@example.com' },
  proxy: { ownName: null },
} as any
const named = (state: string, fields: any = {}) => ({ ...GATEWAY, proxy: { ownName: own(state, fields) } })
const PENDING = named('pending', { records: records(true, null, 'other.example.net') })
const VERIFIED = named('verified', { certificate: 'pending' })
const ACTIVE = named('active', { certificate: 'ready' })

// The section as its page holds it: the page's busy, and the location read again after a change.
const Page: React.FC<{ location: any }> = ({ location: first }) => {
  const [location, setLocation] = useState(first)
  const [busy, setBusy] = useState(false)
  return (
    <ProxyOwnName
      location={location}
      busy={busy}
      onBusy={value => {
        busyCalls.push(value)
        setBusy(value)
      }}
      onChanged={async () => setLocation(readAgain() ?? location)}
    />
  )
}

let root: Root | undefined
async function render(location: any) {
  if (root) await act(async () => root!.unmount())
  document.body.innerHTML = ''
  const container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => root!.render(<Page location={location} />))
  return container
}
const $ = (selector: string) => document.body.querySelector(selector) as HTMLElement | null
const setting = (icon: string) => $(`[data-setting="${icon}"]`)
const label = (icon: string) => setting(icon)?.querySelector('[data-label]')?.textContent
const sublabel = (icon: string) => setting(icon)?.querySelector('[data-sublabel]')?.textContent
const settingButton = (icon: string) => setting(icon)?.querySelector('button') as HTMLButtonElement | null
const click = (element: Element | null) => act(async () => (element as HTMLElement).click())
const section = () => $('[data-own-name]')?.getAttribute('data-own-name')
// Where it stands: its line's icon, what it says, and what is under it.
const STATES = ['hourglass', 'badge-check', 'circle-check', 'triangle-exclamation']
const stateLine = () => STATES.map(setting).find(Boolean) ?? null
const checkNow = () => [...document.body.querySelectorAll('button')].find(b => b.textContent === 'Check now') ?? null
const rows = () =>
  [...document.body.querySelectorAll('[data-record]')].map(row => [
    row.getAttribute('data-record'),
    row.getAttribute('data-record-state'),
    row.querySelector('[data-record-found]')?.textContent,
  ])
// An answer held back until the test lets it go.
function held<T>() {
  let release!: (value: T) => void
  const promise = new Promise<T>(resolve => (release = resolve))
  return { promise, release }
}

beforeEach(() => {
  admin.value = true
  admin.asked.length = 0
  setName.mockReset().mockResolvedValue(PENDING.proxy.ownName)
  verify.mockReset().mockResolvedValue(ACTIVE.proxy.ownName)
  remove.mockReset().mockResolvedValue(true)
  readAgain.mockReset().mockReturnValue(undefined)
  busyCalls.length = 0
  for (const key of Object.keys(inline)) delete inline[key]
})

describe('an own name, as it can be told here', () => {
  it('DNS labels joined by dots, at least one under a domain: example.com itself is refused, the rest is graphql’s', () => {
    expect(ownNameProblem(t, 'office.example.com')).toBeUndefined()
    expect(ownNameProblem(t, 'pi-1.office.example.co.uk')).toBeUndefined()
    expect(ownNameProblem(t, 'example.com')).toBe(
      'A name under your domain, as office.example.com: not the domain itself'
    )
    for (const name of [
      '-office.example.com',
      'office-.example.com',
      'office..example.com',
      `${'x'.repeat(64)}.example.com`,
    ])
      expect(ownNameProblem(t, name)).toBe('Letters, digits and hyphens, in parts joined by dots')
  })

  it('each record found, missing, or wrong: what DNS answered instead', () => {
    expect(records(true, null, 'other.example.net').map(recordState)).toEqual(['found', 'missing', 'wrong'])
  })

  it('its certificate issued and renewed, not yet, or not issued', () => {
    expect(ownCertificateLine(t, 'ready')).toBe('Issued. Remote.It renews it.')
    expect(ownCertificateLine(t, 'pending')).toBe(
      'Not issued yet. Its HTTPS public addresses under it don’t work until it is.'
    )
    expect(ownCertificateLine(t, 'failed')).toBe(
      'Not issued. Its HTTPS public addresses under it don’t work until it is.'
    )
  })
})

describe('no own name yet', () => {
  it('a name to enter under a domain you control; nothing to check or remove', async () => {
    await render(GATEWAY)
    expect(section()).toBe('none')
    expect(inline[LABEL].value).toBe('')
    expect(inline[LABEL].placeholder).toBe('A name under your domain, like office.example.com')
    expect(inline[LABEL].maxLength).toBe(253)
    expect('Pi_1 .Example.com'.replace(inline[LABEL].filter, '')).toBe('Pi1.Example.com')
    expect($('[data-own-name]')?.textContent).toContain(HINT)
    expect(stateLine()).toBeNull()
    expect(checkNow()).toBeNull()
    expect($('[data-own-name-records]')).toBeNull()
    for (const icon of ['rotate-left', 'file-certificate']) expect(setting(icon)).toBeNull()
  })

  it('claimed — trimmed, lower case, its trailing dot dropped —, then read again to show its records', async () => {
    readAgain.mockReturnValue(PENDING)
    await render(GATEWAY)
    expect(inline[LABEL].validate('example.com')).toBe(
      'A name under your domain, as office.example.com: not the domain itself'
    )
    await act(async () => inline[LABEL].onSave(' Office.Example.com. '))
    expect(setName).toHaveBeenCalledWith('L1', 'office.example.com')
    expect(busyCalls).toEqual([true, false])
    expect(section()).toBe('pending')
    expect(rows()).toHaveLength(3)
    expect($('[data-notice]')).toBeNull()
  })

  it('nothing typed is nothing asked', async () => {
    await render(GATEWAY)
    await act(async () => inline[LABEL].onSave('  '))
    expect(setName).not.toHaveBeenCalled()
    expect($('[data-confirm]')).toBeNull()
  })

  it('a claim refused is said in graphql’s words, or that it was not set; its notice closes', async () => {
    setName.mockResolvedValue({ reason: 'R3proxy.com is Remote.It’s: use a name under a domain you control' })
    await render(GATEWAY)
    await act(async () => inline[LABEL].onSave('gw.r3proxy.com'))
    expect($('[data-notice="error"]')?.textContent).toBe(
      'R3proxy.com is Remote.It’s: use a name under a domain you control'
    )
    setName.mockResolvedValue({ reason: '' })
    await act(async () => inline[LABEL].onSave('office.example.com'))
    expect($('[data-notice="error"]')?.textContent).toBe('Couldn’t set it. Try again.')
    await click($('[data-notice] [data-close]'))
    expect($('[data-notice]')).toBeNull()
  })
})

describe('pending', () => {
  it('how many of its records are found; each with what was found — found, missing, or wrong', async () => {
    await render(PENDING)
    expect(label('hourglass')).toBe('Pending: 1 of 3 records found')
    expect(setting('hourglass')?.getAttribute('data-color')).toBe('warning')
    expect(sublabel('hourglass')).toBe(
      'Add them, then check them. Once they’re right, its public addresses move under it · Checked 2026-11-08T23:00:00.000Z'
    )
    expect(rows()).toEqual([
      ['office.example.com', 'found', 'Found'],
      ['*.office.example.com', 'missing', 'Missing'],
      ['_acme-challenge.office.example.com', 'wrong', 'Wrong: answers other.example.net'],
    ])
    expect(checkNow()).not.toBeNull()
    expect(label('rotate-left')).toBe('Remove its own name')
    // Not served under it: its name may still be changed.
    expect(inline[LABEL].value).toBe('office.example.com')
  })

  it('another name in its place is claimed anew; the same one is no change', async () => {
    await render(PENDING)
    await act(async () => inline[LABEL].onSave('office.example.com'))
    expect(setName).not.toHaveBeenCalled()
    await act(async () => inline[LABEL].onSave('gw.example.com'))
    expect(setName).toHaveBeenCalledWith('L1', 'gw.example.com')
  })

  it('Check now verifies at once — its addresses moving once its records are right — and reads it again', async () => {
    readAgain.mockReturnValue(ACTIVE)
    await render(PENDING)
    await click(checkNow())
    expect(verify).toHaveBeenCalledWith('L1')
    expect(busyCalls).toEqual([true, false])
    expect(section()).toBe('active')
    expect($('[data-confirm]')).toBeNull()
  })

  it('a check refused is said in graphql’s words, read again all the same; with none, that it couldn’t be checked', async () => {
    verify.mockResolvedValue({ reason: 'office.example.com’s records could not be looked up: try again' })
    await render(PENDING)
    await click(checkNow())
    expect($('[data-notice="error"]')?.textContent).toBe(
      'office.example.com’s records could not be looked up: try again'
    )
    expect(readAgain).toHaveBeenCalledTimes(1)
    verify.mockResolvedValue({ reason: '' })
    await click(checkNow())
    expect($('[data-notice="error"]')?.textContent).toBe('Couldn’t check its records. Try again.')
  })
})

describe('verified', () => {
  it('its records right: checking again moves its addresses under it', async () => {
    await render(VERIFIED)
    expect(label('badge-check')).toBe('Verified: its records are right')
    expect(sublabel('badge-check')).toBe(
      'Check again to move its public addresses under it · Checked 2026-11-08T23:00:00.000Z'
    )
    readAgain.mockReturnValue(ACTIVE)
    await click(checkNow())
    expect(verify).toHaveBeenCalledWith('L1')
    expect(section()).toBe('active')
  })
})

describe('active', () => {
  it('its name — another only once it is removed —, its certificate, and its records kept where its DNS is hosted', async () => {
    await render(ACTIVE)
    expect(inline[LABEL]).toBeUndefined()
    expect(label('earth-americas')).toBe('office.example.com')
    expect(sublabel('earth-americas')).toBe('To use another name, remove this one first.')
    expect(label('circle-check')).toBe('Active. Its public addresses are reached under it.')
    expect(label('file-certificate')).toBe('Issued. Remote.It renews it.')
    expect(sublabel('file-certificate')).toBe('Its certificate under office.example.com')
    expect($('[data-own-name]')?.textContent).toContain(
      'Keep these records where your DNS is hosted. Remote.It renews its certificate through them.'
    )
    expect(rows()).toHaveLength(3)
    expect(checkNow()).not.toBeNull()
  })
})

describe('broken', () => {
  it('each record gone or wrong named, and its certificate’s renewal failing until they are right', async () => {
    await render(named('broken', { certificate: 'ready', records: records(true, null, 'other.example.net') }))
    expect(label('triangle-exclamation')).toBe(
      'Broken: *.office.example.com is missing; _acme-challenge.office.example.com is wrong: it answers other.example.net'
    )
    expect(setting('triangle-exclamation')?.getAttribute('data-color')).toBe('danger')
    expect(label('file-certificate')).toBe('Issued. Remote.It renews it.')
    expect(inline[LABEL]).toBeUndefined()
  })
})

describe('removing it', () => {
  it('asked first — its addresses going back to Remote.It’s names —, then removed, and the location read again', async () => {
    readAgain.mockReturnValue(GATEWAY)
    await render(ACTIVE)
    expect(sublabel('rotate-left')).toBe('Its public addresses go back to Remote.It’s names.')
    await click(settingButton('rotate-left'))
    expect(remove).not.toHaveBeenCalled()
    expect($('[data-confirm-title]')?.textContent).toBe('Remove office.example.com from Gateway?')
    expect($('[data-confirm]')?.textContent).toContain('Links to the old names stop working.')
    await click($('[data-confirm-action]'))
    expect(remove).toHaveBeenCalledWith('L1')
    expect($('[data-confirm]')).toBeNull()
    expect(section()).toBe('none')
    expect(busyCalls).toEqual([true, false])
  })

  it('a name not served under yet is given up; emptied, it is asked the same way; Cancel removes nothing', async () => {
    await render(VERIFIED)
    await act(async () => inline[LABEL].onSave(''))
    expect(setName).not.toHaveBeenCalled()
    expect($('[data-confirm]')?.textContent).toContain('The name is given up.')
    await click($('[data-deny]'))
    expect($('[data-confirm]')).toBeNull()
    expect(remove).not.toHaveBeenCalled()
  })

  it('a removal refused is said in graphql’s words, and the dialog stays', async () => {
    remove.mockResolvedValue({ reason: 'Gw-acme-corp.dev.r3proxy.com is being renamed: try again' })
    await render(ACTIVE)
    await click(settingButton('rotate-left'))
    await click($('[data-confirm-action]'))
    expect($('[data-notice="error"]')?.textContent).toBe('Gw-acme-corp.dev.r3proxy.com is being renamed: try again')
    expect($('[data-confirm]')).not.toBeNull()
    expect(section()).toBe('active')
  })
})

describe('while one change is being made', () => {
  it('nothing else can be: its name, Check now and Remove wait', async () => {
    const answer = held<any>()
    verify.mockReturnValue(answer.promise)
    await render(PENDING)
    await act(async () => {
      void checkNow()!.click()
    })
    expect(inline[LABEL].disabled).toBe(true)
    expect(checkNow()!.disabled).toBe(true)
    expect(settingButton('rotate-left')!.disabled).toBe(true)
    await act(async () => answer.release({ reason: 'try again' }))
    expect(inline[LABEL].disabled).toBe(false)
    expect(checkNow()!.disabled).toBe(false)
  })
})

describe('a name given by the account’s base', () => {
  const BASE = 'proxies.example.com'
  const given = (state: string, fields: any = {}) => ({
    ...GATEWAY,
    proxy: {
      ownName: {
        name: `gw.${BASE}`,
        state,
        via: 'base',
        records: [],
        certificate: 'ready',
        checked: '2026-11-08T23:00:00.000Z',
        problem: null,
        ...fields,
      },
    },
  })
  const baseLine = () => $('[data-own-name-base]')

  it('read only: the name, under the account’s base — linked to it for its admin —, its certificate; nothing to add, set or remove', async () => {
    await render(given('active'))
    expect(section()).toBe('active')
    expect($('[data-own-name-via="base"]')).not.toBeNull()
    expect(label('sitemap')).toBe('gw.proxies.example.com')
    expect(baseLine()?.textContent).toBe('Named under your account’s base proxies.example.com')
    expect(baseLine()?.getAttribute('data-own-name-base')).toBe(BASE)
    expect($('[data-own-name-base-link]')?.getAttribute('data-to')).toBe('/locations/base')
    expect($('[data-own-name-base-link]')?.textContent).toBe(BASE)
    // Asked of the location's own account: the link is for an admin of that one.
    expect(admin.asked).toContain('ACCOUNT')
    expect(label('file-certificate')).toBe('Issued. Remote.It renews it.')
    expect(sublabel('file-certificate')).toBe('Its certificate under gw.proxies.example.com')
    expect($('[data-own-name]')?.textContent).toContain(
      'Remote.It keeps its records and certificate under your account’s domain. There is nothing to add where your DNS is hosted.'
    )
    expect(inline[LABEL]).toBeUndefined()
    expect($('[data-own-name-records]')).toBeNull()
    expect(checkNow()).toBeNull()
    expect(stateLine()).toBeNull()
    for (const icon of ['circle-arrow-right', 'rotate-left']) expect(setting(icon)).toBeNull()
    expect(document.body.querySelector('button')).toBeNull()
  })

  it('for someone who does not administer the account: the base said, not linked', async () => {
    admin.value = false
    await render(given('active'))
    expect(baseLine()?.textContent).toBe('Named under your account’s base proxies.example.com')
    expect($('[data-own-name-base-link]')).toBeNull()
    expect($('a')).toBeNull()
  })

  it('a location whose account is not known asks of none: not linked', async () => {
    admin.value = false
    await render({ ...given('active'), owner: null })
    expect(admin.asked).toEqual([null])
    expect($('[data-own-name-base-link]')).toBeNull()
  })

  it('broken: the base’s to put right, in graphql’s words too; still served, its certificate said', async () => {
    await render(given('broken', { problem: 'ns-2.awsdns-02.net is missing at proxies.example.com' }))
    expect(section()).toBe('broken')
    expect(label('triangle-exclamation')).toBe('Broken: the account’s base needs its records put right')
    expect(setting('triangle-exclamation')?.getAttribute('data-color')).toBe('danger')
    expect(sublabel('triangle-exclamation')).toBe('ns-2.awsdns-02.net is missing at proxies.example.com')
    expect(label('file-certificate')).toBe('Issued. Remote.It renews it.')
    expect(checkNow()).toBeNull()
  })

  it('not under it yet — the base not active —: said, with no certificate', async () => {
    await render(given('verified', { certificate: null }))
    expect(label('hourglass')).toBe('Not under it yet: the account’s base is not active')
    expect(setting('hourglass')?.getAttribute('data-color')).toBe('warning')
    expect(setting('file-certificate')).toBeNull()
    expect(checkNow()).toBeNull()
  })

  it('its certificate not issued yet, or not issued — why in graphql’s words', async () => {
    await render(given('active', { certificate: 'pending' }))
    expect(label('file-certificate')).toBe(
      'Not issued yet. Its HTTPS public addresses under it don’t work until it is.'
    )
    expect(setting('file-certificate')?.getAttribute('data-color')).toBe('warning')
    await render(given('active', { certificate: 'failed', problem: 'Let’s Encrypt refused the order: rate limited' }))
    expect(setting('file-certificate')?.getAttribute('data-color')).toBe('danger')
    expect(sublabel('file-certificate')).toBe(
      'Its certificate under gw.proxies.example.com · Let’s Encrypt refused the order: rate limited'
    )
  })

  it('a name of its own keeps its claim, its records and its actions', async () => {
    await render(named('active', { certificate: 'ready' }))
    expect($('[data-own-name-via]')).toBeNull()
    expect(label('earth-americas')).toBe('office.example.com')
    expect(rows()).toHaveLength(3)
    expect(checkNow()).not.toBeNull()
    expect(label('rotate-left')).toBe('Remove its own name')
  })
})
