import React, { useState } from 'react'
import { State, Dispatch } from '../store'
import { useSelector, useDispatch, shallowEqual } from 'react-redux'
import { useTranslation } from 'react-i18next'
import { Link, useHistory } from 'react-router-dom'
import { Menu, MenuItem, ListSubheader, ListItemIcon, ListItemText, Typography } from '@mui/material'
import { IconButton } from '../buttons/IconButton'
import { Confirm } from './Confirm'
import { Notice } from './Notice'
import { Icon } from './Icon'
import { DisableConfirm } from './DisableDevice'
import { useDeviceDisable } from '../hooks/useDeviceDisable'
import { selectDevice } from '../selectors/devices'
import { selectActiveAccountId } from '../selectors/accounts'
import { useProductPolicyServed } from '../hooks/useProductPolicy'
import { ProductMoveDialog } from './ProductMoveDialog'

export const DevicesActionMenu: React.FC = () => {
  const { t } = useTranslation()
  const selected = useSelector((state: State) => state.ui.selected)
  const selectedDevices = useSelector(
    (state: State) => selected.map(id => selectDevice(state, undefined, id)).filter((d): d is IDevice => !!d),
    shallowEqual
  )
  const dispatch = useDispatch<Dispatch>()
  const history = useHistory()
  const [anchorEl, setAnchorEl] = useState<HTMLButtonElement | null>(null)
  const [confirm, setConfirm] = useState<boolean>(false)
  // Disable where the API has it; an API without it keeps the delete.
  const disable = useDeviceDisable()
  // Moving devices to a product, where the API has product policy.
  const policy = useProductPolicyServed()
  const accountId = useSelector(selectActiveAccountId)
  const [moving, setMoving] = useState(false)

  const handleClose = () => setAnchorEl(null)
  const selectedLabel = t('devicesActionMenu.selectedCount', {
    count: selected.length,
    defaultValue_one: '{{count}} device selected',
    defaultValue_other: '{{count}} devices selected',
  })
  const deleteLabel = t('devicesActionMenu.deleteCount', {
    count: selected.length,
    defaultValue_one: 'Delete {{count}} device',
    defaultValue_other: 'Delete {{count}} devices',
  })

  return (
    <>
      <IconButton
        icon="ellipsis-v"
        title={t('devicesActionMenu.more', 'More')}
        color="alwaysWhite"
        placement="bottom"
        disabled={!selected.length}
        onClick={e => setAnchorEl(e.currentTarget as HTMLButtonElement)}
      />
      <Menu
        anchorEl={anchorEl}
        open={Boolean(anchorEl)}
        onClose={handleClose}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        disableScrollLock
        autoFocus={false}
        elevation={2}
      >
        <ListSubheader sx={{ backgroundColor: 'transparent' }}>{selectedLabel}</ListSubheader>
        <MenuItem dense to="/devices/transfer" component={Link} onClick={handleClose}>
          <ListItemIcon>
            <Icon name="arrow-turn-down-right" size="md" />
          </ListItemIcon>
          <ListItemText primary={t('devicesActionMenu.transfer', 'Transfer')} />
        </MenuItem>
        {policy?.bulk && (
          <MenuItem
            dense
            data-move-product
            onClick={() => {
              handleClose()
              setMoving(true)
            }}
          >
            <ListItemIcon>
              <Icon name="box" size="md" />
            </ListItemIcon>
            <ListItemText primary={t('devicesActionMenu.moveProduct', 'Move to Product')} />
          </MenuItem>
        )}
        <MenuItem
          dense
          onClick={() => {
            handleClose()
            setConfirm(true)
          }}
        >
          <ListItemIcon>
            <Icon name={disable ? 'ban' : 'trash'} size="md" />
          </ListItemIcon>
          <ListItemText
            primary={disable ? t('devicesActionMenu.disable', 'Disable') : t('devicesActionMenu.delete', 'Delete')}
          />
        </MenuItem>
      </Menu>
      <ProductMoveDialog
        open={moving}
        accountId={accountId}
        deviceIds={selected}
        onClose={() => setMoving(false)}
        onDone={() => {
          dispatch.devices.fetchDevices({ ids: selected, accountId })
        }}
      />
      <DisableConfirm
        open={confirm && !!disable}
        devices={selectedDevices}
        onConfirm={async keepHosted => {
          setConfirm(false)
          if (await dispatch.devices.disable({ ids: selected, keepHosted })) history.push('/devices')
        }}
        onDeny={() => setConfirm(false)}
      />
      <Confirm
        open={confirm && !disable}
        title={t('devicesActionMenu.confirmTitle', 'Confirm Device Deletion')}
        action={deleteLabel}
        color="error"
        onConfirm={async () => {
          setConfirm(false)
          await dispatch.devices.destroySelected(selected)
          history.push('/devices')
        }}
        onDeny={() => setConfirm(false)}
      >
        <Notice severity="error" gutterBottom fullWidth>
          {t('devicesActionMenu.deleteWarning', 'Deletion is irreversible and may require device access for recovery.')}
        </Notice>
        <Typography variant="body2">
          {t('devicesActionMenu.uninstallHint', 'Uninstall the Remote.It agent before deletion for best results.')}
        </Typography>
      </Confirm>
    </>
  )
}
