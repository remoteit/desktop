import React from 'react'
import { useTranslation } from 'react-i18next'
import { Dispatch } from '../store'
import { Stack, List, ListSubheader, Paper } from '@mui/material'
import { InlineTextFieldSetting } from './InlineTextFieldSetting'
import { ResellerLogo } from './ResellerLogo'
import { useDispatch, useSelector } from 'react-redux'
import { lightColors, darkColors, radius } from '../styling'
import { selectActiveAccountId } from '../selectors/accounts'

export const ResellerSettings: React.FC<{ reseller?: IReseller | null }> = ({ reseller }) => {
  const { t } = useTranslation()
  const dispatch = useDispatch<Dispatch>()
  const accountId = useSelector(selectActiveAccountId)

  if (!reseller) return null

  return (
    <List>
      <ListSubheader>{t('resellerSettings.reseller', 'Reseller')}</ListSubheader>
      <InlineTextFieldSetting
        icon="at"
        value={reseller.logoUrl}
        label={t('resellerSettings.logoUrl', 'Logo URL')}
        resetValue={reseller.logoUrl}
        onSave={value => dispatch.organization.setReseller({ logoUrl: value.toString(), accountId })}
      />
      {reseller.logoUrl && (
        <Stack
          marginLeft={9}
          marginRight={4}
          marginY={2}
          maxWidth={600}
          alignItems="center"
          flexDirection="row"
          overflow="hidden"
          borderRadius={radius.lg + 'px'}
        >
          <Paper
            elevation={0}
            square
            sx={{ bgcolor: lightColors.grayLighter, flexGrow: 1, textAlign: 'center', lineHeight: 0 }}
          >
            <ResellerLogo reseller={reseller} />
          </Paper>
          <Paper
            elevation={0}
            square
            sx={{ bgcolor: darkColors.grayLighter, flexGrow: 1, textAlign: 'center', lineHeight: 0 }}
          >
            <ResellerLogo reseller={reseller} />
          </Paper>
        </Stack>
      )}
    </List>
  )
}
