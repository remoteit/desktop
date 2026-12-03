import React from 'react'
import { useSelector, useDispatch } from 'react-redux'
import { State, Dispatch } from '../store'
import { ListSubheader, List, ListItemText, ListItemButton, ListItemIcon, Button } from '@mui/material'
import { selectAllActiveAttributes } from '../selectors/devices'
import { defaultState } from '../models/ui'
import { spacing } from '../styling'
import { Drawer } from './Drawer'
import { Icon } from './Icon'
import { selectActiveAccountId } from '../selectors/accounts'

export const ColumnsDrawer: React.FC = () => {
  const attributes = useSelector(selectAllActiveAttributes).filter(a => a.column)
  const selected = useSelector((state: State) => state.ui.columns)
  const { ui, devices } = useDispatch<Dispatch>()
  const accountId = useSelector(selectActiveAccountId)

  const add = name => {
    ui.setPersistent({ columns: [...selected, name] })
    devices.fetchList({ accountId })
  }
  const remove = index => {
    const columns = [...selected]
    columns.splice(index, 1)
    ui.setPersistent({ columns })
  }

  const onReset = () => {
    ui.setPersistent({
      columns: [...defaultState.columns],
      columnWidths: { ...defaultState.columnWidths },
      drawerMenu: null,
    })
    devices.fetchList({ accountId })
  }

  return (
    <Drawer menu="COLUMNS">
      <List
        dense
        sx={{
          padding: 0,
          marginBottom: `${spacing.lg}px`,
          textTransform: 'capitalize',
          '& .MuiListSubheader-root': { display: 'flex', justifyContent: 'space-between', paddingRight: 0 },
        }}
      >
        <ListSubheader>
          Columns
          <Button size="small" color="primary" onClick={onReset}>
            Reset
          </Button>
        </ListSubheader>
        {attributes.map(data => {
          const checked = selected.indexOf(data.id)
          return (
            <ListItemButton
              dense
              key={data.id}
              disabled={data.required}
              sx={{ paddingY: 0 }}
              onClick={() => (checked >= 0 ? remove(checked) : add(data.id))}
            >
              <ListItemIcon>{checked >= 0 && <Icon name="check" color="primary" />}</ListItemIcon>
              <ListItemText
                primary={data.label}
                primaryTypographyProps={{ color: checked >= 0 ? 'primary' : undefined }}
              />
            </ListItemButton>
          )
        })}
      </List>
    </Drawer>
  )
}
