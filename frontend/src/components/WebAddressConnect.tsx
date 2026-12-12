import React from 'react'
import { useTranslation } from 'react-i18next'
import { Box } from '@mui/material'
import { useKnownWebAddress, useOpenWebAddress, useRecheck, useWebTarget } from '../hooks/useWebAddress'
import type { WebTarget } from '../services/webAddress'
import { ConnectRoute, ConnectRouteVariant } from './ConnectRoute'

/* A web service with no agent here to reach it: opened at its web address (services/webAddress), through remote.it's
   proxy, signed in — with what that means for who can read it. The counterpart of LocalSubnetConnect, which is shown
   instead when an agent here does reach it. The address, once there is one, is shown and copied as a connection's is. */
export const WebAddressConnect: React.FC<{
  service: IService
  variant?: ConnectRouteVariant
  onOpened?: () => void
}> = ({ service, variant = 'primary', onOpened }) => {
  const { t } = useTranslation()
  const { open, opening, failed } = useOpenWebAddress(service.id)
  const address = useKnownWebAddress(useWebTarget(service), true)

  return (
    <ConnectRoute
      variant={variant}
      icon="globe"
      label={
        variant === 'primary'
          ? t('connectRoute.openBrowser', 'Open in browser')
          : t('webAddress.optionLabel', 'Open at its web address')
      }
      how={
        variant === 'primary'
          ? t('webAddress.how', 'Through its web address. You sign in with Remote.It.')
          : t('webAddress.optionHow', 'Opens in a new tab, through Remote.It’s proxy. You sign in with Remote.It.')
      }
      address={address}
      copyTitle={t('connectRoute.copyAddress', 'Copy address')}
      onClick={async () => (await open()) === true && onOpened?.()}
      loading={opening}
      error={failed && <WebAddressFailed reason={failed.reason} />}
    />
  )
}

// A service that could not be checked for one (services/webAddress Unchecked): nothing is connected, and it is tried again.
export const WebAddressUnchecked: React.FC<{ target?: WebTarget; variant?: ConnectRouteVariant }> = ({
  target,
  variant = 'primary',
}) => {
  const { t } = useTranslation()
  const { checking, recheck } = useRecheck(target)
  return (
    <ConnectRoute
      variant={variant}
      icon="arrows-rotate"
      label={t('webAddress.retry', 'Try again')}
      how={
        <Box component="span" role="alert" sx={{ color: 'error.main' }}>
          {t('webAddress.uncheckedHow', 'Could not check how this service opens, so it was not connected.')}
        </Box>
      }
      onClick={recheck}
      loading={checking}
    />
  )
}

// What an address that did not open said: graphql's words, where it refused.
export const WebAddressFailed: React.FC<{ reason: string }> = ({ reason }) => {
  const { t } = useTranslation()
  return <>{reason || t('webAddress.failed', 'Couldn’t open the web address. Try again.')}</>
}
