import React from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch, useSelector } from 'react-redux'
import {
  Box,
  Menu,
  MenuItem,
  ListItemText,
  ListSubheader,
  Typography,
  IconButton as MuiIconButton,
} from '@mui/material'
import { Dispatch, State } from '../../store'
import { selectTurnActive } from '../../models/chat'
import { IconButton } from '../../buttons/IconButton'
import { Icon } from '../Icon'
import { fontSizes, spacing } from '../../styling'
import { GuideBubble } from '../GuideBubble'
import { isChatPopout, chatPopoutSupported } from '../../services/chatPopout'
import { ConversationSummary } from '../../services/agent'
import browser from '../../services/browser'
import { useConversationList, DeleteConversation, RemoveConversationButton, removeOnHover } from './Conversations'
import { CHAT_GUIDE_DATE } from '../../constants'
import { useResizeMeasure } from '../../hooks/useResizeMeasure'

/* Control row shared by the docked panel and the popout window — the conversation's
   name sits at the left and doubles as the history picker; window-specific actions
   render as children on the right in each caller's order. The row mirrors the app Header's box exactly — same
   height, same top margin, centered — so the two icon rows share a baseline across the
   divider. The name is the only thing allowed to shrink: it takes the slack and yields
   it back, so the action icons never compress. */
export const ChatHeader: React.FC<{ start?: React.ReactNode; children?: React.ReactNode }> = ({ start, children }) => {
  const { t } = useTranslation()
  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        height: 45,
        maxHeight: 45,
        flexShrink: 0,
        // The app Header pads 2.25, so a leading icon lines up with the page's own beneath it
        paddingLeft: start ? 2.25 : 2.5,
        paddingRight: 2.5,
        marginTop: 1.5,
      }}
    >
      {start}
      <Box sx={{ flexGrow: 1, minWidth: 0, display: 'flex', alignItems: 'center', marginLeft: 0.25 }}>
        {/* Step 3. The wrapper sx keeps the shrink chain intact — without minWidth: 0 the
            inserted div would refuse to shrink and the name would stop truncating. */}
        <GuideBubble
          guide="chatHistory"
          added={CHAT_GUIDE_DATE}
          placement="bottom"
          queueAfter="chatCompose"
          hide={isChatPopout}
          sx={{ minWidth: 0, display: 'flex' }}
          instructions={
            <>
              <Typography variant="h3" gutterBottom>
                <b>{t('chat.guideHistoryTitle', 'Your conversations')}</b>
              </Typography>
              <Typography variant="body2" gutterBottom>
                {t('chat.guideHistoryBody', 'Chats are saved. Switch between them, or start a new one, from here.')}
              </Typography>
            </>
          }
        >
          <HistoryButton />
        </GuideBubble>
      </Box>
      <Box sx={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>{children}</Box>
    </Box>
  )
}

export const NewChatButton: React.FC = () => {
  const { t } = useTranslation()
  const dispatch = useDispatch<Dispatch>()
  return (
    <IconButton icon="plus" title={t('chat.newChat', 'New Chat')} onClick={() => dispatch.chat.newConversation()} />
  )
}

export const PopOutButton: React.FC = () => {
  const { t } = useTranslation()
  const dispatch = useDispatch<Dispatch>()
  const mobile = useSelector((state: State) => state.ui.layout.mobile)
  // Popping out hands the conversation to a second window and stop()s this one. While a turn is
  // still streaming or an approval card is pending, the handoff can't carry/resume it — the popup
  // couldn't action the approval and the server-side turn would strand — so block it until idle.
  const turnActive = useSelector(selectTurnActive)
  if (browser.isMobile || mobile || !chatPopoutSupported) return null
  return (
    <IconButton
      icon="arrow-up-right-from-square"
      title={t('chat.popOut', 'Pop out')}
      disabled={turnActive}
      onClick={() => dispatch.chat.popOut()}
    />
  )
}

/* History picker: the conversation's NAME is the control — the header carries no
   separate title, so the thing you read is the thing you click. Opens the server-side
   list (D11), newest first; selecting one loads its transcript and the trash affordance
   deletes it for real. */
