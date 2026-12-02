import React, { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog } from '@mui/material'
import { useDispatch, useSelector } from 'react-redux'
import { useParams } from 'react-router-dom'
import { Dispatch } from '../store'
import { Confirm } from '../components/Confirm'
import { Notice } from '../components/Notice'
import { emit } from '../services/Controller'
import { selectActiveAccountId } from '../selectors/accounts'

interface Props {
  deviceId: string
  restore: boolean
  onComplete: () => void
}

export const Restore: React.FC<Props> = ({ deviceId, restore, onComplete }) => {
  const { t } = useTranslation()
  const { platform } = useParams<{ platform?: string }>()
  const [open, setOpen] = useState<boolean>(false)
  const dispatch = useDispatch<Dispatch>()
  const accountId = useSelector(selectActiveAccountId)

  const onRestore = async () => {
    setOpen(true)
    if (platform === 'pi') {
      const result = await dispatch.devices.getRestoreCommand({ deviceId, accountId })
      if (result?.restoreCode) await dispatch.bluetooth.writeRegistrationCode(result.restoreCode)
      dispatch.ui.set({ redirect: '/onboard/raspberrypi/configuring' })
    }
  }

  useEffect(() => {
    if (restore) onRestore()
  }, [restore])

  return platform === 'pi' ? (
    <Dialog open={open} fullWidth>
      <Notice fullWidth>{t('restore.restoringDevice', 'Restoring device...')}</Notice>
    </Dialog>
  ) : (
    <Confirm
      open={open}
      onConfirm={() => {
        dispatch.ui.set({ restoring: true, redirect: '/devices' })
        emit('restore', deviceId)
        setOpen(false)
      }}
      onDeny={() => {
        setOpen(false)
        onComplete()
      }}
      title={t('restore.title', 'Restore device from Cloud')}
    >
      {t(
        'restore.body',
        "We will attempt to restore this device's configuration. Please note this may not completely restore services that have custom host information."
      )}
    </Confirm>
  )
}
