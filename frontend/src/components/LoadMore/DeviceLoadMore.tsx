import React from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { Dispatch, State } from '../../store'
import { selectDeviceModelAttributes } from '../../selectors/devices'
import { LoadMore } from './LoadMore'
import { selectActiveAccountId } from '../../selectors/accounts'

export const DeviceLoadMore: React.FC = () => {
  const { from, size, total, results, searched, fetching, fetchingMore } = useSelector((state: State) =>
    selectDeviceModelAttributes(state)
  )
  const dispatch = useDispatch<Dispatch>()
  const accountId = useSelector(selectActiveAccountId)
  const count = searched ? results : total

  // The page after the last that answered (models/lists): the offset moves only once it answers.
  const onLoadMore = () => dispatch.devices.fetchList({ accountId, more: true })

  return <LoadMore {...{ from, size, count, onLoadMore }} fetching={fetching || fetchingMore} />
}
