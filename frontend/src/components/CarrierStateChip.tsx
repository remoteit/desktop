import React from 'react'
import { useTranslation } from 'react-i18next'
import { MemberOf, memberColor, memberState } from '../helpers/memberWords'
import { ColorChip } from './ColorChip'

// A member's state in its location, in a word or two.
export const CarrierStateChip: React.FC<{ member: MemberOf }> = ({ member }) => {
  const { t } = useTranslation()
  return <ColorChip size="small" label={memberState(t, member)} color={memberColor(member)} data-member-state />
}
