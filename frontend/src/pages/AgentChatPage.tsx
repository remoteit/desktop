import React from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch, useSelector } from 'react-redux'
import { Box, Typography } from '@mui/material'
import { Dispatch, State } from '../store'
import { selectTurnActive } from '../models/chat'
import { selectChatView } from '../models/chatSample'
import { chatPopoutSupported } from '../services/chatPopout'
import browser from '../services/browser'
import { ChatBody } from '../components/Chat/ChatBody'
import { IconButton } from '../buttons/IconButton'
import { Body } from '../components/Body'
import { Icon } from '../components/Icon'

/* The open conversation, full height: beside the Agent page's list, or alone on one panel. */
export const AgentChatPage: React.FC = () => {
  const { t } = useTranslation()
  const dispatch = useDispatch<Dispatch>()
  const poppedOut = useSelector((state: State) => state.ui.chatPoppedOut)
  const title = useSelector((state: State) => selectChatView(state).title)
  const mobile = useSelector((state: State) => state.ui.layout.mobile)
  // The popout can't take over a turn still streaming or waiting on an approval (see ChatPanel).
  const turnActive = useSelector(selectTurnActive)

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
        {!browser.isMobile && !mobile && chatPopoutSupported && (
          <IconButton
            icon="arrow-up-right-from-square"
            title={t('chat.popOut', 'Pop out')}
            disabled={turnActive}
            onClick={() => dispatch.chat.popOut()}
          />
        )}
      </Box>
      <ChatBody />
    </Box>
  )
}
