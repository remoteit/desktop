import React from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch } from 'react-redux'
import { Dispatch } from '../../store'
import { IconButton } from '../../buttons/IconButton'
import useClipboard from '../../hooks/useClipboard'
import { Sizes } from '../../styling'

type Props = {
  value: string | (() => Promise<string>)
  title: string
  size?: Sizes
  color?: Color
  className?: string
}

// Not CopyIconButton: every one of those also copies on the connection page's ui.autoCopy, so the
// chat, mounted beside it, would overwrite the address that page just put on the clipboard.
export const ChatCopyButton: React.FC<Props> = ({ value, title, size, color, className }) => {
  const { t } = useTranslation()
  const dispatch = useDispatch<Dispatch>()
  const clipboard = useClipboard({ copiedTimeout: 800 })
  const copy = (event: React.MouseEvent) => {
    event.stopPropagation()
    clipboard
      .copy(typeof value === 'function' ? value() : value)
      .catch(() => dispatch.chat.set({ error: t('chat.copyFailed', 'Could not copy that — try again.') }))
  }
  return (
    <IconButton
      icon={clipboard.copied ? 'check' : 'copy'}
      color={clipboard.copied ? 'success' : color}
      label={title}
      title={clipboard.copied ? t('chat.copied', 'Copied!') : title}
      size={size}
      buttonBaseSize="small"
      className={className}
      onClick={copy}
    />
  )
}
