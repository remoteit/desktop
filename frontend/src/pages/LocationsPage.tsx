import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Box, Chip, List, ListItem, ListItemText, ListSubheader, Typography } from '@mui/material'
import { UNSUPPORTED } from '../services/graphQLDaemon'
import { Location, graphQLOfferedLocations } from '../services/graphQLLocations'
import { AccountProxyBase } from '../services/graphQLProxy'
import { carrying, exitCarried, locationLine, tagged } from '../helpers/locationWords'
import { baseStateLine } from '../helpers/proxyBaseHelper'
import { useAccountLocations, useAccountProxyBase } from '../hooks/useAccountLocations'
import { useDisabledDevicesAccess } from '../hooks/useDeviceDisable'
import { useAccountAdmin } from '../hooks/useAccountAdmin'
import { ListItemLocation } from '../components/ListItemLocation'
import { LoadingMessage } from '../components/LoadingMessage'
import { Container } from '../components/Container'
import { Gutters } from '../components/Gutters'
import { Notice } from '../components/Notice'
import { NetworkSectionIntro } from '../components/NetworkSectionIntro'
import { Tags } from '../components/Tags'
import { Icon } from '../components/Icon'
import { followLocations } from '../services/locationChanges'

/* Locations: the account's own first, each with its roles, how many devices serve it and its place; those shared with
   it; then Remote.It's offered to it, badged. Each opens on its page (pages/LocationPage.tsx). Last, for an admin of
   the account, the paid add-on that names its proxy servers' public addresses under a domain it owns. */
export const LocationsPage: React.FC = () => {
  const { t } = useTranslation()
  const manage = useDisabledDevicesAccess()
  const admin = useAccountAdmin()
  const { value: locations } = useAccountLocations()
  const [offered, setOffered] = useState<Location[]>([])
  const [tagFilter, setTagFilter] = useState<ITag>()

  // Remote.It's, offered by plan: among the locations offered to you.
  // Read again on every change to locations (services/locationChanges), as the account's list is.
  useEffect(() => {
    let live = true
    const read = () =>
      graphQLOfferedLocations().then(
        offered => live && setOffered(Array.isArray(offered) ? offered.filter(each => each.remoteit) : [])
      )
    read()
    const stop = followLocations(read)
    return () => {
      live = false
      stop()
    }
  }, [])

  const read = locations && typeof locations === 'object' ? locations : undefined
  const own = read?.own ?? []
  const shown = tagFilter ? own.filter(location => tagged(location, tagFilter)) : own
  const listed = new Set([...own, ...(read?.shared ?? [])].map(location => location.id))
  const remoteit = offered.filter(location => !listed.has(location.id))

  return (
    <Container
      gutterBottom
      bodyProps={{ verticalOverflow: true }}
      header={
        <NetworkSectionIntro
          intro={t(
            'locations.intro',
            'A location is a group of your devices that sends traffic out as an exit, or serves public addresses.'
          )}
          action={manage ? t('locations.create', 'Create location') : undefined}
          to="/locations/new"
        />
      }
    >
      {locations === undefined ? (
        <LoadingMessage />
      ) : locations === UNSUPPORTED ? (
        <Notice gutterTop>{t('locations.unsupported', 'Locations aren’t available on this server.')}</Notice>
      ) : locations === 'ERROR' || !read ? (
        <Notice severity="error" gutterTop>
          {t('locations.failed', 'Couldn’t load your locations. Try again.')}
        </Notice>
      ) : (
        <>
          <List data-own>
            <ListSubheader>{t('locations.own', 'Your locations')}</ListSubheader>
            {tagFilter && (
              <ListItem data-tag-filter={tagFilter.name}>
                <ListItemText
                  primary={t('locations.tagFilter', 'Locations tagged')}
                  secondary={
                    !shown.length ? t('locations.tagFilterNone', 'None of your locations has this tag.') : undefined
                  }
                />
                <Tags tags={[tagFilter]} onDelete={() => setTagFilter(undefined)} />
              </ListItem>
            )}
            {shown.map(location => (
              <LocationRow key={location.id} location={location} data-location={location.id}>
                {!!location.tags.length && (
                  <Box display="flex" gap={0.5} onClick={event => event.stopPropagation()}>
                    <Tags tags={location.tags} max={location.tags.length} onClick={tag => setTagFilter(tag)} />
                  </Box>
                )}
              </LocationRow>
            ))}
            {!own.length && (
              <Gutters top="xs" bottom="sm">
                <Typography variant="body2" color="textSecondary" data-empty>
                  {t(
                    'locations.none',
                    'No locations yet. Create one to send traffic out through your devices, or to serve public addresses.'
                  )}
                </Typography>
              </Gutters>
            )}
          </List>
          {!!read.shared.length && (
            <List data-shared>
              <ListSubheader>{t('locations.shared', 'Shared with you')}</ListSubheader>
              {read.shared.map(location => (
                <LocationRow key={location.id} location={location} data-location={location.id} />
              ))}
            </List>
          )}
          {!!remoteit.length && (
            <List data-remoteit>
              <ListSubheader>{t('locations.remoteit', 'Remote.It')}</ListSubheader>
              {remoteit.map(location => (
                <LocationRow key={location.id} location={location} data-location={location.id} />
              ))}
            </List>
          )}
          {admin && <AccountBaseEntry />}
        </>
      )}
    </Container>
  )
}

