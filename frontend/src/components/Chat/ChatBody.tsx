import React, { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useSelector, useDispatch } from 'react-redux'
import { Button, Typography } from '@mui/material'
import { State, Dispatch } from '../../store'
import { ChatMessages } from './ChatMessages'
import { ChatApproval } from './ChatApproval'
import { ChatInput } from './ChatInput'
import { ChatIntro } from './ChatIntro'
import { Notice } from '../Notice'
import { Body } from '../Body'
import { Icon } from '../Icon'
import { GuideBubble } from '../GuideBubble'
import { isChatPopout } from '../../services/chatPopout'
import { oidcLeaveRefused } from '../../services/oidc'
import { CHAT_GUIDE_DATE, CHAT_AGENT_GUIDE } from '../../constants'

/* Everything below the chat header — shared by the docked panel and the
   popout window */
/* The chat's empty states: the agent mark, a sentence, and whatever the state offers. */
const ChatEmpty: React.FC<{ message: React.ReactNode; children?: React.ReactNode }> = ({ message, children }) => (
  <Body center>
    <Icon name="remote-ai" size="xxxl" color="grayDark" />
    <Typography variant="body2" align="center" color="textSecondary" sx={{ maxWidth: 320, padding: 3 }}>
      {message}
    </Typography>
    {children}
  </Body>
)

export const ChatBody: React.FC = () => {
  const { t } = useTranslation()
  const transcript = useSelector((state: State) => state.chat.messages)
  const reply = useSelector((state: State) => state.chatLive.reply)
  // The transcript plus the reply in flight (models/chatLive): one list for the screen, rebuilt
  // only when either changes — during a turn that is the tail, and the tail alone re-renders.
  const messages = useMemo(() => (reply ? [...transcript, reply] : transcript), [transcript, reply])
  const streaming = useSelector((state: State) => state.chat.streaming)
  const health = useSelector((state: State) => state.chat.health)
  const pendingConfirmation = useSelector((state: State) => state.chat.pendingConfirmation)
  const error = useSelector((state: State) => state.chat.error)
  const missingGrant = useSelector((state: State) => state.chat.missingGrant)
  const dispatch = useDispatch<Dispatch>()
  const signedOut = health === 'unauthorized'
  const unreachable = health === 'unreachable'
  // Literal default: the i18next parser can't extract a value passed as a variable.
  // Says only what a failed agent probe proves — diagnosing the connection is
  // services/Network's job, and it raises its own notice.
  const unavailableMessage = t(
    'chat.unavailable',
    'Remote.It Agent is temporarily unavailable. Try again in a few minutes.'
  )

  // "Working" indicator: a turn is in flight but nothing else is moving — before the first
  // token, and between a tool finishing and the next output. A running tool shows its own
  // spinner and streaming text is its own motion, so suppress the dots while either is live.
  const tail = messages[messages.length - 1]
  const tailIsStreamingText = tail?.role === 'assistant' && tail.text.length > 0
  const toolRunning = tail?.role === 'assistant' && tail.toolCalls.some(c => c.status === 'running')
  const typing = streaming && !tailIsStreamingText && !toolRunning

  return (
    <>
      {unreachable && !!messages.length && (
        <Notice severity="warning" gutterTop>
          {unavailableMessage}
        </Notice>
      )}
      {signedOut ? (
        <ChatEmpty
          message={
            <>
              {t('chat.signInNeeded', 'The AI agent needs permissions your session doesn\u2019t carry yet.')}
              {isChatPopout && ` ${t('chat.signInFromMain', 'Refresh permissions from the main app window.')}`}
            </>
          }
        >
          {!oidcLeaveRefused() && (
            <Button variant="contained" size="medium" onClick={() => dispatch.chat.signIn()}>
              {t('chat.signIn', 'Refresh permissions')}
            </Button>
          )}
        </ChatEmpty>
      ) : unreachable && !messages.length ? (
        <ChatEmpty message={unavailableMessage} />
      ) : !messages.length && !pendingConfirmation && !error ? (
        <ChatIntro />
      ) : (
        <ChatMessages messages={messages} streaming={streaming} typing={typing}>
          {pendingConfirmation && (
            <ChatApproval
              toolName={pendingConfirmation.toolName}
              input={pendingConfirmation.input}
              onRespond={approved => dispatch.chat.confirm(approved)}
            />
          )}
          {error && (
            <Notice severity="error" onClose={() => dispatch.chat.set({ error: null })}>
              {error}
            </Notice>
          )}
          {missingGrant && (
            <Notice
              severity="warning"
              onClose={() => dispatch.chat.set({ missingGrant: false })}
              button={
                !oidcLeaveRefused() && (
                  <Button size="small" variant="contained" color="primary" onClick={() => dispatch.chat.signIn()}>
                    {t('chat.signIn', 'Refresh permissions')}
                  </Button>
                )
              }
            >
              {t(
                'chat.missingGrant',
                'The agent was refused access your sign-in doesn\u2019t cover yet. Refresh permissions, then ask again.'
              )}
              {isChatPopout && ` ${t('chat.signInFromMain', 'Refresh permissions from the main app window.')}`}
            </Notice>
          )}
        </ChatMessages>
      )}
      {/* Step 2. Hidden in the popout — the tour belongs to the main window, and a
          bubble in a second window would fire with no context around it. */}
      <GuideBubble
        guide="chatCompose"
        added={CHAT_GUIDE_DATE}
        placement="top"
        queueAfter={CHAT_AGENT_GUIDE}
        hide={isChatPopout}
        instructions={
          <>
            <Typography variant="h3" gutterBottom>
              <b>{t('chat.guideComposeTitle', 'Just ask')}</b>
            </Typography>
            <Typography variant="body2" gutterBottom>
              {t(
                'chat.guideComposeBody',
                'Type a question, or say what you want changed. Anything that alters your account pauses for your approval first.'
              )}
            </Typography>
          </>
        }
      >
        <ChatInput
          disabled={!!pendingConfirmation || signedOut || unreachable}
          placeholder={
            pendingConfirmation
              ? t('chat.waitingApproval', 'Waiting for approval…')
              : t('chat.inputPlaceholder', 'Chat with Remote.It')
          }
          streaming={streaming}
          onSend={text => dispatch.chat.send(text)}
          onStop={() => dispatch.chat.stop()}
        />
      </GuideBubble>
    </>
  )
}
