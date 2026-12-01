import React from 'react'
import { LANGUAGES } from '../constants'
import { SUPPORTED_LANGUAGES } from '../i18n'
import { Dispatch, State } from '../store'
import { isPersonal } from '../models/plans'
import { Typography, List } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { useSelector, useDispatch, shallowEqual } from 'react-redux'
import { DeleteAccountSection } from '../components/DeleteAccountSection'
import { SelectSetting } from '../components/SelectSetting'
import { FormDisplay } from '../components/FormDisplay'
import { Timestamp } from '../components/Timestamp'
import { Container } from '../components/Container'
import { Gutters } from '../components/Gutters'
import { ProfilePicture } from '../components/ProfilePicture'
import { Title } from '../components/Title'
import { Icon } from '../components/Icon'
import { spacing } from '../styling'
import { getTimeZone } from '../helpers/dateHelper'

// Older WebViews lack Intl.supportedValuesOf; the device's own zone is then the only choice offered.
const supportedZones: string[] = Intl.supportedValuesOf?.('timeZone') ?? []

const timeZones = (current: string | null): ISelect[] =>
  // V8's supportedValuesOf leaves out UTC
  [...new Set([...supportedZones, 'UTC', getTimeZone(), current ?? ''])]
    .filter(Boolean)
    .sort()
    .map(zone => ({ key: zone, name: zone.replace(/_/g, ' ') }))

export const ProfilePage: React.FC = () => {
  const { paidPlan, user, deleteAccount } = useSelector(
    (state: State) => ({
      user: state.user,
      paidPlan: !isPersonal(state),
      deleteAccount: state.ui.deleteAccount,
    }),
    shallowEqual
  )
  const dispatch = useDispatch<Dispatch>()
  const { t } = useTranslation()
  const zones = React.useMemo(() => timeZones(user?.timezone ?? null), [user?.timezone])

  if (!user) return null

  return (
    <Container
      gutterBottom
      header={
        <>
          <Typography variant="h1">
            <Title>{t('settings.profile', 'Profile')}</Title>
          </Typography>
        </>
      }
    >
      <Gutters
        top="xl"
        sx={{
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          maxWidth: 500,
          '& .MuiAvatar-root': { marginRight: `${spacing.xl}px` },
        }}
      >
        <ProfilePicture email={user.email} />
      </Gutters>
      <List>
        <FormDisplay icon={<Icon name="at" />} label={t('settings.email', 'Email')} displayValue={user.email} displayOnly />
        <FormDisplay
          icon={<Icon name="calendar-star" />}
          label={t('settings.memberSince', 'Member since')}
          displayValue={<Timestamp date={user.created} />}
          displayOnly
        />
        <SelectSetting
          icon="language"
          label={t('options.language.label', 'Language')}
          value={user?.attributes?.language || 'system'}
          values={[
            { key: 'system', name: t('options.language.system', 'Same as system') },
            ...SUPPORTED_LANGUAGES.map(l => ({ key: l.value, name: l.label })),
          ]}
          onChange={value => dispatch.user.setAppLanguage(value)}
        />
        <SelectSetting
          icon="envelope"
          label={t('settings.emailLanguage', 'Email Language')}
          value={user?.language}
          values={[
            { key: 'en', name: LANGUAGES.en },
            { key: 'ja', name: LANGUAGES.ja },
          ]}
          onChange={value => dispatch.user.changeLanguage(value)}
        />
        <SelectSetting
          icon="clock"
          label={t('settings.timeZone', 'Time zone')}
          value={user.timezone ?? ''}
          values={zones}
          onChange={timezone => dispatch.user.setTimezone(timezone)}
        />
      </List>
      <Typography variant="subtitle1">{t('settings.accountDeletion', 'Account deletion')}</Typography>
      <DeleteAccountSection user={user} paidPlan={paidPlan} deleteAccount={deleteAccount} />
    </Container>
  )
}

