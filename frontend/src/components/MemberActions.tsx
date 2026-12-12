import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Box, Button } from '@mui/material'
import type { LocationMember } from '../services/graphQLLocations'
import { PlainAction, actionLabel, actionsFor } from '../helpers/memberWords'
import { MemberActionDialog } from './MemberActionDialog'

type Props = {
  device: { id: string; name: string }
  member: Pick<LocationMember, 'state' | 'joining'>
  manualActivation?: boolean // new members wait to be approved
  locationName?: string
  disabled?: boolean
  onDone: (member: LocationMember | null) => void
}

/* A member's actions in its location, those that apply in its state: Pause (drain), Resume or Approve (undrain), Stop now
   (retire) and Remove. Each goes through its dialog, which says what it would do first (components/MemberActionDialog). */
export const MemberActions: React.FC<Props> = ({
  device,
  member,
  manualActivation,
  locationName,
  disabled,
  onDone,
}) => {
  const { t } = useTranslation()
  const [chosen, setChosen] = useState<PlainAction>()

  return (
    <Box display="flex" flexWrap="wrap" marginTop={0.5} marginLeft={-2} data-member-actions>
      {actionsFor(member, manualActivation).map(action => (
        <Button
          key={action}
          size="small"
          color={action === 'STOP' || action === 'REMOVE' ? 'error' : 'primary'}
          disabled={disabled}
          data-action={action}
          onClick={event => {
            event.stopPropagation()
            setChosen(action)
          }}
        >
          {actionLabel(t, action)}
        </Button>
      ))}
      {chosen && (
        <MemberActionDialog
          open
          device={device}
          action={chosen}
          locationName={locationName}
          onClose={() => setChosen(undefined)}
          onDone={onDone}
        />
      )}
    </Box>
  )
}
