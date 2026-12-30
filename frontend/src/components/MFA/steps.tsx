import React from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import {
  Box,
  Button,
  ButtonProps,
  DialogActions,
  DialogContent,
  FormControlLabel,
  Radio,
  RadioGroup,
  TextField,
  Typography,
} from '@mui/material'
import { CopyCodeBlock } from '../CopyCodeBlock'
import { Notice } from '../Notice'
import { FactorKind } from '../../services/accountSecurity'

/* The steps a sign-in factor change walks through — a password where the credential store asks for
   one, a code, a choice of factor, keeping the recovery codes — rendered the same way for every
   change, inside the surface's dialog. The surface keeps its own step machine and hands these the state. */

/** A factor kind's name, wherever factors are listed. Each key is written out so the parser
    extracts it; a kind this build doesn't know shows as itself. */
export const kindLabel = (t: TFunction, kind: FactorKind): string =>
  ({
    totp: t('mfa.kind.totp', 'Authenticator app'),
    sms: t('mfa.kind.sms', 'Text message'),
    passkey: t('mfa.kind.passkey', 'Passkey'),
  }[kind] ?? kind)

/** A step's contents and buttons. Without an `action` the contents hold the ways forward themselves. */
export const StepForm: React.FC<{
  action?: string
  color?: ButtonProps['color']
  disabled?: boolean
  error?: string
  onSubmit?: () => void
  onCancel?: () => void
  children?: React.ReactNode
}> = ({ action, color = 'primary', disabled, error, onSubmit, onCancel, children }) => {
  const { t } = useTranslation()
  return (
    <form
      onSubmit={event => {
        event.preventDefault()
        if (!disabled) onSubmit?.()
      }}
    >
      <DialogContent>
        {error && (
          <Notice severity="error" fullWidth gutterBottom>
            {error}
          </Notice>
        )}
        {children}
      </DialogContent>
      <DialogActions>
        {onCancel && (
          <Button color="primary" onClick={onCancel}>
            {t('common.cancel', 'Cancel')}
          </Button>
        )}
        {action && (
          <Button variant="contained" color={color} type="submit" disabled={disabled}>
            {action}
          </Button>
        )}
      </DialogActions>
    </form>
  )
}

/** A password, with what it is for. `children` are fields the change needs first (a phone number). */
export const PasswordStep: React.FC<{
  prompt: string
  label?: string
  autoComplete?: string
  password: string
  onPassword: (value: string) => void
  error?: string
  busy: boolean
  incomplete?: boolean
  onSubmit: () => void
  onCancel: () => void
  children?: React.ReactNode
}> = ({ prompt, label, autoComplete, password, onPassword, error, busy, incomplete, onSubmit, onCancel, children }) => {
  const { t } = useTranslation()
  return (
    <StepForm
      action={t('common.continue', 'Continue')}
      disabled={!password || busy || !!incomplete}
      error={error}
      onSubmit={onSubmit}
      onCancel={onCancel}
    >
      <Typography variant="body2" gutterBottom>
        {prompt}
      </Typography>
      {children}
      <TextField
        autoFocus={!children}
        fullWidth
        variant="filled"
        type="password"
        label={label ?? t('changePassword.currentPassword', 'Current Password')}
        inputProps={{ autoComplete: autoComplete ?? 'current-password' }}
        value={password}
        onChange={e => onPassword(e.target.value)}
      />
    </StepForm>
  )
}

/** The phone number text-message codes go to. */
export const PhoneField: React.FC<{ phone: string; onPhone: (value: string) => void }> = ({ phone, onPhone }) => {
  const { t } = useTranslation()
  return (
    <TextField
      autoFocus
      fullWidth
      variant="filled"
      type="tel"
      label={t('mfa.phone', 'Mobile number (+15555550123)')}
      value={phone}
      onChange={e => onPhone(e.target.value.trim())}
      sx={{ marginBottom: 1 }}
    />
  )
}

/** Answer a second-factor code. `prompt` says where the code comes from. */
export const CodeStep: React.FC<{
  prompt: string
  code: string
  onCode: (value: string) => void
  error?: string
  busy: boolean
  onSubmit: () => void
  onCancel: () => void
  children?: React.ReactNode
}> = ({ prompt, code, onCode, error, busy, onSubmit, onCancel, children }) => {
  const { t } = useTranslation()
  return (
    <StepForm
      action={t('common.verify', 'Verify')}
      disabled={code.length < 6 || busy}
      error={error}
      onSubmit={onSubmit}
      onCancel={onCancel}
    >
      <Typography variant="body2" gutterBottom>
        {prompt}
      </Typography>
      {children}
      <TextField
        autoFocus
        fullWidth
        variant="filled"
        label={t('mfa.code', 'Code')}
        inputProps={{ inputMode: 'numeric', autoComplete: 'one-time-code' }}
        value={code}
        onChange={e => onCode(e.target.value.trim())}
      />
    </StepForm>
  )
}

/** Set up an authenticator app: scan its key, then answer the code it shows. */
export const ScanStep: React.FC<
  Omit<React.ComponentProps<typeof CodeStep>, 'prompt' | 'children'> & { qr: string; secret: string }
> = ({ qr, secret, ...props }) => {
  const { t } = useTranslation()
  return (
    <CodeStep {...props} prompt={t('mfa.scan', 'Scan with your authenticator app, then enter its 6-digit code.')}>
      <Box marginY={2} bgcolor="alwaysWhite.main" padding={1} width="fit-content" borderRadius={1}>
        <img src={qr} width={168} height={168} alt="" style={{ display: 'block' }} />
      </Box>
      <Typography variant="body2" color="textSecondary" gutterBottom>
        {t('mfa.secret', 'Or enter the key manually:')}
      </Typography>
      <CopyCodeBlock value={secret} sx={{ marginBottom: 2 }} />
    </CodeStep>
  )
}

/** Choose a factor from the ones the AS offers this account. */
export const ChoiceStep: React.FC<{
  options: FactorKind[]
  choice: FactorKind
  onChoice: (value: FactorKind) => void
  error?: string
  busy: boolean
  onSubmit: () => void
  onCancel: () => void
}> = ({ options, choice, onChoice, error, busy, onSubmit, onCancel }) => {
  const { t } = useTranslation()
  return (
    <StepForm
      action={t('common.continue', 'Continue')}
      disabled={busy}
      error={error}
      onSubmit={onSubmit}
      onCancel={onCancel}
    >
      <Typography variant="body2" gutterBottom>
        {t('mfa.choose', 'How would you like to get your code?')}
      </Typography>
      <RadioGroup value={choice} onChange={e => onChoice(e.target.value as FactorKind)}>
        {options.map(o => (
          <FormControlLabel key={o} value={o} control={<Radio size="small" />} label={kindLabel(t, o)} />
        ))}
      </RadioGroup>
    </StepForm>
  )
}

/** The recovery codes, shown once. */
export const RecoveryCodes: React.FC<{ codes: string[]; onDone: () => void }> = ({ codes, onDone }) => {
  const { t } = useTranslation()
  return (
    <StepForm action={t('common.done', 'Done')} onSubmit={onDone}>
      <Notice severity="warning" fullWidth gutterBottom>
        {t('mfa.codesOnce', 'These codes will not be shown again.')}
      </Notice>
      <Typography variant="body2" gutterBottom>
        {t('mfa.codesUse', 'Each one works once if you lose your phone or passkey. Keep them somewhere safe.')}
      </Typography>
      <CopyCodeBlock value={codes.join('\n')} />
    </StepForm>
  )
}