// One location's row: its name with its badges, and its line.
export const LocationRow: React.FC<{
  location: Location
  children?: React.ReactNode
  'data-location'?: string
}> = ({ location, children, ...props }) => {
  const { t } = useTranslation()
  return (
    <ListItemLocation
      data-location={props['data-location']}
      to={`/locations/${location.id}`}
      match={`/locations/${location.id}`}
      sx={{ '& .MuiListItemText-secondary': { overflowWrap: 'anywhere' } }}
      icon={
        <Icon
          name={location.remoteit ? 'globe' : 'location-dot'}
          size="md"
          color={location.remoteit || carrying(location) || ready(location) ? 'primary' : 'grayDark'}
          fixedWidth
        />
      }
      title={<LocationTitle location={location} />}
      subtitle={locationLine(t, location)}
    >
      {children}
    </ListItemLocation>
  )
}

// Its exit carried by some device: devices routing through it go out there.
const ready = (location: Location) => exitCarried(location.exit)

// Its name, then Local network where its proxy server is reached only there, and the Remote.It badge.
export const LocationTitle: React.FC<{ location: Pick<Location, 'name' | 'proxy' | 'remoteit'> }> = ({ location }) => {
  const { t } = useTranslation()
  return (
    <>
      {location.name}
      {location.proxy?.local && (
        <Typography component="span" variant="caption" color="textSecondary" marginLeft={1} data-local>
          {t('locations.local', 'Local network')}
        </Typography>
      )}
      {location.remoteit && <RemoteitBadge />}
    </>
  )
}

export const RemoteitBadge: React.FC = () => (
  <Chip label="Remote.It" size="small" variant="outlined" sx={{ marginLeft: 1, height: 18 }} data-remoteit-badge />
)

const AccountBaseEntry: React.FC = () => {
  const { t } = useTranslation()
  const { value: base } = useAccountProxyBase()
  if (base === undefined || base === 'ERROR' || base === UNSUPPORTED) return null
  return (
    <List data-proxy-base={base?.state ?? 'none'}>
      <ListSubheader>{t('locations.ownDomain', 'Your own domain')}</ListSubheader>
      <ListItemLocation
        to="/locations/base"
        match="/locations/base"
        icon={<Icon name="sitemap" size="md" color={baseColor(base)} fixedWidth />}
        title={base?.base ?? t('locations.ownDomainNone', 'Not set up')}
        subtitle={
          base
            ? baseStateLine(t, base)
            : t('locations.ownDomainLine', 'A paid add-on that puts your public addresses under a domain you own.')
        }
      />
    </List>
  )
}

const baseColor = (base: AccountProxyBase | null) =>
  !base ? 'grayDark' : base.state === 'active' ? 'primary' : base.state === 'broken' ? 'danger' : 'warning'
