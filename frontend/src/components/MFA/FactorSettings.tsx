import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch, useSelector } from 'react-redux'
import { useHistory, useLocation } from 'react-router-dom'
import { Dispatch, State } from '../../store'
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  Stack,
  TextField,
  TextFieldProps,
  Typography,
} from '@mui/material'
import { IconButton } from '../../buttons/IconButton'
import { ColorChip } from '../ColorChip'
import { Gutters } from '../Gutters'
import { Icon } from '../Icon'
import { Notice } from '../Notice'
import { Timestamp } from '../Timestamp'
import { ChoiceStep, CodeStep, PasswordStep, PhoneField, RecoveryCodes, ScanStep, StepForm, kindLabel } from './steps'
import { dropChange, heldChange, holdChange, takeChange } from './pendingChange'
import browser, { leaveTo } from '../../services/browser'
import { PROTOCOL } from '../../constants'
import {
  AccountResult,
  ElevationStatus,
  Factor,
  FactorKind,
  StoreStep,
  addSms,
  addStoreFactor,
  addTotp,
  answerElevationStore,
  answerStore,
  confirmStore,
  elevateWithSms,
  elevateWithStore,
  elevateWithTotp,
  elevationReturnTicket,
  elevationStatus,
  preferFactor,
  removeFactor,
  replaceRecoveryCodes,
  requestConfirmation,
  sendElevationText,
  smsOptions,
  totpOptions,
  verifyConfirmation,
} from '../../services/accountSecurity'

/**
 * The factors that prove it's you — two-factor codes and passkeys — held by the AS
 * (permitteer docs/as-elevation.md), or, on a bridged account, by the credential store.
 *
 * Every change is proven first: by the session's elevation stamp (a code from a factor the account
 * holds), by a recovery code for that one change, or — for the account's very first factor — by a
 * code the AS emails. Adding a factor the store will hold asks for the password as well, because
 * the store will not associate one without it; its first factor needs nothing more.
 *
 * A passkey's ceremony is bound to the AS's own origin, so a passkey is added — and confirms it's you —
 * on the AS's page, which comes back here: with `passkey=added` or `passkey=cancelled` for an add. A
 * confirmation comes back the same whether it was given or cancelled, so the change held for it
 * (pendingChange.ts) is finished only once the AS says the session is elevated.
 */

type Change =
  | { kind: 'add-totp' }
  | { kind: 'add-sms' }
  | { kind: 'add-store'; method: FactorKind }
  | { kind: 'remove'; factor: Factor }
  | { kind: 'prefer'; factor: Factor }
  | { kind: 'codes' }

type Step =
  | { at: 'view' }
  | { at: 'choose'; change?: Change; recovering?: boolean; error?: string }
  | { at: 'confirm'; change: Change; error?: string }
  | { at: 'email'; change: Change; error?: string }
  | { at: 'elevate-sms'; change?: Change; phone: string; error?: string }
  | { at: 'elevate-store'; change?: Change; store?: Extract<StoreStep, { step: 'relay' }>; error?: string }
  | { at: 'totp'; qr: string; secret: string; error?: string }
  | { at: 'sms-phone'; error?: string }
  | { at: 'sms-code'; phone: string; error?: string }
  | { at: 'store'; method: FactorKind; store?: StoreStep; error?: string }
  | { at: 'codes'; codes: string[] }

/** What a refusal means, in the person's words; the AS's own sentence otherwise. */
function refusal(
  t: (key: string, fallback: string) => string,
  r: Extract<AccountResult<unknown>, { ok: false }>
): string {
  switch (r.error) {
    case 'invalid_code':
      return t('mfa.wrongCode', "That code didn't match — try again.")
    case 'too_many_attempts':
      return t('mfa.locked', 'Too many wrong codes. Codes are locked for 15 minutes.')
    case 'bad_password':
      return t('mfa.wrongPassword', "That password didn't match.")
    case 'elevation_required':
    case 'confirmation_required':
      return t('mfa.proveAgain', 'Confirm it’s you again to continue.')
    case 'sms_unavailable':
      return t('mfa.smsUnavailable', 'Text-message codes are not available right now.')
    case 'store_unavailable':
      return t('mfa.storeUnavailable', 'The service that holds your password could not be reached. Try again soon.')
    default:
      return r.description || t('mfa.failed', 'Something went wrong — try again.')
  }
}

