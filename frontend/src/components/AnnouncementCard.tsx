import React, { useEffect, useState, useRef } from 'react'
import { useDispatch } from 'react-redux'
import { useTranslation } from 'react-i18next'
import { Dispatch } from '../store'
import { dateDefaults } from './Duration/Duration'
import { publishedAt } from '../helpers/noticeHelper'
import { IconButton } from '../buttons/IconButton'
import { Box, Tooltip, Card, CardContent, CardMedia, CardHeader, CardActions, Button, Typography } from '@mui/material'

export const AnnouncementCard: React.FC<{
  data: IAnnouncement
  scrollPosition?: number
  hideMarkReadAction?: boolean
  onClose?: () => void
}> = ({ data, scrollPosition, hideMarkReadAction, onClose }) => {
  const { t } = useTranslation()
  const types = {
    GENERIC: t('announcementCard.typeGeneric', 'Notice'),
    SYSTEM: t('announcementCard.typeSystem', 'System Update'),
    RELEASE: t('announcementCard.typeRelease', 'Release Note'),
    SECURITY: t('announcementCard.typeSecurity', 'Security Notice'),
    COMMUNICATION: t('announcementCard.typeCommunication', 'Announcement'),
  }
  const { announcements } = useDispatch<Dispatch>()
  const [read, setRead] = useState<boolean>(false)
  const cardRef = useRef<HTMLDivElement>(null)

  const unread = !(data.read && data.read < new Date())
  const published = publishedAt(data)?.toLocaleString(navigator.language, dateDefaults)

  const handleRead = () => {
    setRead(true)
    announcements.read(data.id)
    console.log('READ', data.title)
  }

  useEffect(() => {
    const top = cardRef.current?.offsetTop || 0
    const height = cardRef.current?.offsetHeight || 0
    if (!read && scrollPosition && scrollPosition > top + height) handleRead()
  }, [data.read, scrollPosition])

  if (!data) return null

  return (
    <Card
      ref={cardRef}
      sx={theme => ({
        width: 500,
        overflow: 'hidden',
        marginTop: 2.25,
        marginLeft: 1.5,
        marginRight: 1.5,
        backgroundColor: theme.palette.grayLightest.main,
        [theme.breakpoints.down('sm')]: { marginLeft: 0, marginRight: 0, width: '100%' },
      })}
      elevation={unread ? 3 : 1}
    >
      <CardHeader
        sx={theme => ({
          transition: 'background-color 1s',
          backgroundColor: unread ? theme.palette.primary.main : theme.palette.grayDarker.main,
          '& .MuiCardHeader-action': onClose ? { alignSelf: 'center', marginTop: 0, marginBottom: 0 } : undefined,
        })}
        title={types[data.type] || types.GENERIC}
        action={
          <Box sx={{ display: 'flex', alignItems: 'center' }}>
            {published}
            {onClose && (
              <IconButton
                name="times"
                size="md"
                color="white"
                buttonBaseSize="small"
                title={t('common.close', 'Close')}
                onClick={onClose}
                sx={{ marginLeft: 1, marginRight: -0.625 }}
              />
            )}
          </Box>
        }
      />
      {data.image && (
        <CardMedia
          sx={theme => ({
            height: 150,
            backgroundColor: theme.palette.primaryLight.main,
            [theme.breakpoints.down('sm')]: { height: 100 },
          })}
          image={data.image}
          title={data.title}
        />
      )}
      <CardContent>
        <Typography variant="h1" gutterBottom>
          {data.title}
          {unread && !hideMarkReadAction && (
            <Tooltip title={t('announcementCard.markRead', 'Mark read')}>
              <Button onClick={handleRead} variant="contained" size="small" color="primary" sx={{ float: 'right' }}>
                {t('announcementCard.new', 'NEW')}
              </Button>
            </Tooltip>
          )}
        </Typography>
        {typeof data.body === 'string' ? (
          <Typography variant="body2" color="textSecondary" dangerouslySetInnerHTML={{ __html: data.body }} />
        ) : (
          <Typography variant="body2" color="textSecondary">
            {data.body}
          </Typography>
        )}
      </CardContent>
      {(data.link || onClose) && (
        <CardActions sx={{ paddingX: 2 }}>
          {data.link && (
            <Button color="primary" href={data.link} size="small" target="_blank">
              {t('announcementCard.learnMore', 'Learn more')}
            </Button>
          )}
          {onClose && (
            <Button onClick={onClose} variant="contained" color="primary" size="small">
              {t('announcementCard.gotIt', 'Got it')}
            </Button>
          )}
        </CardActions>
      )}
    </Card>
  )
}

