import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton } from '../../buttons/IconButton'
import useClipboard from '../../hooks/useClipboard'
import { Sizes } from '../../styling'

type Props = { value: string; title: string; size?: Sizes; color?: Color; disabled?: boolean }

// Not CopyIconButton: every one of those also copies on the connection page's ui.autoCopy, so the
// chat, mounted beside it, would overwrite the address that page just put on the clipboard.
export const ChatCopyButton: React.FC<Props> = ({ value, title, size, color, disabled }) => {
  const { t } = useTranslation()
  const clipboard = useClipboard({ copiedTimeout: 800 })
  return (
    <IconButton
      icon={clipboard.copied ? 'check' : 'copy'}
      color={clipboard.copied ? 'success' : color}
      label={title}
      title={clipboard.copied ? t('chat.copied', 'Copied!') : title}
      size={size}
      disabled={disabled}
      onClick={() => clipboard.copy(value)}
    />
  )
}
