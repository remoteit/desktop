import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Box, Link, Typography } from '@mui/material'
import type { CandidateWhy } from '../helpers/memberWords'

// Why a device cannot be added to a location, or cannot serve one of its roles, with "How to allow it" where its machine
// forbids it. It is shown in a row that cannot be chosen (components/RunDevicePicker.tsx), which takes no pointer: the
// way to allow it does all the same.
export const CarrierWhy: React.FC<{ why: CandidateWhy }> = ({ why }) => {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <Box component="span" display="block" data-why>
      <Typography component="span" variant="caption" color="textSecondary">
        {why.reason}
      </Typography>
      {why.howTo && (
        <>
          {' '}
          <Link
            component="button"
            variant="caption"
            underline="always"
            sx={{ verticalAlign: 'baseline', pointerEvents: 'auto' }}
            onClick={(event: React.MouseEvent) => {
              event.stopPropagation()
              setOpen(!open)
            }}
            data-how-to
          >
            {t('member.howToAllow', 'How to allow it')}
          </Link>
          {open &&
            why.howTo.map(line => (
              <Typography
                key={line}
                component="span"
                display="block"
                variant="caption"
                color="textSecondary"
                sx={{
                  fontFamily: line.includes('remoteit-device') || line.includes('--cap-add') ? 'monospace' : undefined,
                  marginTop: 0.5,
                  wordBreak: 'break-word',
                }}
              >
                {line}
              </Typography>
            ))}
        </>
      )}
    </Box>
  )
}
