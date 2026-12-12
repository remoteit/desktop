import React from 'react'
import { useTranslation } from 'react-i18next'
import { Box, ListItem, ListItemIcon, ListItemText, Typography } from '@mui/material'
import type { LocationMember } from '../services/graphQLLocations'
import {
  MemberPlace,
  carrying,
  lanLine,
  machineLines,
  memberDetail,
  roleRefusalWhy,
  servesLine,
} from '../helpers/memberWords'
import { MemberActions } from './MemberActions'
import { CarrierStateChip } from './CarrierStateChip'
import { CarrierWhy } from './CarrierWhy'
import { Link } from './Link'
import { Icon } from './Icon'

type Props = {
  member: LocationMember
  place: MemberPlace
  title: React.ReactNode
  to?: string // where its title leads
  locationName?: string // for its actions' titles
  manage?: boolean // its actions offered, with onChanged
  // Where its local network is set, said beside it where it follows its location: from the device's page.
  lanSetOn?: string
  onChanged?: (member: LocationMember | null) => void
}

/* A device in the location it serves (graphql-api docs/LOCATIONS.md §1 rules 15–16): its one state there; the roles it
   serves now and, for each role on that it cannot, why — with how to allow it where its machine forbids it —; what its
   state means (what a joining one waits for, the checks it fails, what a paused one does); what its machine says of it
   (health, reach from the internet, a local proxy server's private address, its certificate, open connections, whether
   it is safe to stop); its local network where the exit is on; and, for whoever manages it, its actions. */
export const MemberListItem: React.FC<Props> = ({
  member,
  place,
  title,
  to,
  locationName,
  manage,
  lanSetOn,
  onChanged,
}) => {
  const { t } = useTranslation()
  const device = { id: member.device.id, name: member.device.name || member.device.id }
  const on = carrying(member)
  const lines = [servesLine(t, member), memberDetail(t, member, place), ...machineLines(t, member, place)].filter(
    Boolean
  )
  const lan = lanLine(t, member, place)
  const setOn = lanSetOn && !member.lanReason ? t('member.lanSetOn', 'Set on the location') : ''

  return (
    <ListItem data-member={member.device.id} alignItems="flex-start" sx={{ paddingY: 1 }}>
      <ListItemIcon sx={{ marginTop: 0.5 }}>
        <Icon name="map-marker-alt" size="md" color={on ? 'primary' : 'grayDark'} fixedWidth />
      </ListItemIcon>
      <ListItemText
        primary={
          <Box display="flex" alignItems="center" gap={1} flexWrap="wrap">
            {to ? (
              <Link to={to} color="inherit" noUnderline sx={{ padding: 0, '&:hover': { textDecoration: 'underline' } }}>
                {title}
              </Link>
            ) : (
              title
            )}
            <CarrierStateChip member={member} />
          </Box>
        }
        secondaryTypographyProps={{ component: 'div' }}
        secondary={
          <>
            {lines.map(line => (
              <Typography key={line} variant="caption" component="div" color="textSecondary">
                {line}
              </Typography>
            ))}
            {member.refusals.map(refusal => (
              <Box key={refusal.role} data-refusal={refusal.role}>
                <CarrierWhy why={roleRefusalWhy(t, refusal)} />
              </Box>
            ))}
            {lan && (
              <Typography
                variant="caption"
                component="div"
                color="textSecondary"
                data-lan={member.lan ? 'open' : 'closed'}
              >
                {lan}
                {setOn && lanSetOn && (
                  <>
                    {' · '}
                    <Link to={lanSetOn}>{setOn}</Link>
                  </>
                )}
              </Typography>
            )}
            {manage && onChanged && (
              <MemberActions
                device={device}
                member={member}
                manualActivation={place.settings.manualActivation}
                locationName={locationName}
                onDone={onChanged}
              />
            )}
          </>
        }
      />
    </ListItem>
  )
}
