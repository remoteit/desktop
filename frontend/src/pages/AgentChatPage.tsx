import React from 'react'
import { useTranslation } from 'react-i18next'
import { useSelector } from 'react-redux'
import { Box, Typography } from '@mui/material'
import { State } from '../store'
import { selectChatView } from '../models/chatSample'
import { ChatBody } from '../components/Chat/ChatBody'
import { PopOutButton } from '../components/Chat/ChatHeader'
import { Body } from '../components/Body'
import { Icon } from '../components/Icon'

export const AgentChatPage: React.FC = () => {
  const { t } = useTranslation()
  const poppedOut = useSelector((state: State) => state.ui.chatPoppedOut)
  const title = useSelector((state: State) => selectChatView(state).title)

  if (poppedOut)
    return (
      <Body center>
        <Icon name="arrow-up-right-from-square" size="xxl" color="grayLight" />
        <Typography variant="body2" color="textSecondary" marginTop={2}>
          {t('agentPage.poppedOut', 'Remote.It Agent is open in its own window.')}
        </Typography>
      </Body>
    )

  return (
    <Box sx={{ display: 'flex', flexFlow: 'column', height: '100%', minHeight: 0, bgcolor: 'grayLightest.main' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', minHeight: 45, paddingX: 2.5, marginTop: 1.5 }}>
        <Typography variant="h3" noWrap sx={{ flexGrow: 1 }}>
          {title || t('chat.newSession', 'New chat')}
        </Typography>
        <PopOutButton />
      </Box>
      <ChatBody />
    </Box>
  )
}
