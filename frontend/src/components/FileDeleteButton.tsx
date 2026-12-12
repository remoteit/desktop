import React from 'react'
import { Dispatch } from '../store'
import { useParams, useHistory } from 'react-router-dom'
import { selectPermissions } from '../selectors/organizations'
import { useDispatch, useSelector } from 'react-redux'
import { useTranslation } from 'react-i18next'
import { DeleteButton } from '../buttons/DeleteButton'
import { Notice } from './Notice'
import { selectActiveAccountId } from '../selectors/accounts'

export const FileDeleteButton: React.FC = () => {
  const { fileID } = useParams<{ fileID?: string }>()
  const permissions = useSelector(selectPermissions)
  const dispatch = useDispatch<Dispatch>()
  const accountId = useSelector(selectActiveAccountId)
  const history = useHistory()
  const { t } = useTranslation()

  if (!permissions.includes('ADMIN') || !fileID) return null

  return (
    <DeleteButton
      title={t('fileDeleteButton.title', 'Delete file')}
      warning={
        <Notice severity="error" fullWidth>
          {t('fileDeleteButton.warning', 'This can not be undone.')}
        </Notice>
      }
      onDelete={async () => {
        await dispatch.files.delete({ fileId: fileID, accountId })
        history.push('/files')
      }}
    />
  )
}
