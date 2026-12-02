import React from 'react'
import { Dispatch } from '../store'
import { platforms } from '../platforms'
import { defaultState } from '../models/devices'
import { selectDeviceModelAttributes } from '../selectors/devices'
import { useSelector, useDispatch } from 'react-redux'
import { selectLimitsLookup } from '../selectors/organizations'
import { TagFilterToggle } from './TagFilterToggle'
import { FilterSelector } from './FilterSelector'
import { AccordionMenu } from './AccordionMenu'
import { selectTags } from '../selectors/tags'
import { byName } from '../helpers/utilHelper'
import { useLabel } from '../hooks/useLabel'
import { Drawer } from './Drawer'
import { List } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { ListItemLocation } from './ListItemLocation'
import { useDeviceDisable, useDisabledDevicesAccess } from '../hooks/useDeviceDisable'
import { selectActiveAccountId } from '../selectors/accounts'

const sortFilters = [
  { value: 'name', name: 'Name' },
  { value: 'state,name', name: 'Status' },
  { value: 'platform,name', name: 'Platform' },
  { value: 'created,state,name', name: 'Created Date' },
  { value: 'lastReported,name', name: 'Last Reported Date' },
  { value: 'owner.email,name', name: 'Owner' },
  { value: 'endpoint.quality,name', name: 'Quality' },
  // { value: 'attributes.$remoteit.color,name', name: 'Color' },
]
const deviceFilters = [
  { value: 'all', name: 'All' },
  { value: 'active', name: 'Online' },
  { value: 'inactive', name: 'Offline' },
]
const ownerFilters = [
  { value: 'all', name: 'All' },
  { value: 'me', name: 'Me' },
  { value: 'others', name: 'Others' },
]
let platformFilter = [{ value: -1, name: 'All' }]
// Browsers' remote.it clients (services/browserClients): the person's own browsers, left out unless asked for.
const browserFilters = [
  { value: 'hide', name: 'Hide' },
  { value: 'show', name: 'Show' },
  { value: 'only', name: 'Only' },
]

export const FilterDrawer: React.FC = () => {
  const { devices } = useDispatch<Dispatch>()
  const accountId = useSelector(selectActiveAccountId)
  const getColor = useLabel()
  const feature = useSelector(selectLimitsLookup)
  const state = useSelector(selectDeviceModelAttributes)
  const tags = useSelector(selectTags).map(t => ({ name: t.name, value: t.name, color: getColor(t.color) }))
  const { t } = useTranslation()
  // Disabled devices are in no list: their own view, for the owner and org admins.
  const disableServed = useDeviceDisable()
  const disabledAccess = useDisabledDevicesAccess()
  const disabledView = !!disableServed && disabledAccess

  const update = values => {
    values = { ...values, from: defaultState.from }
    devices.set({ ...values, accountId })
    devices.fetchList({ accountId })
  }

  const onSort = value => {
    if (state.sort === value) value = value.substring(0, 1) === '-' ? value : `-${value}`
    update({ sort: value })
  }

  const onTag = value => {
    let result = state.tag ? [...state.tag.values] : undefined
    const index = result && result.indexOf(value)
    console.log({ value, tag: state.tag, index, result })

    if (index !== undefined && index >= 0) result?.splice(index, 1)
    else if (value === '') result = undefined
    else result === undefined ? (result = [value]) : result.push(value)

    if (!result?.length) update({ tag: undefined })
    else update({ tag: { values: result, operator: state.tag?.operator || 'ANY' } })
  }

  const onState = value => update({ filter: value })

  const onOwner = value => update({ owner: value })

  const onBrowsers = value => update({ browsers: value })
  const browsers = state.browsers ?? 'hide'

  const platformOptions = React.useMemo(() => {
    const ids: Record<string, number[]> = {}
    for (const [id, name] of Object.entries(platforms.pageTypes)) (ids[name] ??= []).push(Number(id))
    return Object.entries(ids)
      .map(([name, group]) => ({ value: group[0], group, name }))
      .sort(byName)
  }, [])

  const onPlatform = value => {
    const group = platformOptions.find(option => option.value === value)?.group ?? [value]
    let result = Array.isArray(state.platform) ? [...state.platform] : undefined

    if (value === -1) result = undefined
    else if (result?.includes(value)) result = result.filter(v => !group.includes(v))
    else result = [...(result ?? []), ...group]

    if (!result?.length) result = undefined
    update({ platform: result })
  }

  return (
    <Drawer menu="FILTER">
      <AccordionMenu
        menus={[
          {
            key: 'sort',
            subtitle: 'Sort',
            onClear: defaultState.sort === state.sort ? undefined : () => update({ sort: defaultState.sort }),
            children: (
              <FilterSelector
                icon={state.sort.substring(0, 1) === '-' ? 'sort-amount-down' : 'sort-amount-up'}
                value={state.sort}
                onSelect={onSort}
                filterList={sortFilters}
              />
            ),
          },
          {
            key: 'tag',
            subtitle: 'Tags',
            onClear: state.tag === undefined ? undefined : () => update({ tag: undefined }),
            disabled: !feature.tagging,
            children: (
              <FilterSelector icon="check" value={state.tag?.values || ['']} onSelect={onTag} filterList={tags}>
                <TagFilterToggle tag={state.tag} onUpdate={update} />
              </FilterSelector>
            ),
          },
          {
            key: 'state',
            subtitle: 'State',
            onClear: defaultState.filter === state.filter ? undefined : () => update({ filter: defaultState.filter }),
            children: (
              <FilterSelector icon="check" value={state.filter} onSelect={onState} filterList={deviceFilters} />
            ),
          },
          {
            key: 'owner',
            subtitle: 'Owner',
            onClear: defaultState.owner === state.owner ? undefined : () => update({ owner: defaultState.owner }),
            children: <FilterSelector icon="check" value={state.owner} onSelect={onOwner} filterList={ownerFilters} />,
          },
          {
            key: 'platform',
            subtitle: 'Platform',
            onClear: state.platform === undefined ? undefined : () => update({ platform: undefined }),
            children: (
              <FilterSelector
                icon="check"
                value={state.platform === undefined ? [-1] : state.platform}
                onSelect={onPlatform}
                filterList={platformFilter.concat(platformOptions)}
              />
            ),
          },
          {
            key: 'browsers',
            subtitle: 'Browsers',
            onClear: browsers === 'hide' ? undefined : () => update({ browsers: 'hide' }),
            children: <FilterSelector icon="check" value={browsers} onSelect={onBrowsers} filterList={browserFilters} />,
          },
        ]}
      />
      {disabledView && (
        <List>
          <ListItemLocation
            title={t('filterDrawer.disabledDevices', 'Disabled devices')}
            icon="ban"
            to="/devices/disabled"
            dense
          />
        </List>
      )}
    </Drawer>
  )
}
