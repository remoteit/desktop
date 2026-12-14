import React from 'react'
import { useTranslation } from 'react-i18next'
import { List, ListItem, ListItemIcon, ListItemText } from '@mui/material'
import { ExitFlowList } from '../components/ExitFlowList'
import { DeviceSection } from '../components/DeviceSection'
import { useDeviceSessions } from '../hooks/useDeviceSessions'
import { LOOK_BACK_DAYS } from '../services/exitFlows'

/* A device's connections through exits (graphql exitFlows): to whoever manages it, every one it made or carried as a
   location's member; to anyone else, their own. Only exits whose location keeps a flow log have any. */
export const DeviceExitFlows: React.FC<{ device: IDevice }> = ({ device }) => {
  const { t } = useTranslation()
  const served = useDeviceSessions() && !device.virtual
  if (!served) return null
  const manage = device.permissions.includes('MANAGE')

  return (
    <DeviceSection id="flows" title={t('exitFlows.heading', 'Connections through exits')} list={false}>
      <List disablePadding>
        <ListItem>
          <ListItemIcon />
          <ListItemText
            secondary={
              manage
                ? t(
                    'exitFlows.managerNoteAny',
                    'Every connection through an exit from or by this device, last {{days}} days.',
                    {
                      days: LOOK_BACK_DAYS,
                    }
                  )
                : t(
                    'exitFlows.ownNoteAny',
                    'Your own connections from this device through an exit, last {{days}} days.',
                    {
                      days: LOOK_BACK_DAYS,
                    }
                  )
            }
          />
        </ListItem>
      </List>
      <ExitFlowList scope={{ deviceId: device.id }} carrier={device.id} />
    </DeviceSection>
  )
}
