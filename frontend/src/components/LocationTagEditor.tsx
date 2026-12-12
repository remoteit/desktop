import React, { useEffect } from 'react'
import { Box } from '@mui/material'
import { useDispatch, useSelector } from 'react-redux'
import { Dispatch, State } from '../store'
import { selectTags } from '../selectors/tags'
import { canEditTags } from '../models/tags'
import type { Location } from '../services/graphQLLocations'
import { TagEditor } from './TagEditor'
import { Tags } from './Tags'

type Props = {
  location: Pick<Location, 'id' | 'tags' | 'owner'>
  disabled?: boolean
  onAdd: (tag: ITag) => void
  onRemove: (tag: ITag) => void
  onClick?: (tag: ITag) => void
}

/* One of the account's locations' tags, as a device's and a network's are shown and edited: a role scoped by tags
   reaches the location by them. Whoever manages a location tags it — with the account's tags; a new tag is made by the
   account's administrators alone, as everywhere else, so only they are offered to make one here. The account is the
   location's owner's, whichever account is active: a location opened from another (the admin pages) is still tagged
   with its own account's tags. */
export const LocationTagEditor: React.FC<Props> = ({ location, disabled, onAdd, onRemove, onClick }) => {
  const accountId = location.owner.id
  const tags = useSelector((state: State) => selectTags(state, accountId))
  const canCreate = useSelector((state: State) => canEditTags(state, accountId))
  const dispatch = useDispatch<Dispatch>()
  const read = useSelector((state: State) => !!state.tags.all[accountId])

  // The owner's tags, read once where no page has read them yet.
  useEffect(() => {
    if (!read) dispatch.tags.fetch(accountId)
  }, [accountId, read])
  const carried = location.tags ?? []

  return (
    <Box display="flex" flexWrap="wrap" alignItems="center" gap={0.5} marginTop={0.5} data-location-tags={location.id}>
      <Tags
        tags={carried}
        onDelete={disabled ? undefined : tag => onRemove(tag)}
        onClick={onClick ? tag => onClick(tag) : undefined}
      />
      <TagEditor
        tags={tags}
        filter={carried}
        allowAdding={canCreate}
        disabled={disabled}
        keyboardShortcut={false}
        onCreate={async tag => await dispatch.tags.create({ tag, accountId })}
        onSelect={onAdd}
      />
    </Box>
  )
}
