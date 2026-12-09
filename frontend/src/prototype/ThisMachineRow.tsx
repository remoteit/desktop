import React from 'react'
import { Box, Typography } from '@mui/material'
import { useHistory } from 'react-router-dom'
import { DeviceListContext } from '../services/Context'
import { DeviceListItem } from '../components/DeviceListItem'
import { GridListItem } from '../components/GridListItem'
import { ColorChip } from '../components/ColorChip'
import { Icon } from '../components/Icon'
import { Attribute } from '../components/Attributes'
import { useThisMachine } from './thisDeviceOption'

const ENGINE: { [engine: string]: [string, string] } = {
  online: ['Online', 'success'],
  starting: ['Starting', 'warning'],
  offline: ['Offline', 'danger'],
  signedOut: ['Signed out', 'warning'],
  stopped: ['Stopped', 'grayLight'],
}

export const ThisMachineChip: React.FC<{ kind: string }> = ({ kind }) => (
  <ColorChip label={`This ${kind}`} size="small" color="primary" variant="contained" sx={{ marginLeft: 1 }} />
)

export const ThisMachineRow: React.FC<{
  attributes: Attribute[]
  required: Attribute
  connections: { [deviceID: string]: IConnection[] }
  mobile: boolean
}> = ({ attributes, required, connections, mobile }) => {
  const history = useHistory()
  const machine = useThisMachine()
  if (machine.option === 'A' || !machine.device || !machine.status) return null
  const { account, kind, status, option } = machine
  const to = option === 'B' && account ? `/devices/${account.id}` : '/this-device'

  if (account)
    return (
      <DeviceListContext.Provider value={{ device: account, connections: connections[account.id], required, attributes }}>
        <Box data-pinned sx={{ '& .MuiListItemButton-root': { borderBottom: 1, borderColor: 'grayLighter.main' } }}>
          <DeviceListItem mobile={mobile} onClick={() => history.push(to)} pinnedLabel={<ThisMachineChip kind={kind} />} />
        </Box>
      </DeviceListContext.Provider>
    )

  const [word, color] = ENGINE[status.engine] ?? ['Unknown', 'grayLight']
  return (
    <GridListItem
      data-pinned
      mobile={mobile}
      onClick={() => history.push(to)}
      sx={{ borderBottom: 1, borderColor: 'grayLighter.main' }}
      icon={<Icon name="laptop" size="md" color="grayDarker" fixedWidth />}
      required={
        <Box display="inline-flex" alignItems="center" minWidth={0} sx={{ verticalAlign: "middle" }}>
          <Typography variant="body2" noWrap>
            {status.device?.name || `This ${kind}`}
          </Typography>
          {status.device && <ThisMachineChip kind={kind} />}
        </Box>
      }
      disableGutters
    >
      {attributes.map((attribute, index) => (
        <Box key={attribute.id}>
          {index === 0 && (
            <Typography variant="caption" component="span" display="flex" alignItems="center" gap={0.75}>
              <Icon name="circle" type="solid" size="xxs" color={color} />
              {word}
            </Typography>
          )}
          {index === attributes.length - 1 && (
            <Typography variant="caption" color="textSecondary" component="span" noWrap>
              {status.device ? 'Not in this account' : 'Not set up'}
            </Typography>
          )}
        </Box>
      ))}
    </GridListItem>
  )
}