export const HistoryButton: React.FC = () => {
  const { t } = useTranslation()
  const dispatch = useDispatch<Dispatch>()
  const labelRef = React.useRef<HTMLSpanElement>(null)
  const [cropped, setCropped] = React.useState(false)
  const { items, currentId, currentTitle } = useConversationList()
  const [anchorEl, setAnchorEl] = React.useState<Element | null>(null)
  /* The row to delete, held while the dialog is up. The Confirm lives OUTSIDE the
     Menu: a dialog rendered inside it would unmount the moment the menu closed, and
     its backdrop reads as an outside click to the menu. So the X closes the menu and
     hands the conversation over here. */
  const [deleting, setDeleting] = React.useState<ConversationSummary | null>(null)

  const open = (e: React.MouseEvent) => {
    dispatch.chat.loadConversations() // freshen on open
    setAnchorEl(e.currentTarget)
  }
  const close = () => setAnchorEl(null)

  const label = currentTitle || t('chat.newSession', 'New chat')

  /* Fade the trailing edge only while the name is ACTUALLY cut off — an unconditional
     mask would dissolve the last characters of a name that fits. Observed rather than
     measured once, so dragging the panel narrower re-evaluates it. */
  useResizeMeasure(labelRef, element => setCropped(element.scrollWidth > element.clientWidth + 1), [label])

  const fade = 'linear-gradient(90deg, #000 calc(100% - 20px), transparent)'

  return (
    <>
      <MuiIconButton
        onClick={open}
        title={t('chat.history', 'History')}
        sx={{
          minWidth: 0,
          maxWidth: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: 0.5,
          color: 'grayDarker.main',
        }}
      >
        <Box
          ref={labelRef}
          component="span"
          sx={{
            minWidth: 0,
            overflow: 'hidden',
            whiteSpace: 'nowrap',
            fontSize: fontSizes.base,
            ...(cropped ? { maskImage: fade, WebkitMaskImage: fade } : {}),
          }}
        >
          {label}
        </Box>
        <Box
          sx={{
            display: 'flex',
            transition: 'transform 150ms',
            transform: anchorEl ? 'rotate(180deg)' : 'none',
          }}
        >
          <Icon name="chevron-down" size="sm" />
        </Box>
      </MuiIconButton>
      <Menu
        anchorEl={anchorEl}
        open={Boolean(anchorEl)}
        onClose={close}
        /* Match the avatar menu: elevation 2 keeps the edge crisp — MUI's default 8
           is a wide diffuse blur that reads as soft. The list is transparent so the
           paper's white shows through, instead of the theme's grayLightest sitting
           as a second surface inside it. */
        elevation={2}
        sx={{ '& .MuiList-root': { backgroundColor: 'transparent' } }}
        slotProps={{
          paper: {
            sx: {
              maxHeight: 360,
              minWidth: 240,
              // Line the rows up with the subheader: the theme indents dense items
              // by margin 6 + padding 6 = 12, while ListSubheader sits at 18.
              // Two classes, to outrank the theme's own `.MuiMenu-list .MuiMenuItem-dense`
              '& .MuiMenuItem-root.MuiMenuItem-dense': { paddingLeft: `${spacing.sm}px` },
            },
          },
        }}
      >
        <ListSubheader disableGutters disableSticky>
          {t('chat.history', 'History')}
        </ListSubheader>
        {items.length === 0 && (
          <MenuItem disabled dense>
            <ListItemText primary={t('chat.historyEmpty', 'No past conversations')} />
          </MenuItem>
        )}
        {items.map(c => (
          <MenuItem
            key={c.id}
            dense
            selected={c.id === currentId}
            sx={removeOnHover}
            onClick={() => {
              dispatch.chat.openConversation(c.id)
              close()
            }}
          >
            <ListItemText
              primary={c.title || t('chat.untitled', 'New conversation')}
              primaryTypographyProps={{ noWrap: true, sx: { maxWidth: 240 } }}
            />
            <RemoveConversationButton
              sx={{ marginLeft: 1 }}
              onClick={() => {
                setDeleting(c)
                close()
              }}
            />
          </MenuItem>
        ))}
      </Menu>
      <DeleteConversation conversation={deleting} onClose={() => setDeleting(null)} />
    </>
  )
}
