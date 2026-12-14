import React from 'react'
import type { Location, LocationMember } from '../services/graphQLLocations'
import { MemberListItem } from './MemberListItem'

type Props = {
  member: LocationMember
  location: Pick<Location, 'id' | 'settings' | 'proxy' | 'exit' | 'manage'>
  onChanged?: (member: LocationMember | null) => void
}

/* One member on its location's page: its name, linked to the device, its state, what it serves and why not, its local
   network where the exit is on, and — for whoever manages the location — Pause, Resume, Stop now and Remove. onChanged
   gets the member after, or null once it left. */
export const CarrierRow: React.FC<Props> = ({ member, location, onChanged }) => (
  <MemberListItem
    member={member}
    place={location}
    title={member.device.name || member.device.id}
    to={`/devices/${member.device.id}`}
    manage={location.manage}
    onChanged={onChanged}
  />
)
