import React, { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch, useSelector } from 'react-redux'
import { Dispatch, State } from '../store'
import { Confirm } from './Confirm'

/** The question before a connection whose address anyone who has it can open is started (helpers/connectionHelper
 *  opensToAnyone), wherever it was asked for: models/connections connect holds it here, and the yes starts it. */
export const PublicAddressConfirm: React.FC = () => {
  const { t } = useTranslation()
  const dispatch = useDispatch<Dispatch>()
  const asked = useSelector((state: State) => state.ui.publicAddressAsked)
  // What it asks stays as it closes.
  const shown = useRef(asked)
  if (asked) shown.current = asked

  const close = () => dispatch.ui.set({ publicAddressAsked: undefined })
  const connect = async () => {
    if (!asked) return
    close()
    const started = await dispatch.connections.connect({ ...asked.connection, asked: true })
    if (started !== false) await dispatch.networks.join(asked.connection.id)
  }

  return (
    <Confirm
      open={!!asked}
      title={t('publicConnect.confirmTitle', 'Open to anyone with the address?')}
      action={t('publicConnect.confirmAction', 'Create public address')}
      onConfirm={connect}
      onDeny={close}
    >
      {t('publicConnect.confirmBody', 'Anyone who has the address can open {{service}} until the connection ends.', {
        service: shown.current?.name,
      })}
    </Confirm>
  )
}
