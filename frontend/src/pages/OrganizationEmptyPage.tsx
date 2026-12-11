import React from 'react'
import { useTranslation } from 'react-i18next'
import { Redirect } from 'react-router-dom'
import { useHistory } from 'react-router-dom'
import { Dispatch, State } from '../store'
import { selectOrganization } from '../selectors/organizations'
import { Box, TextField, Typography, Button } from '@mui/material'
import { useSelector, useDispatch } from 'react-redux'
import { spacing } from '../styling'
import { Gutters } from '../components/Gutters'
import { Body } from '../components/Body'
import { selectActiveAccountId } from '../selectors/accounts'

export const OrganizationEmptyPage: React.FC = () => {
  const { t } = useTranslation()
  const username = useSelector((state: State) => (state.auth.user?.email || '').split('@')[0])
  const userId = useSelector((state: State) => state.auth.user?.id)
  const hasOrganization = useSelector((state: State) => selectOrganization(state)?.id && state.organization.initialized)
  const [name, setName] = React.useState<string>(`${username}'s org`)
  const history = useHistory()
  const dispatch = useDispatch<Dispatch>()
  const accountId = useSelector(selectActiveAccountId)

  if (hasOrganization) return <Redirect to={{ pathname: '/organization', state: { isRedirect: true } }} />

  // An organization is created only as the person's own account. Another account selected here is one whose details
  // are missing (locked, or not read yet): it is an organization already, and Create would rename it.
  if (accountId !== userId)
    return (
      <Body center>
        <Typography variant="body2" align="center" color="textSecondary">
          {t('organizationEmptyPage.unread', 'This organization could not be read.')}
        </Typography>
      </Body>
    )

  return (
    <Body center>
      <Typography variant="body2" align="center" color="textSecondary">
        {t('organizationEmptyPage.createOrgLine1', 'Create an organization to')} <br />
        {t('organizationEmptyPage.createOrgLine2', 'automatically share devices to your members.')}
      </Typography>
      <Gutters bottom="xxl">
        <Box
          component="form"
          sx={{
            display: 'flex',
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'center',
            width: '100%',
            '& .MuiTextField-root': { width: 260, margin: `${spacing.xs}px` },
          }}
          onSubmit={async event => {
            event.preventDefault()
            await dispatch.organization.setOrganization({ name, accountId })
            history.push('/organization')
          }}
        >
          <TextField
            autoFocus
            label={t('organizationEmptyPage.name', 'Name')}
            variant="filled"
            value={name}
            placeholder={name}
            onChange={event => setName(event.target.value.toString())}
          />
          <Button variant="contained" color="primary" type="submit" size="large">
            {t('organizationEmptyPage.create', 'Create')}
          </Button>
        </Box>
      </Gutters>
    </Body>
  )
}
