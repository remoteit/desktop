import React, { useCallback, useEffect, useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { Box, Dialog, Grow } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { Dispatch, State } from '../store'
import { selectLatestAnnouncement, selectPresentableAnnouncement } from '../selectors/announcements'
import { AnnouncementCard } from './AnnouncementCard'
import { spacing } from '../styling'

const followsLink = (event: React.MouseEvent) => !!(event.target as Element).closest('a[href]')

export const AnnouncementDialog: React.FC = () => {
  const [presentedIds, setPresentedIds] = useState<string[]>([])
  const [activeId, setActiveId] = useState<string>()
  const [activeTest, setActiveTest] = useState(false)
  const [open, setOpen] = useState(false)
  const [lastPresentationTest, setLastPresentationTest] = useState<number>()
  const presentable = useSelector((state: State) => selectPresentableAnnouncement(state))
  const latestAnnouncement = useSelector((state: State) => selectLatestAnnouncement(state))
  const presentationTest = useSelector((state: State) => state.ui.announcementPresentationTest)
  const fetched = useSelector((state: State) => state.ui.announcementsFetched)
  const activeAnnouncement = useSelector((state: State) => state.announcements.all.find(a => a.id === activeId))
  const insets = useSelector((state: State) => state.ui.layout.insets)
  const { announcements } = useDispatch<Dispatch>()

  useEffect(() => {
    if (!presentationTest || presentationTest === lastPresentationTest || !latestAnnouncement) return

    setActiveId(latestAnnouncement.id)
    setActiveTest(true)
    setOpen(true)
    setLastPresentationTest(presentationTest)
    setPresentedIds(ids => (ids.includes(latestAnnouncement.id) ? ids : [...ids, latestAnnouncement.id]))
  }, [lastPresentationTest, latestAnnouncement?.id, presentationTest])

  useEffect(() => {
    // Until this session's fetch lands, the persisted list can be another account's on this browser.
    // Marking read can fail, which would reopen the same notice as soon as it closes.
    if (!fetched || !presentable || presentedIds.includes(presentable.id) || activeId) return

    setActiveId(presentable.id)
    setActiveTest(false)
    setOpen(true)
    setPresentedIds(ids => [...ids, presentable.id])
  }, [activeId, fetched, presentable?.id, presentedIds])

  const handleClose = useCallback(() => {
    if (!open || !activeAnnouncement) return

    setOpen(false)
    if (activeTest) return

    announcements.read(activeAnnouncement.id).catch(error => console.warn('Failed to mark announcement read', error))
  }, [activeAnnouncement, activeTest, announcements, open])

  // Clear the active announcement only after the exit transition finishes, so the card stays
  // mounted and animates out instead of disappearing instantly.
  const handleExited = useCallback(() => {
    setActiveId(undefined)
    setActiveTest(false)
  }, [])

  // Unmounting the Dialog skips onExited, so a notice that leaves the store would otherwise pin activeId.
  useEffect(() => {
    if (!activeId || activeAnnouncement) return

    setOpen(false)
    handleExited()
  }, [activeAnnouncement, activeId, handleExited])

  if (!activeAnnouncement) return null

  return (
    <Dialog
      fullScreen
      open={open}
      onClose={handleClose}
      TransitionComponent={Grow}
      TransitionProps={{ onExited: handleExited }}
      sx={{
        '& .MuiDialog-paper': { backgroundColor: 'transparent', boxShadow: 'none' },
        '& .MuiBackdrop-root': {
          backgroundColor: theme => alpha(theme.palette.darken.main, 0.2),
          backdropFilter: 'blur(10px)',
        },
      }}
    >
      <Box
        onClick={handleClose}
        sx={{
          minHeight: '100%',
          overflowY: 'auto',
          position: 'relative',
          backgroundColor: 'transparent',
          color: 'grayDarkest.main',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'flex-start',
          padding: { xs: 0, sm: `${spacing.max}px ${spacing.xxl}px ${spacing.xxl}px` },
        }}
      >
        <Box sx={{ minHeight: '100%', width: '100%', display: 'flex', justifyContent: 'center' }}>
          <Box
            onClick={event => {
              event.stopPropagation()
              if (followsLink(event)) handleClose()
            }}
            // auxclick also fires for the right button, which opens a menu instead of following the link.
            onAuxClick={event => {
              if (event.button === 1 && followsLink(event)) handleClose()
            }}
            sx={theme => ({
              [theme.breakpoints.down('sm')]: {
                width: '100%',
                display: 'flex',
                '& .MuiCard-root': {
                  flexGrow: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  marginTop: 0,
                  borderRadius: 0,
                  overflow: 'visible',
                },
                '& .MuiCardHeader-root': {
                  position: 'sticky',
                  top: 0,
                  zIndex: 1,
                  paddingTop: insets.top > 0 ? `${insets.top + spacing.sm + spacing.xs}px` : undefined,
                },
                '& .MuiCardContent-root': { flexGrow: 1 },
                '& .MuiCardActions-root': {
                  paddingBottom: insets.bottom > 0 ? `${insets.bottom + spacing.sm}px` : undefined,
                },
              },
            })}
          >
            <AnnouncementCard data={activeAnnouncement} hideMarkReadAction onClose={handleClose} />
          </Box>
        </Box>
      </Box>
    </Dialog>
  )
}
