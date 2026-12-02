import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch, useSelector } from 'react-redux'
import { useHistory, useLocation } from 'react-router-dom'
import { List, ListItemButton, ListItemIcon, ListItemText } from '@mui/material'
import { Dispatch, State } from '../store'
import { ConversationSummary } from '../services/agent'
import {
  useConversationList,
  DeleteConversation,
  RemoveConversationButton,
  removeOnHover,
} from '../components/Chat/Conversations'
import { Container } from '../components/Container'
import { Timestamp } from '../components/Timestamp'
import { Icon } from '../components/Icon'
import { useReadEffect } from '../hooks/useReadAgain'
import { AGENT_CHAT_PATH } from '../constants'

export const AgentPage: React.FC = () => {
  const { t } = useTranslation()
  const dispatch = useDispatch<Dispatch>()
  const history = useHistory()
  const { pathname } = useLocation()
  // The popout owns the conversation while it is open, and its handback would overwrite a pick made here.
  const poppedOut = useSelector((state: State) => state.ui.chatPoppedOut)
  const { items, currentId } = useConversationList()
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null)

  const showChat = () => {
    if (pathname !== AGENT_CHAT_PATH) history.push(AGENT_CHAT_PATH)
  }

  useReadEffect(() => {
    dispatch.chat.loadConversations()
  }, [])

  return (
    <Container gutterBottom bodyProps={{ verticalOverflow: true }}>
      <List>
        <ListItemButton
          disabled={poppedOut}
          onClick={() => {
            dispatch.chat.newConversation()
            showChat()
          }}
        >
          <ListItemIcon>
            <Icon name="plus" size="md" fixedWidth />
          </ListItemIcon>
          <ListItemText primary={t('chat.newSession', 'New chat')} />
        </ListItemButton>
        {!items.length && (
          <ListItemButton disabled>
            <ListItemIcon />
            <ListItemText primary={t('chat.historyEmpty', 'No past conversations')} />
          </ListItemButton>
        )}
        {items.map(conversation => (
          <ListItemButton
            key={conversation.id}
            selected={conversation.id === currentId}
            disabled={poppedOut}
            onClick={() => {
              if (conversation.id !== currentId) dispatch.chat.openConversation(conversation.id)
              showChat()
            }}
            sx={removeOnHover}
          >
            <ListItemIcon>
              <Icon name="message" size="md" fixedWidth />
            </ListItemIcon>
            <ListItemText
              primary={conversation.title || t('chat.untitled', 'New conversation')}
              secondary={conversation.updatedAt && <Timestamp date={new Date(conversation.updatedAt)} />}
              primaryTypographyProps={{ noWrap: true }}
            />
            <RemoveConversationButton disabled={poppedOut} onClick={() => setDeleting(conversation)} />
          </ListItemButton>
        ))}
      </List>
      <DeleteConversation conversation={deleting} onClose={() => setDeleting(null)} />
    </Container>
  )
}
