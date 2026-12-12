import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useHistory } from 'react-router-dom'
import { Box, Button } from '@mui/material'
import { useDeviceCarries } from '../hooks/useDeviceCarries'
import { ListItemSetting } from './ListItemSetting'
import { AddToLocationDialog } from './AddToLocationDialog'
import { StateWord } from './DeviceSettingRow'

// Whether the device serves a location — opened on its Location tab —, or, for whoever manages it, adding it to one.
export const DeviceSharesConnection: React.FC<{ device: IDevice }> = ({ device }) => {
  const { t } = useTranslation()
  const history = useHistory()
  const carries = useDeviceCarries(device)
  const [adding, setAdding] = useState(false)
  const manage = device.permissions.includes('MANAGE') && !device.shared
  const tab = `/devices/${device.id}/location`

  if (carries === undefined || device.virtual) return null

  if (carries)
    return (
      <ListItemSetting
        icon="door-open"
        label={t('deviceShares.label', 'Shares its connection')}
        subLabel={t('deviceShares.memberNote', 'This device serves a location.')}
        secondaryContent={<StateWord on />}
        secondaryContentWidth="130px"
        button={t('deviceShares.open', 'Open')}
        onButtonClick={() => history.push(tab)}
      />
    )

  return (
    <>
      <ListItemSetting
        icon="door-open"
        label={t('deviceShares.label', 'Shares its connection')}
        subLabel={
          <>
            {t('deviceShares.offNote', 'Other devices could send traffic out through this one.')}
            {manage && (
              <Box component="span" sx={{ display: 'flex', flexWrap: 'wrap', marginTop: 0.5, marginLeft: -1 }}>
                <Button size="small" onClick={() => setAdding(true)} data-add-to-location>
                  {t('deviceShares.add', 'Add to a location')}
                </Button>
              </Box>
            )}
          </>
        }
        secondaryContent={<StateWord on={false} />}
        secondaryContentWidth="60px"
      />
      {adding && device.owner && (
        <AddToLocationDialog
          device={{ id: device.id, name: device.name, ownerId: device.owner.id }}
          onClose={() => setAdding(false)}
          onDone={(_member, _location, warning) => {
            setAdding(false)
            // A role asked for and refused is said on the tab.
            history.push(tab, warning ? { warning } : undefined)
          }}
        />
      )}
    </>
  )
}
