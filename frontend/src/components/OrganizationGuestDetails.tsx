import React, { useEffect, useState, useSyncExternalStore } from 'react'
import { accountGeneration, subscribeForgettings } from '../models/accountScope'
import { useTranslation } from 'react-i18next'
import { getAllDevices } from '../selectors/devices'
import { selectNetworks } from '../selectors/networks'
import { useSelector, useDispatch } from 'react-redux'
import { LinearProgress, Typography, List, Box } from '@mui/material'
import { State, Dispatch } from '../store'
import { ListItemLocation } from './ListItemLocation'
import { TargetPlatform } from './TargetPlatform'
import { ShareDetails } from './ShareDetails'
import { Gutters } from './Gutters'
import { Icon } from './Icon'
import { selectActiveAccountId } from '../selectors/accounts'

type Props = {
  guest?: IGuest
  loaded?: boolean
}

export const OrganizationGuestDetails: React.FC<Props> = ({ guest, loaded }) => {
  const { t } = useTranslation()
  const dispatch = useDispatch<Dispatch>()
  const accountId = useSelector(selectActiveAccountId)
  // A read voided as the account is forgotten or let in never says it is loaded: read again.
  const generation = useSyncExternalStore(subscribeForgettings, () => accountGeneration(accountId))
  const [fetched, setFetched] = useState<boolean>(false)

  const networks = useSelector((state: State) => selectNetworks(state))
  const devices = useSelector((state: State) => getAllDevices(state)).filter(device =>
    guest?.deviceIds.includes(device.id)
  )

  useEffect(() => {
    setFetched(false)
    const missing = guest?.deviceIds.filter(id => !devices.find(device => device.id === id))
    if (missing?.length && !fetched) {
      ;(async () => {
        await dispatch.devices.fetchDevices({ ids: missing, hidden: true, accountId })
        setFetched(true)
      })()
    }
  }, [guest])

  useEffect(() => {
    if (!loaded) dispatch.organization.fetchGuests(accountId)
  }, [guest, loaded, generation])

  if (!loaded) return <LinearProgress color="info" sx={{ marginTop: 5, marginX: 5, width: 150, height: '1px' }} />

  if (!guest?.deviceIds.length && !guest?.networkIds.length) return null

  return (
    <>
      <Gutters top="xl">
        <Typography variant="h2">{t('organizationGuestDetails.guestAccess', 'Guest access')}</Typography>
      </Gutters>
      {!!guest?.deviceIds.length && (
        <>
          <Typography variant="subtitle1">{t('organizationGuestDetails.devices', 'Devices')}</Typography>
          <List>
            {guest?.deviceIds.map(id => {
              const device = devices.find(d => d.id === id)
              return (
                <ListItemLocation
                  dense
                  key={id}
                  to={`/devices/${id}/users/${guest?.id}`}
                  icon={
                    device ? (
                      <TargetPlatform id={device?.targetPlatform} size="md" />
                    ) : fetched ? (
                      <Icon name="exclamation-triangle" />
                    ) : (
                      <Icon name="spinner-third" spin />
                    )
                  }
                  title={
                    device ? (
                      device.name
                    ) : (
                      <Box sx={{ opacity: 0.4 }}>
                        {fetched
                          ? t('organizationGuestDetails.loadingFailed', { id, defaultValue: 'Loading failed ({{id}})' })
                          : t('organizationGuestDetails.loading', 'loading...')}
                      </Box>
                    )
                  }
                >
                  <ShareDetails user={guest} device={device} />
                </ListItemLocation>
              )
            })}
          </List>
        </>
      )}
      {!!guest?.networkIds.length && (
        <>
          <Typography variant="subtitle1">{t('organizationGuestDetails.networks', 'Networks')}</Typography>
          <List>
            {guest?.networkIds.map(id => {
              const network = networks.find(d => d.id === id)
              return (
                <ListItemLocation
                  key={id}
                  to={`/networks/${id}`}
                  icon={network ? <Icon name={network.icon} size="md" /> : <Icon name="spinner-third" spin />}
                  title={
                    network ? (
                      network.name
                    ) : (
                      <Box sx={{ opacity: 0.3 }}>{t('organizationGuestDetails.loading', 'loading...')}</Box>
                    )
                  }
                />
              )
            })}
          </List>
        </>
      )}
    </>
  )
}
