import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch } from 'react-redux'
import { useHistory } from 'react-router-dom'
import { List, ListItemButton, ListItemIcon, ListItemText, IconButton as MuiIconButton } from '@mui/material'
import { Dispatch } from '../store'
import { ConversationSummary } from '../services/agent'
import { useConversationList, DeleteConversation } from '../components/Chat/ChatHeader'
import { Container } from '../components/Container'
import { Timestamp } from '../components/Timestamp'
import { Icon } from '../components/Icon'
import { useReadEffect } from '../hooks/useReadAgain'

const CHAT = '/agent/chat'

/* The Agent page's list: a new chat, then every conversation, newest first. Choosing one opens it beside the
   list, or on its own screen when one panel is all there is. */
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
            history.push(CHAT)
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
            data-conversation={conversation.id}
            selected={conversation.id === currentId}
            onClick={() => {
              if (conversation.id !== currentId) dispatch.chat.openConversation(conversation.id)
              history.push(CHAT)
            }}
            sx={{
              '@media (hover: hover)': { '& .remove': { opacity: 0, transition: 'opacity 100ms' } },
              '&:hover .remove, & .remove:focus-visible': { opacity: 1 },
            }}
          >
            <ListItemIcon>
              <Icon name="message" size="md" fixedWidth />
            </ListItemIcon>
            <ListItemText
              primary={conversation.title || t('chat.untitled', 'New conversation')}
              secondary={conversation.updatedAt && <Timestamp date={new Date(conversation.updatedAt)} />}
              primaryTypographyProps={{ noWrap: true }}
            />
            <MuiIconButton
              edge="end"
              size="small"
              className="remove"
              title={t('chat.deleteConversation', 'Delete')}
              onClick={event => {
                event.stopPropagation()
                setDeleting(conversation)
              }}
            >
              <Icon name="times" size="sm" />
            </MuiIconButton>
          </ListItemButton>
        ))}
      </List>
      <DeleteConversation conversation={deleting} onClose={() => setDeleting(null)} />
    </Container>
  )
}
