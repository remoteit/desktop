import React from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch, useSelector } from 'react-redux'
import { Typography, IconButton as MuiIconButton, SxProps, Theme } from '@mui/material'
import { Dispatch, State } from '../../store'
import { selectChatView } from '../../models/chatSample'
import { ConversationSummary } from '../../services/agent'
import { Confirm } from '../Confirm'
import { Notice } from '../Notice'
import { Icon } from '../Icon'

/* The conversations to offer, newest first. The open one must appear even before the server
   list catches up with it — a turn just started, or the title was set moments ago — so it is
   prepended when missing. */
export const useConversationList = () => {
  const conversations = useSelector((state: State) => selectChatView(state).conversations)
  const currentId = useSelector((state: State) => selectChatView(state).conversationId)
  const currentTitle = useSelector((state: State) => selectChatView(state).title)
  const listed = conversations.some(c => c.id === currentId)
  const items: ConversationSummary[] =
    currentId && !listed
      ? [{ id: currentId, title: currentTitle, createdAt: '', updatedAt: '' }, ...conversations]
      : conversations
  return { items, currentId, currentTitle }
}

/* For the row holding a RemoveConversationButton. Hide-until-hover only where something can do
   the hovering. A touch screen has no hover state to enter, so the row would offer no way to
   delete at all — there the X just stays visible. Asked as a capability rather than off
   browser.isMobile, which only knows the native builds: an iPad on the web or a touch laptop
   needs the same treatment and is not "mobile" by that measure. */
export const removeOnHover = {
  '@media (hover: hover)': {
    '& .remove': { opacity: 0, transition: 'opacity 100ms' },
  },
  // Hover, or the button's own KEYBOARD focus. Not :focus-within — MUI
  // focuses the selected item when the menu opens, which would pin the X
  // on the active row. :focus-visible keeps it reachable by tab without
  // matching that programmatic focus.
  '&:hover .remove, & .remove:focus-visible': { opacity: 1 },
}

export const RemoveConversationButton: React.FC<{ onClick: () => void; disabled?: boolean; sx?: SxProps<Theme> }> = ({
  onClick,
  disabled,
  sx,
}) => {
  const { t } = useTranslation()
  return (
    <MuiIconButton
      edge="end"
      size="small"
      className="remove"
      disabled={disabled}
      sx={sx}
      title={t('chat.deleteConversation', 'Delete')}
      onClick={event => {
        // So the row's own onClick does not load the very conversation we are about to delete.
        event.stopPropagation()
        onClick()
      }}
    >
      <Icon name="times" size="sm" />
    </MuiIconButton>
  )
}

/* The server cascades this — messages, turns and the journal all go with it (D9) — so it asks first. */
export const DeleteConversation: React.FC<{ conversation: ConversationSummary | null; onClose: () => void }> = ({
  conversation,
  onClose,
}) => {
  const { t } = useTranslation()
  const dispatch = useDispatch<Dispatch>()
  return (
    <Confirm
      open={!!conversation}
      title={t('chat.deleteConfirmTitle', 'Delete this conversation?')}
      action={t('chat.deleteConfirmAction', 'Delete')}
      color="error"
      onConfirm={() => {
        if (conversation) dispatch.chat.removeConversation(conversation.id)
        onClose()
      }}
      onDeny={onClose}
    >
      <Notice severity="error" gutterBottom fullWidth>
        {t('common.cannotBeUndone', 'This action cannot be undone.')}
      </Notice>
      <Typography variant="body2">{conversation?.title || t('chat.untitled', 'New conversation')}</Typography>
    </Confirm>
  )
}
