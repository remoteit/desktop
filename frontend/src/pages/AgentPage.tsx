import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch } from 'react-redux'
import { useHistory } from 'react-router-dom'
import { List, ListItemButton, ListItemIcon, ListItemText } from '@mui/material'
import { Dispatch } from '../store'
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
  const { items, currentId } = useConversationList()
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null)

  useReadEffect(() => {
    dispatch.chat.loadConversations()
  }, [])

  return (
    <Container gutterBottom bodyProps={{ verticalOverflow: true }}>
      <List>
        <ListItemButton
          onClick={() => {
            dispatch.chat.newConversation()
            history.push(AGENT_CHAT_PATH)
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
            onClick={() => {
              if (conversation.id !== currentId) dispatch.chat.openConversation(conversation.id)
              history.push(AGENT_CHAT_PATH)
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
            <RemoveConversationButton onClick={() => setDeleting(conversation)} />
          </ListItemButton>
        ))}
      </List>
      <DeleteConversation conversation={deleting} onClose={() => setDeleting(null)} />
    </Container>
  )
}
