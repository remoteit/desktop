import React from 'react'
import { useParams } from 'react-router-dom'
import { useDispatch, useSelector } from 'react-redux'
import { Dispatch, State } from '../../store'
import { LoadMore } from './LoadMore'
import { selectActiveAccountId } from '../../selectors/accounts'
import { listState } from '../../models/lists'
import { jobsKey } from '../../models/jobs'

export const JobLoadMore: React.FC = () => {
  const { fileID } = useParams<{ fileID?: string }>()
  const accountId = useSelector(selectActiveAccountId)
  // The list's state (models/lists): the offset of its last page that answered, and whether a read of it is out.
  const from = useSelector((state: State) => listState(state, 'jobs', jobsKey(accountId, fileID)).from)
  const fetching = useSelector((state: State) => listState(state, 'jobs', jobsKey(accountId, fileID)).loading)
  // Fallbacks guard against persisted state from older builds that pre-date these fields.
  const size = useSelector((state: State) => state.jobs.size || 50)
  // The same list's total as its offset: what its own latest read said.
  const total = useSelector((state: State) => state.jobs.totals?.[jobsKey(accountId, fileID)] ?? 0)
  const dispatch = useDispatch<Dispatch>()

  return (
    <LoadMore
      {...{ from, size, fetching }}
      count={total}
      onLoadMore={() => dispatch.jobs.loadMore({ fileID, accountId })}
    />
  )
}
