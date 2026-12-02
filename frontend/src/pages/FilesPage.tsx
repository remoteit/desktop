import React, { useState } from 'react'
import { useHistory } from 'react-router-dom'
import { removeObject } from '../helpers/utilHelper'
import { State, Dispatch } from '../store'
import { ScriptingHeader } from '../components/ScriptingHeader'
import { scriptAttributes } from '../components/FileAttributes'
import { useSelector, useDispatch } from 'react-redux'
import { selectScripts, selectFiles } from '../selectors/scripting'
import { Typography, Button, Stack } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { LoadingMessage } from '../components/LoadingMessage'
import { initialForm } from '../models/files'
import { selectRole } from '../selectors/organizations'
import { FileList } from '../components/FileList'
import { Body } from '../components/Body'
import { Icon } from '../components/Icon'
import { Link } from '../components/Link'
import { Notice } from '../components/Notice'
import { FileStorageUsage } from '../components/FileStorageUsage'
import { selectActiveAccountId } from '../selectors/accounts'
import { isReading } from '../models/accountScope'

type Props = {
  scripts?: boolean
  showHeader?: boolean
}

export const FilesPage: React.FC<Props> = ({ scripts }) => {
  const dispatch = useDispatch<Dispatch>()
  const history = useHistory()
  const [loading, setLoading] = useState<boolean>(false)
  const [required, attributes] = removeObject(scriptAttributes, a => a.required === true)
  const columnWidths = useSelector((state: State) => state.ui.columnWidths)
  const files = useSelector(scripts ? selectScripts : selectFiles)
  const role = useSelector(selectRole)
  const accountId = useSelector(selectActiveAccountId)
  const fetching = useSelector((state: State) => isReading(state.files.reading, accountId))
  // Loading until the account's files are read, or its read has ended without them.
  const initialized = useSelector((state: State) => !!state.files.all[accountId]) || !fetching
  const { t } = useTranslation()

  const handleDemo = async () => {
    setLoading(true)
    const script = await dispatch.files.downloadDemoScript()
    dispatch.ui.set({
      scriptForm: {
        ...role,
        ...initialForm,
        name: t('filesPage.demoScriptName', 'Get Hostname'),
        description: t('filesPage.demoScriptDescription', 'Demo script to illustrate how to get data and add it to a device'),
        access: 'SELECTED',
        script,
      },
    })
    history.push('/scripts/add')
    setLoading(false)
  }

  const content = !initialized ? (
    <LoadingMessage />
  ) : !files.length ? (
    <Body center>
      {scripts ? (
        <>
          <Button onClick={handleDemo} variant="contained" color="primary" size="medium">
            <Icon name={loading ? 'spinner-third' : 'plus'} type="solid" spin={loading} inlineLeft />{' '}
            {t('filesPage.demoScript', 'Demo Script')}
          </Button>
          <Typography variant="body2" align="center" color="textSecondary" sx={{ maxWidth: 500, padding: 3 }}>
            {t('filesPage.demoDescription', 'See how easy it is to run a script with our demo script.')}
            <br />
            {t('filesPage.moreExamples', 'For more examples and detailed guidance,')}
            <Link href="https://link.remote.it/desktop/help/device-scripting">
              {t('filesPage.visitDocs', 'visit our documentation site.')}
            </Link>
          </Typography>
          <Typography variant="body2" align="center" color="grayDark.main" sx={{ maxWidth: 500, paddingX: 3 }}>
            {t('filesPage.needDevice', 'Need a device to test with?')}
            <Link to="/add/docker" noUnderline sx={{ paddingTop: 0, paddingBottom: 0 }}>
              <Icon name="docker" size="md" platformIcon /> {t('filesPage.tryDocker', 'Try a docker container!')}
            </Link>
          </Typography>
        </>
      ) : (
        <Stack alignItems="center">
          <Notice gutterBottom>{t('filesPage.uploadFileNotice', 'Upload a file for use in your scripts.')}</Notice>
        </Stack>
      )}
    </Body>
  ) : (
    <FileList attributes={attributes} {...{ required, scripts: files, columnWidths, fetching, isScriptList: !!scripts }} />
  )

  // The files tab: what the account's files store against its quota, every version counted.
  return (
    <ScriptingHeader
      subheader={!scripts && <FileStorageUsage accountId={accountId} sx={{ paddingX: 4, paddingTop: 1, paddingBottom: 1 }} />}
    >
      {content}
    </ScriptingHeader>
  )
}