const KIND_ICONS: Record<string, string> = { totp: 'mobile', sms: 'message', passkey: 'fingerprint' }

/** What cannot be undone is asked about once: by the proof it needs, or else by a confirmation. */
const isDestructive = (change: Change) => change.kind === 'remove' || change.kind === 'codes'

const isElevated = (r: object): r is { elevated: { until: string } } => 'elevated' in r

export const FactorSettings: React.FC<{ readOnly?: boolean }> = ({ readOnly }) => {
  const { t } = useTranslation()
  const account = useSelector((state: State) => state.auth.user?.id)
  const [status, setStatus] = useState<ElevationStatus | 'loading' | 'unavailable'>('loading')
  const [step, setStep] = useState<Step>({ at: 'view' })
  // A refusal with no step open to show it in — a change that needed no proof, say.
  const [notice, setNotice] = useState<string>()
  const stepRef = useRef(step)
  stepRef.current = step
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [answer, setAnswer] = useState('')
  const [recovery, setRecovery] = useState('')
  // The proofs a change can spend: the mailed confirmation (first factor) and a recovery code
  // (one change). The elevation stamp lives on the session at the AS and is read from `status`.
  const confirmed = useRef(false)
  const recoveryCode = useRef<string>()

  const lastRead = useRef(0)
  const shownRead = useRef(0)
  const load = async () => {
    const read = ++lastRead.current
    const r = await elevationStatus()
    // Coming back to the window reads twice (focus, visibilitychange); a slow first answer would list a
    // factor removed since. Judged by what is shown, not asked: a newer read may throw and never answer.
    if (read > shownRead.current) {
      shownRead.current = read
      setStatus(r.ok ? r.data : 'unavailable')
    }
    return r.ok ? r.data : undefined
  }
  const mounted = useRef(true)
  const arriving = useRef(true)
  /** Finish the change the person left to confirm with a passkey, if they did confirm. */
  const resume = async () => {
    const current = await load()
    // Finished with the screen gone, new recovery codes would replace the old ones and never be shown.
    if (!current || !mounted.current) return
    if (arriving.current && !current.elevated) {
      // The web app came back from a cancelled confirmation: a change still held would run at the next
      // unrelated one. The apps never left; a resized window rebuilt this screen, so its prompt reopens.
      const change = browser.isNative ? heldChange<Change>(account) : undefined
      if (change) setStep({ at: 'choose', change })
      else dropChange()
    }
    arriving.current = false
    if (readOnly || !current.elevated) return
    const change = takeChange<Change>(account)
    if (!change) return
    // A factor the store holds is unknown, not gone, while the store is down: the AS answers for it.
    const gone =
      'factor' in change &&
      !current.factors.some(f => f.id === change.factor.id) &&
      !(change.factor.home === 'store' && current.store?.reachable === false)
    if (gone) await done()
    else await run(change)
  }
  useEffect(() => {
    mounted.current = true
    resume()
    return () => {
      mounted.current = false
    }
  }, [])

  // --- the AS's page and back ---------------------------------------------------------------
  const location = useLocation()
  const history = useHistory()
  const dispatch = useDispatch<Dispatch>()
  /** Where the AS's page sends the person back: this screen. The web app is on a registered origin;
   *  the desktop and mobile apps run that page in the system (or in-app) browser, so the way back is
   *  the app's own scheme, which their deep-link handling routes to the same screen. */
  const returnHere = () =>
    browser.isNative
      ? `${PROTOCOL}${location.pathname.replace(/^\//, '')}`
      : `${window.location.origin}${window.location.pathname}#${location.pathname}`
  // The add's outcome. On the web it arrives on the page's own query (the return URL's hash holds the
  // route); in the apps, on the route's. Read once, then removed, so a reload does not repeat it.
  useEffect(() => {
    const routed = new URLSearchParams(location.search).get('passkey')
    const paged = new URLSearchParams(window.location.search).get('passkey')
    const outcome = routed ?? paged
    if (!outcome) return
    if (routed) history.replace(location.pathname)
    else window.history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`)
    load()
    if (outcome === 'added') dispatch.ui.set({ successMessage: t('passkeys.added', 'Passkey added') })
  }, [location.search])
  // Whatever happened in the browser — a passkey added, a tab closed half-way — this screen shows
  // what the AS holds when the person comes back to it.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') resume()
    }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  })

  const clearInputs = () => {
    setCode('')
    setPassword('')
    setAnswer('')
    setRecovery('')
  }
  const done = async () => {
    dropChange()
    confirmed.current = false
    recoveryCode.current = undefined
    clearInputs()
    setStep({ at: 'view' })
    await load()
  }
  const spent = (codes?: string[]) => (codes?.length ? setStep({ at: 'codes', codes }) : done())

  /** Run a change the proof has already been given for. */
  const run = async (change: Change) => {
    dropChange()
    const rc = recoveryCode.current
    setBusy(true)
    try {
      switch (change.kind) {
        case 'add-totp': {
          const r = await totpOptions()
          return r.ok ? setStep({ at: 'totp', qr: r.data.qr, secret: r.data.secret }) : failed(r, change)
        }
        case 'add-sms':
          return setStep({ at: 'sms-phone' })
        case 'add-store':
          return setStep({ at: 'store', method: change.method })
        case 'remove': {
          const r = await removeFactor(change.factor.id, rc)
          if (!r.ok) return failed(r, change)
          const kind = kindLabel(t, change.factor.kind)
          dispatch.ui.set({ successMessage: t('mfa.removed', '{{kind}} removed', { kind }) })
          return done()
        }
        case 'prefer': {
          const r = await preferFactor(change.factor.id, rc)
          return r.ok ? done() : failed(r, change)
        }
        case 'codes': {
          const r = await replaceRecoveryCodes(rc)
          return r.ok ? setStep({ at: 'codes', codes: r.data.recoveryCodes }) : failed(r, change)
        }
      }
    } catch (error) {
      console.error('FACTOR CHANGE FAILED', error)
      failed({ ok: false, status: 0, error: 'failed' }, change)
    } finally {
      setBusy(false)
    }
  }

  /** A change asks for proof unless the session is elevated or a proof is already in hand. */
  const begin = async (change: Change) => {
    setNotice(undefined)
    dropChange()
    const current = (await load()) ?? (status as ElevationStatus)
    if (!current || typeof current === 'string') return
    const factorless = !current.factors.length
    // The store's first factor is proven by the password the store itself checks.
    if (change.kind === 'add-store' && factorless) return run(change)
    if (current.elevated || confirmed.current || recoveryCode.current)
      return isDestructive(change) ? setStep({ at: 'confirm', change }) : run(change)
    if (factorless) {
      const r = await requestConfirmation()
      return r.ok ? setStep({ at: 'email', change }) : failed(r)
    }
    setStep({ at: 'choose', change })
  }

  /** A refused change or step. A missing proof starts the proof again; anything else is said where it happened. */
  const failed = (r: Extract<AccountResult<unknown>, { ok: false }>, change?: Change) => {
    const error = refusal(t, r)
    if (r.error === 'elevation_required' || r.error === 'confirmation_required') {
      confirmed.current = false
      recoveryCode.current = undefined
      return setStep({ at: 'choose', change, error })
    }
    if (stepRef.current.at === 'view' || stepRef.current.at === 'codes') setNotice(error)
    else setStep({ ...stepRef.current, error } as Step)
  }

  const proven = async (change?: Change) => {
    clearInputs()
    if (change) return run(change)
    await done()
  }

  // --- proving it's you -------------------------------------------------------------------
  const withBusy = async (work: () => Promise<unknown>) => {
    dropChange()
    setBusy(true)
    try {
      await work()
    } finally {
      setBusy(false)
    }
  }
  /** Cancel works while a proof is on its way: going on then would make, or later run, a change given up. */
  const proving = <T,>(
    change: Change | undefined,
    ask: () => Promise<AccountResult<T>>,
    answered: (data: T) => unknown
  ) =>
    withBusy(async () => {
      const asked = stepRef.current
      const r = await ask()
      if (stepRef.current !== asked) return
      return r.ok ? answered(r.data) : failed(r, change)
    })
  const confirmEmail = (change: Change) =>
    proving(
      change,
      () => verifyConfirmation(code),
      () => {
        confirmed.current = true
        return proven(change)
      }
    )
  const elevateTotp = (change?: Change) =>
    proving(
      change,
      () => elevateWithTotp(code),
      () => proven(change)
    )
  const textMe = (change?: Change) =>
    proving(change, sendElevationText, ({ phone }) => setStep({ at: 'elevate-sms', change, phone }))
  const elevateSms = (change?: Change) =>
    proving(
      change,
      () => elevateWithSms(code),
      () => proven(change)
    )
  const elevateStore = (change: Change | undefined, handle?: string) =>
    proving(
      change,
      async () => {
        const r = handle ? await answerElevationStore(handle, answer) : await elevateWithStore(password)
        setAnswer('')
        setPassword('')
        return r
      },
      data => {
        if (isElevated(data)) return proven(change)
        const store = data as Extract<StoreStep, { step: 'relay' }>
        setStep({ at: 'elevate-store', change, store, error: store.error })
      }
    )
  const spendRecovery = (change: Change) => {
    recoveryCode.current = recovery.trim()
    setRecovery('')
    run(change)
  }
  const elevateWithPasskey = (change?: Change) =>
    proving(
      change,
      () => elevationReturnTicket(returnHere()),
      async ({ url, expiresInSec }) => {
        if (change && account) holdChange(account, change, expiresInSec)
        await leaveTo(url)
      }
    )
  const addPasskey = () =>
    withBusy(async () => {
      setNotice(undefined)
      const r = await elevationReturnTicket(returnHere(), 'add-passkey')
      if (r.ok) await leaveTo(r.data.url)
      else failed(r)
    })

  // --- adding a factor --------------------------------------------------------------------
  const confirmTotp = () =>
    withBusy(async () => {
      const r = await addTotp(code, recoveryCode.current)
      setCode('')
      return r.ok ? spent(r.data.recoveryCodes) : failed(r, { kind: 'add-totp' })
    })
  const sendSms = () =>
    withBusy(async () => {
      const r = await smsOptions(phone)
      return r.ok ? setStep({ at: 'sms-code', phone: r.data.phone }) : failed(r, { kind: 'add-sms' })
    })
  const confirmSms = () =>
    withBusy(async () => {
      const r = await addSms(code, recoveryCode.current)
      setCode('')
      return r.ok ? spent(r.data.recoveryCodes) : failed(r, { kind: 'add-sms' })
    })
  /** The store's conversation: the password, then whatever it asks, then the new factor's code. */
  const storeNext = (method: FactorKind, current?: StoreStep) =>
    withBusy(async () => {
      const r = !current
        ? await addStoreFactor(method, password, method === 'sms' ? phone : undefined, recoveryCode.current)
        : current.step === 'relay'
        ? await answerStore(current.handle, answer)
        : current.step === 'qr' || current.step === 'sms'
        ? await confirmStore(current.handle, code)
        : undefined
      clearInputs()
      if (!r) return
      if (!r.ok) return failed(r, { kind: 'add-store', method })
      if (r.data.step === 'done') return spent(r.data.recoveryCodes)
      setStep({ at: 'store', method, store: r.data, error: r.data.error })
    })

  // --- rendering --------------------------------------------------------------------------
  const cancel = () => done()

  if (status === 'loading') return null

  const heading = <Typography variant="subtitle1">{t('mfa.title', 'Two-Factor and Passkeys')}</Typography>
  if (status === 'unavailable')
    return (
      <>
        {heading}
        <Gutters bottom="xl">
          <Notice severity="error" fullWidth>
            {t('mfa.unavailable', 'Your sign-in methods could not be loaded. Reload the page to try again.')}
          </Notice>
        </Gutters>
      </>
    )

  const has = (kind: FactorKind) => status.factors.some(f => f.kind === kind)
  const addsAtStore = (kind: FactorKind) => !!status.store && status.store.offers.includes(kind)
  const storeDown = !!status.store && !status.store.reachable
  const addKind = (kind: 'totp' | 'sms'): Change =>
    addsAtStore(kind) ? { kind: 'add-store', method: kind } : { kind: kind === 'totp' ? 'add-totp' : 'add-sms' }
  const canAddTotp = !has('totp') && !storeDown
  const canAddSms = !has('sms') && (addsAtStore('sms') ? !storeDown : status.smsAvailable)
  const locked = status.lockedUntil && new Date(status.lockedUntil) > new Date()
  // Each home asks for its own default first.
  const hasDefault = (factor: Factor) =>
    status.factors.filter(f => (f.home === 'store') === (factor.home === 'store')).length > 1

  /** What tells a factor from another of the same name: a passkey added without one is just "Passkey". */
  const details = (factor: Factor) => {
    const kind = kindLabel(t, factor.kind)
    return (
      <>
        {factor.name !== kind && `${kind} · `}
        {t('mfa.added', 'Added')} <Timestamp date={new Date(factor.createdAt)} variant="short" />
        {factor.lastUsedAt && (
          <>
            {' · '}
            {t('mfa.lastUsed', 'Last used')} <Timestamp date={new Date(factor.lastUsedAt)} variant="short" />
          </>
        )}
      </>
    )
  }
  const removed = (change?: Change) =>
    change?.kind === 'remove' && (
      <Typography variant="body2" color="textSecondary" gutterBottom>
        {details(change.factor)}
      </Typography>
    )

  const row = (factor: Factor) => (
    <ListItem key={factor.id} dense>
      <ListItemIcon>
        <Icon name={KIND_ICONS[factor.kind] ?? 'shield'} size="md" fixedWidth />
      </ListItemIcon>
      <ListItemText
        primary={
          <>
            {factor.name}
            {hasDefault(factor) &&
              (factor.preferred ? (
                <ColorChip inline size="small" color="primary" label={t('mfa.default', 'Default')} />
              ) : (
                !readOnly && (
                  <ColorChip
                    inline
                    size="small"
                    variant="outlined"
                    color="grayDark"
                    label={t('mfa.makeDefault', 'Make default')}
                    disabled={busy}
                    onClick={() => begin({ kind: 'prefer', factor })}
                  />
                )
              ))}
          </>
        }
        secondary={details(factor)}
      />
      {!readOnly && (
        <IconButton
          name="trash"
          size="md"
          title={t('common.remove', 'Remove')}
          label={t('mfa.removeName', 'Remove {{name}}', { name: factor.name })}
          disabled={busy}
          onClick={() => begin({ kind: 'remove', factor })}
        />
      )}
    </ListItem>
  )

  const addTitle = (kind: FactorKind) =>
    kind === 'sms' ? t('mfa.addSms', 'Add a text number') : t('mfa.addTotp', 'Add an authenticator app')
  const stepTitle = () => {
    switch (step.at) {
      case 'confirm':
        return step.change.kind === 'remove'
          ? t('mfa.removeTitle', 'Remove {{name}}?', { name: step.change.factor.name })
          : t('mfa.replaceCodesTitle', 'Replace your recovery codes?')
      case 'totp':
        return addTitle('totp')
      case 'sms-phone':
      case 'sms-code':
        return addTitle('sms')
      case 'store':
        return addTitle(step.method)
      case 'codes':
        return t('mfa.codesTitle', 'Save your recovery codes')
      default:
        return t('mfa.confirmTitle', 'Confirm it’s you')
    }
  }

  const stepContent = () => {
    switch (step.at) {
      case 'view':
        return null
      case 'choose':
        return (
          <Chooser
            status={status}
            change={step.change}
            about={removed(step.change)}
            error={step.error}
            busy={busy}
            code={code}
            onCode={setCode}
            recovering={!!step.recovering}
            onRecovering={() => setStep({ ...step, recovering: true })}
            recovery={recovery}
            onRecovery={setRecovery}
            onTotp={() => elevateTotp(step.change)}
            onText={() => textMe(step.change)}
            onStore={() => setStep({ at: 'elevate-store', change: step.change })}
            onPasskey={() => elevateWithPasskey(step.change)}
            onRecoveryCode={step.change ? () => spendRecovery(step.change!) : undefined}
            onCancel={cancel}
          />
        )
      case 'confirm': {
        const removing = step.change.kind === 'remove'
        return (
          <StepForm
            action={removing ? t('common.remove', 'Remove') : t('mfa.replaceCodes', 'Replace')}
            color="error"
            disabled={busy}
            error={step.error}
            onSubmit={() => run(step.change)}
            onCancel={cancel}
          >
            {removed(step.change)}
            <Typography variant="body2">
              {removing
                ? t('mfa.removeBody', 'You will no longer be able to use it to sign in or confirm it’s you.')
                : t('mfa.replaceCodesBody', 'Your current codes will stop working.')}
            </Typography>
          </StepForm>
        )
      }
      case 'email':
        return (
          <CodeStep
            prompt={t('mfa.emailSent', 'We emailed you a 6-digit code. It works for 10 minutes, only in this browser.')}
            code={code}
            onCode={setCode}
            error={step.error}
            busy={busy}
            onSubmit={() => confirmEmail(step.change)}
            onCancel={cancel}
          />
        )
      case 'elevate-sms':
        return (
          <CodeStep
            prompt={t('mfa.relayHint', 'Enter the code sent to {{hint}}.', { hint: step.phone })}
            code={code}
            onCode={setCode}
            error={step.error}
            busy={busy}
            onSubmit={() => elevateSms(step.change)}
            onCancel={cancel}
          />
        )
      case 'elevate-store':
        return step.store ? (
          <StoreAnswer
            store={step.store}
            answer={answer}
            onAnswer={setAnswer}
            error={step.error}
            busy={busy}
            onSubmit={() => elevateStore(step.change, step.store!.handle)}
            onCancel={cancel}
          />
        ) : (
          <PasswordStep
            prompt={t(
              'mfa.storeConfirm',
              'Enter your password. Then we’ll ask for the code from your authenticator app or phone.'
            )}
            password={password}
            onPassword={setPassword}
            error={step.error}
            busy={busy}
            onSubmit={() => elevateStore(step.change)}
            onCancel={cancel}
          />
        )
      case 'totp':
        return (
          <ScanStep
            qr={step.qr}
            secret={step.secret}
            code={code}
            onCode={setCode}
            error={step.error}
            busy={busy}
            onSubmit={confirmTotp}
            onCancel={cancel}
          />
        )
      case 'sms-phone':
        return (
          <StepForm
            action={t('mfa.textMe', 'Text me a code')}
            disabled={!phone || busy}
            error={step.error}
            onSubmit={sendSms}
            onCancel={cancel}
          >
            <PhoneField phone={phone} onPhone={setPhone} />
          </StepForm>
        )
      case 'sms-code':
        return (
          <CodeStep
            prompt={t('mfa.relayHint', 'Enter the code sent to {{hint}}.', { hint: step.phone })}
            code={code}
            onCode={setCode}
            error={step.error}
            busy={busy}
            onSubmit={confirmSms}
            onCancel={cancel}
          />
        )
      case 'store': {
        const { store, method } = step
        if (!store)
          return (
            <PasswordStep
              prompt={t('mfa.storeAdd', 'Enter your password to continue.')}
              password={password}
              onPassword={setPassword}
              error={step.error}
              busy={busy}
              incomplete={method === 'sms' && !phone}
              onSubmit={() => storeNext(method)}
              onCancel={cancel}
            >
              {method === 'sms' && <PhoneField phone={phone} onPhone={setPhone} />}
            </PasswordStep>
          )
        if (store.step === 'relay')
          return (
            <StoreAnswer
              store={store}
              answer={answer}
              onAnswer={setAnswer}
              error={step.error}
              busy={busy}
              onSubmit={() => storeNext(method, store)}
              onCancel={cancel}
            />
          )
        if (store.step === 'qr')
          return (
            <ScanStep
              qr={store.qr}
              secret={store.secret}
              code={code}
              onCode={setCode}
              error={step.error}
              busy={busy}
              onSubmit={() => storeNext(method, store)}
              onCancel={cancel}
            />
          )
        if (store.step === 'sms')
          return (
            <CodeStep
              prompt={
                store.phone
                  ? t('mfa.relayHint', 'Enter the code sent to {{hint}}.', { hint: store.phone })
                  : t(
                      'mfa.smsSent',
                      'We texted a code to your phone — enter it to finish turning on text-message codes.'
                    )
              }
              code={code}
              onCode={setCode}
              error={step.error}
              busy={busy}
              onSubmit={() => storeNext(method, store)}
              onCancel={cancel}
            />
          )
        return null
      }
      case 'codes':
        return <RecoveryCodes codes={step.codes} onDone={() => done()} />
    }
  }

  return (
    <>
      {heading}
      <Gutters>
        {storeDown && (
          <Notice severity="warning" fullWidth gutterBottom>
            {t(
              'mfa.storeDown',
              'The service that holds your password could not be reached, so some sign-in methods may be missing here. Nothing has changed.'
            )}
          </Notice>
        )}
        {locked && (
          <Notice severity="warning" fullWidth gutterBottom>
            {t('mfa.lockedUntil', 'Codes are locked until {{when}}.', {
              when: new Date(status.lockedUntil!).toLocaleTimeString(),
            })}
          </Notice>
        )}
        {notice && (
          <Notice severity="error" fullWidth gutterBottom onClose={() => setNotice(undefined)}>
            {notice}
          </Notice>
        )}
        <Typography variant="body2">
          {t(
            'mfa.description',
            'Protect your account with an authenticator app, text messages or a passkey. A passkey signs you in with a touch instead of a code, and is added on the Remote.It sign-in page.'
          )}
        </Typography>
      </Gutters>
      {status.factors.length > 0 && (
        <List>
          {status.factors.map(row)}
          <ListItem dense>
            <ListItemIcon>
              <Icon name="key" size="md" fixedWidth />
            </ListItemIcon>
            <ListItemText
              primary={t('mfa.recoveryCodes', 'Recovery codes')}
              secondary={t('mfa.codesLeft', '{{n}} left. Each works once if you lose your phone or passkey.', {
                n: status.recoveryCodesRemaining,
              })}
            />
            {!readOnly && (
              <Button size="small" sx={{ flexShrink: 0 }} disabled={busy} onClick={() => begin({ kind: 'codes' })}>
                {t('mfa.replaceCodes', 'Replace')}
              </Button>
            )}
          </ListItem>
        </List>
      )}
      {!readOnly && (
        <Gutters bottom="xl" sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          {canAddTotp && (
            <Button variant="contained" size="small" disabled={busy} onClick={() => begin(addKind('totp'))}>
              {addTitle('totp')}
            </Button>
          )}
          {canAddSms && (
            <Button variant="contained" size="small" disabled={busy} onClick={() => begin(addKind('sms'))}>
              {addTitle('sms')}
            </Button>
          )}
          <Button variant="contained" size="small" disabled={busy} onClick={addPasskey}>
            {t('passkeys.add', 'Add a passkey')}
          </Button>
        </Gutters>
      )}
      {!readOnly && step.at !== 'view' && (
        // Codes and passkeys are answered in other windows, and the click that comes back to this one can land
        // outside the dialog: it must not cancel. Recovery codes are shown once, so only Done closes them.
        <Dialog
          open
          maxWidth="xs"
          fullWidth
          onClose={(_, reason) => reason === 'escapeKeyDown' && step.at !== 'codes' && cancel()}
        >
          <DialogTitle>{stepTitle()}</DialogTitle>
          {stepContent()}
        </Dialog>
      )}
    </>
  )
}

/** Confirm it's you with a factor the account holds, the default first — or, for a change, a recovery code. */
const Chooser: React.FC<{
  status: ElevationStatus
  change?: Change
  about?: React.ReactNode
  error?: string
  busy: boolean
  code: string
  onCode: (value: string) => void
  recovering: boolean
  onRecovering: () => void
  recovery: string
  onRecovery: (value: string) => void
  onTotp: () => void
  onText: () => void
  onStore: () => void
  onPasskey: () => void
  onRecoveryCode?: () => void
  onCancel: () => void
}> = props => {
  const { t } = useTranslation()
  const { change, busy } = props
  const here = props.status.factors.filter(f => f.home !== 'store')
  const kinds = [...here].sort((a, b) => Number(b.preferred) - Number(a.preferred)).map(f => f.kind)
  const ways: (FactorKind | 'store')[] = [...new Set(kinds)].filter(kind => kind in KIND_ICONS)
  if (props.status.factors.some(f => f.home === 'store')) ways.push('store')

  const intro = () => {
    switch (change?.kind) {
      case 'remove':
        return t('mfa.chooserRemove', 'Use one of your sign-in methods to remove {{name}}.', {
          name: change.factor.name,
        })
      case 'codes':
        return t(
          'mfa.chooserCodes',
          'Use one of your sign-in methods to replace your recovery codes. Your current codes will stop working.'
        )
      default:
        return t('mfa.chooserIntro', 'Use one of your sign-in methods to continue.')
    }
  }
  const way = (kind: FactorKind | 'store', index: number) => {
    const variant = index ? 'outlined' : 'contained'
    if (kind === 'totp')
      return (
        <CodeWay
          key={kind}
          autoFocus={!index}
          variant={variant}
          label={t('mfa.authenticatorCode', 'Authenticator code')}
          inputProps={{ inputMode: 'numeric', autoComplete: 'one-time-code' }}
          value={props.code}
          onChange={value => props.onCode(value.trim())}
          disabled={props.code.length < 6 || busy}
          onSubmit={props.onTotp}
        />
      )
    const [label, onUse] = {
      sms: [t('mfa.textMe', 'Text me a code'), props.onText] as const,
      passkey: [t('mfa.usePasskey', 'Use a passkey'), props.onPasskey] as const,
      store: [t('mfa.useStore', 'Use your password and code'), props.onStore] as const,
    }[kind]
    return (
      <Button key={kind} size="small" variant={variant} disabled={busy} onClick={onUse}>
        {label}
      </Button>
    )
  }
  return (
    <>
      <DialogContent>
        {props.error && (
          <Notice severity="error" fullWidth gutterBottom>
            {props.error}
          </Notice>
        )}
        <Typography variant="body2" gutterBottom>
          {intro()}
        </Typography>
        {props.about}
        <Stack
          spacing={2}
          alignItems="flex-start"
          marginTop={2}
          sx={{ '& .MuiButton-root': { whiteSpace: 'normal', textAlign: 'left' } }}
        >
          {props.recovering && props.onRecoveryCode ? (
            <CodeWay
              autoFocus
              variant="contained"
              label={t('mfa.recoveryCode', 'Recovery code')}
              value={props.recovery}
              onChange={props.onRecovery}
              disabled={!props.recovery.trim() || busy}
              onSubmit={props.onRecoveryCode}
            />
          ) : (
            <>
              {ways.map(way)}
              {props.onRecoveryCode && (
                <Button size="small" variant="outlined" disabled={busy} onClick={props.onRecovering}>
                  {t('mfa.useRecovery', 'Use a recovery code')}
                </Button>
              )}
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button color="primary" onClick={props.onCancel}>
          {t('common.cancel', 'Cancel')}
        </Button>
      </DialogActions>
    </>
  )
}

/** A code typed straight into the chooser. */
const CodeWay: React.FC<{
  label: string
  variant: 'contained' | 'outlined'
  value: string
  onChange: (value: string) => void
  disabled: boolean
  onSubmit: () => void
  autoFocus?: boolean
  inputProps?: TextFieldProps['inputProps']
}> = ({ label, variant, value, onChange, disabled, onSubmit, autoFocus, inputProps }) => {
  const { t } = useTranslation()
  return (
    <Box
      component="form"
      width="100%"
      onSubmit={(event: React.FormEvent) => {
        event.preventDefault()
        if (!disabled) onSubmit()
      }}
    >
      <TextField
        autoFocus={autoFocus}
        fullWidth
        variant="filled"
        label={label}
        inputProps={inputProps}
        value={value}
        onChange={e => onChange(e.target.value)}
        sx={{ marginBottom: 1 }}
      />
      <Button size="small" type="submit" variant={variant} disabled={disabled}>
        {t('common.verify', 'Verify')}
      </Button>
    </Box>
  )
}

/** Whatever the credential store asked: a code, a choice of factor, or a replacement password. */
const StoreAnswer: React.FC<{
  store: Extract<StoreStep, { step: 'relay' }>
  answer: string
  onAnswer: (value: string) => void
  error?: string
  busy: boolean
  onSubmit: () => void
  onCancel: () => void
}> = ({ store, answer, onAnswer, error, busy, onSubmit, onCancel }) => {
  const { t } = useTranslation()
  // A choice starts on the first option, so Continue answers what the screen shows.
  useEffect(() => {
    if (store.options.length && !store.options.includes(answer as FactorKind)) onAnswer(store.options[0])
  }, [store.handle])
  if (store.options.length)
    return (
      <ChoiceStep
        options={store.options}
        choice={(answer as FactorKind) || store.options[0]}
        onChoice={onAnswer}
        error={error}
        busy={busy}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />
    )
  if (store.asks === 'new_password')
    return (
      <PasswordStep
        prompt={t('mfa.storeNewPassword', 'The service that holds your password asks you to choose a new one.')}
        label={t('changePassword.newPassword', 'New Password')}
        autoComplete="new-password"
        password={answer}
        onPassword={onAnswer}
        error={error}
        busy={busy}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />
    )
  return (
    <CodeStep
      prompt={
        store.hint
          ? t('mfa.relayHint', 'Enter the code sent to {{hint}}.', { hint: store.hint })
          : t('mfa.relay', 'Enter the 6-digit code from your authenticator app or phone.')
      }
      code={answer}
      onCode={onAnswer}
      error={error}
      busy={busy}
      onSubmit={onSubmit}
      onCancel={onCancel}
    />
  )
}
