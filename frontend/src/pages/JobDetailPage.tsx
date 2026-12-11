import React, { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams, useHistory } from 'react-router-dom'
import { useSelector, useDispatch } from 'react-redux'
import { Box, Stack, List, ListItem, ListItemIcon, ListItemText, Typography, Button } from '@mui/material'
import { State, Dispatch } from '../store'
import { selectJob, selectScript } from '../selectors/scripting'
import { selectActiveAccountId } from '../selectors/accounts'
import { initialForm } from '../models/files'
import { ScriptRunSummary } from '../components/ScriptRunSummary'
import { JobStatusIcon } from '../components/JobStatusIcon'
import { JobAttribute } from '../components/JobAttributes'
import { jobName, jobRunCount } from '../helpers/jobHelper'
import { useJobDevices } from '../hooks/useJobDevices'
import { JOB_DEVICE_PAGE } from '../services/jobDevices'
import { LoadMore } from '../components/LoadMore'
import { LoadingMessage } from '../components/LoadingMessage'
import { ListItemLocation } from '../components/ListItemLocation'
import { ListItemBack } from '../components/ListItemBack'
import { IconButton } from '../buttons/IconButton'
import { Container } from '../components/Container'
import { Notice } from '../components/Notice'
import { Title } from '../components/Title'
import { DeleteButton } from '../buttons/DeleteButton'
import { ColorChip } from '../components/ColorChip'
import { Timestamp } from '../components/Timestamp'
import { DataDisplay } from '../components/DataDisplay'
import { Gutters } from '../components/Gutters'
import { JobRunPanel, useJobRuns, useJobWatch } from '../components/JobRunPanel'
import { JobRunResult } from '../components/JobRunResult'
import { radius, spacing } from '../styling'
import { listState } from '../models/lists'
import { jobDetailKey, jobsKey } from '../models/jobs'
import { getFiles } from '../selectors/state'
import { VALID_JOB_ID_LENGTH } from '../constants'

const EMPTY_FILES: IFile[] = []

type Props = {
  showBack?: boolean
}

// How many of a run's devices show the first lines of their output in the list: each is a read of its own.
const OUTPUT_PREVIEWS = 20

export const JobDetailPage: React.FC<Props> = () => {
  const { t } = useTranslation()
  const dispatch = useDispatch<Dispatch>()
  const history = useHistory()
  const { fileID, jobID, jobDeviceID } = useParams<{ fileID?: string; jobID: string; jobDeviceID?: string }>()

  const fallbackJob = useSelector((state: State) => selectJob(state, undefined, jobID))
  const accountId = useSelector(selectActiveAccountId)
  const scriptFileId = fileID || (fallbackJob?.file?.owner?.id === accountId ? fallbackJob.file.id : undefined)
  const script = useSelector((state: State) =>
    scriptFileId ? selectScript(state, undefined, scriptFileId, jobID) : undefined
  )
  const job = script?.job || fallbackJob
  const isPrivateScript = !!job?.file?.owner?.id && job.file.owner.id !== accountId
  const isFileMissing = !jobName(job)
  const file = isPrivateScript ? undefined : script
  const scriptFileRef = file || (!isPrivateScript ? job?.file : undefined)
  const files = useSelector((state: State) => getFiles(state)[accountId] || EMPTY_FILES)
  const fetching = useSelector((state: State) => listState(state, 'files', accountId).loading)
  // The account's runs, and this page's own reads of them (models/jobs jobDetailKey): out, or voided while out.
  // The job's own read, and its script's own runs list (jobsKey) — the read this page starts for it.
  const own = [jobDetailKey(accountId, jobID || ''), ...(file ? [jobsKey(accountId, file.id)] : [])]
  const jobsFetching = useSelector(
    (state: State) =>
      listState(state, 'jobs', accountId).loading || own.some(key => listState(state, 'jobs', key).loading)
  )
  const scriptName = file?.name || jobName(job)

  // Track fetches we've already attempted so empty/missing results don't loop
  // when the fetching flag toggles back to false. Keys are scoped per-fetch
  // so a file-scoped fetch and a job-scoped fetch are tracked independently.
  const attempted = useRef<Set<string>>(new Set())

  // Reset tracked attempts when the active account changes so users who
  // switch orgs/accounts can re-attempt the same URL under the new context.
  // So do reads of its jobs or files voided while out (models/lists: the account let in, or forgotten).
  const voids = useSelector(
    (state: State) =>
      listState(state, 'jobs', accountId).voids +
      listState(state, 'files', accountId).voids +
      own.reduce((sum, key) => sum + listState(state, 'jobs', key).voids, 0)
  )
  useEffect(() => {
    attempted.current = new Set()
  }, [accountId, voids])

  // Load jobs if not already loaded — and the run shown read again by its id once let go of (its account let in, or
  // forgotten): the copy held is shown meanwhile.
  const seenVoids = useRef(voids)
  useEffect(() => {
    if (job) {
      if (voids === seenVoids.current || !jobID || jobsFetching) return
      seenVoids.current = voids
      // A run named by its id read by it; `latest`, the script's runs as a list (a run deleted since goes).
      if (jobID.length >= VALID_JOB_ID_LENGTH) dispatch.jobs.fetchSingle({ jobId: jobID, accountId })
      else if (job.file?.id) dispatch.jobs.fetch({ fileID: job.file.id, accountId })
      return
    }

    // Prefer file-scoped fetch when the script is in our local cache.
    if (fileID && file && !attempted.current.has(`file:${file.id}`)) {
      const key = `file:${file.id}`
      if (fetching || jobsFetching) return
      attempted.current.add(key)
      // The script's own runs list: its latest is the newest there (selectors/scripting selectScript).
      dispatch.jobs.fetch({ fileID: file.id, accountId })
      return
    }
    // The file's runs read and the one named not among them (beyond their first page): read by its id.

    // Otherwise fetch the job directly. This handles guest/private scripts
    // (file never enters our cache) and direct /runs/job/:jobID links.
    // A run named by its id only: `latest` is no id.
    if (!jobID || jobID.length < VALID_JOB_ID_LENGTH || jobsFetching) return
    const key = `job:${jobID}`
    if (attempted.current.has(key)) return
    attempted.current.add(key)
    dispatch.jobs.fetchSingle({ jobId: jobID, accountId })
  }, [file, job, fetching, fileID, jobID, jobsFetching, voids])

  // Ensure files are loaded for file argument display
  useEffect(() => {
    dispatch.files.fetchIfEmpty(accountId)
  }, [])

  const scriptArguments = script?.versions?.[0]?.arguments || []
  // Its runs a page at a time (a job may have tens of thousands), counted by runCounts; the run shown on its own.
  const jobDevices = useJobDevices(accountId, job, jobDeviceID)
  const jobDevice = jobDevices.jobDevice
  const listed = !!jobDevice && jobDevices.runs.some(jd => jd.id === jobDevice.id)
  // Runs on the job runner: their phase, progress and output, live while the job runs (none on an older API).
  const [watchTick, setWatchTick] = React.useState(0)
  const runs = useJobRuns(
    accountId,
    job,
    watchTick,
    Math.max(jobDevices.count, JOB_DEVICE_PAGE),
    jobDevice && !listed ? jobDevice.id : undefined
  )
  const { tick, live } = useJobWatch(job, runs, jobDevice?.id)
  useEffect(() => setWatchTick(tick), [tick])
  const runDetails = jobDevice ? runs?.[jobDevice.id] : undefined
  const runAttributes = runDetails?.run ? runDetails.attributes : jobDevice?.attributes
  const jobDeviceAttributes =
    runAttributes?.map(
      a => new JobAttribute({ id: `attribute-${a.key}`, label: a.key, value: () => a.value, multiline: true })
    ) || []
  const waiting = jobRunCount(job, 'WAITING')
  const running = jobRunCount(job, 'RUNNING')
  const isActive = job?.status === 'RUNNING' || job?.status === 'WAITING'
  const statusColor: Color =
    job?.status === 'SUCCESS'
      ? 'primary'
      : job?.status === 'FAILED' || job?.status === 'CANCELLED'
      ? 'danger'
      : job?.status === 'RUNNING'
      ? 'primary'
      : job?.status === 'WAITING'
      ? 'warning'
      : job?.status === 'READY'
      ? 'primary'
      : 'gray'

  const handleNewRun = async () => {
    if (!job || !scriptFileRef) return

    const targets = await dispatch.jobs.fetchTargets({ job, accountId })
    if (!targets) return
    const deviceIds = targets.map(d => d.id)
    const tagValues = job.tag?.values || []
    const access: IRoleAccess = tagValues.length ? 'TAG' : deviceIds.length ? 'CUSTOM' : 'NONE'
    const argumentValues: IArgumentValue[] =
      job.arguments?.map(arg => ({ name: arg.name, value: arg.value || '' })) || []

    dispatch.ui.set({
      scriptForm: {
        ...initialForm,
        fileId: scriptFileRef.id,
        deviceIds,
        tag: job.tag ?? initialForm.tag,
        access,
        argumentValues,
      },
      selected: [],
    })

    history.push(`/script/${scriptFileRef.id}/run`)
  }

  if (!job) {
    return (
      <Container>
        {jobsFetching || fetching ? (
          <LoadingMessage />
        ) : (
          <Notice severity="warning">{t('jobDetailPage.runNotFound', 'Couldn’t find this run.')}</Notice>
        )}
      </Container>
    )
  }

  return (
    <Container
      bodyProps={{ verticalOverflow: true, gutterBottom: true }}
      header={
        <>
          <Typography
            variant="h2"
            sx={{
              alignItems: 'center',
              display: 'flex',
              pl: `${spacing.xl}px`,
              pr: `${spacing.xl - 8}px`,
              py: `${spacing.xxs}px`,
            }}
          >
            <Box marginRight={2}>
              <JobStatusIcon status={job.status} showTooltip={false} padding={0} size="lg" />
            </Box>
            <Box sx={{ flex: 1 }}>
              {isFileMissing ? (
                <Typography component="span" variant="body2" fontStyle="italic">
                  {t('jobDetailPage.scriptDeleted', 'Script deleted')}&nbsp;
                </Typography>
              ) : (
                scriptName
              )}
              {isPrivateScript && (
                <Typography component="span" variant="caption" color="textSecondary" sx={{ ml: 1 }}>
                  {t('jobDetailPage.guestScript', 'Guest script')}
                </Typography>
              )}
            </Box>
            <ColorChip
              label={t(`jobStatus.${job.status}`, { defaultValue: job.status })}
              size="small"
              color={statusColor}
              sx={{ textTransform: 'capitalize', mr: 1 }}
            />
            <IconButton
              icon="arrow-to-bottom"
              title={t('jobDetailPage.downloadLogsAllDevices', 'Download logs for all devices')}
              size="md"
              disabled={isActive}
              onClick={async () => {
                await dispatch.jobs.downloadAllLogs({ jobId: job.id })
              }}
            />
            {scriptFileRef && (
              <DeleteButton
                title={t('jobDetailPage.deleteRunTitle', 'Delete run')}
                warning={t(
                  'jobDetailPage.deleteRunWarningPlain',
                  'This deletes the run and all its results. You can’t undo this.'
                )}
                disabled={isActive}
                onDelete={async () => {
                  await dispatch.jobs.delete({ jobId: job.id, fileId: scriptFileRef.id, accountId })
                }}
              />
            )}
          </Typography>
          <Typography
            variant="caption"
            color="textSecondary"
            sx={{ display: 'block', px: spacing.xl + 'px', pl: `calc(${spacing.xl}px + 36px)`, mt: -0.5, mb: 1 }}
          >
            <Timestamp date={new Date(job.created)} />
          </Typography>
          {scriptFileRef && (
            <List disablePadding sx={{ mb: 1 }}>
              <ListItemLocation dense to={`/script/${scriptFileRef.id}`} icon="scroll" title={scriptName} />
            </List>
          )}
          <Box sx={{ px: 4.5, pb: 2, maxHeight: 300, overflowY: 'auto' }}>
            {isActive && (
              <Button
                color="error"
                variant="contained"
                size="small"
                onClick={async () => await dispatch.jobs.cancel(job.id)}
                sx={{ my: 2 }}
              >
                {t('jobDetailPage.cancelRunButton', 'Cancel run')}
              </Button>
            )}
            <ScriptRunSummary
              scriptArguments={file ? scriptArguments : []}
              argumentValues={job.arguments?.map(arg => ({ name: arg.name, value: arg.value || '' }))}
              jobDevices={jobDevices.runs}
              deviceCount={jobDevices.total}
              tag={job.tag}
              files={files}
              runConfigAction={
                scriptFileRef ? (
                  <IconButton icon="plus" title={t('jobDetailPage.newRunTitle', 'New run')} size="md" onClick={handleNewRun} />
                ) : undefined
              }
            />
          </Box>
        </>
      }
    >
      {jobDevice ? (
        <Gutters size="md" bottom={null}>
          <ListItemBack
            to={fileID ? `/script/${fileID}/${jobID}` : `/runs/job/${jobID}`}
            title={<Typography variant="subtitle2">{t('jobDetailPage.allDevices', 'All devices')}</Typography>}
          />
          <ListItem
            dense
            disableGutters
            secondaryAction={
              <IconButton
                icon="arrow-to-bottom"
                title={t('jobDetailPage.downloadLogsThisDevice', 'Download logs for this device')}
                size="md"
                disabled={jobDevice.status === 'WAITING' || jobDevice.status === 'RUNNING'}
                onClick={async () => {
                  await dispatch.jobs.downloadLogs({
                    jobId: job.id,
                    jobDeviceId: jobDevice.id,
                  })
                }}
              />
            }
          >
            <ListItemIcon>
              <JobStatusIcon status={jobDevice.status} device padding={0} size="md" />
            </ListItemIcon>
            <ListItemText primary={jobDevice.device?.name} />
          </ListItem>
          {jobDevice.updated && (
            <Typography sx={{ ml: '56px', mt: 0.25 }} gutterBottom variant="caption" component="p">
              <Timestamp date={new Date(jobDevice.updated)} />
            </Typography>
          )}
          {runDetails?.run && (
            <JobRunPanel
              accountId={accountId}
              jobId={job.id}
              jobDeviceId={jobDevice.id}
              details={runDetails}
              live={live}
            />
          )}
          {jobDeviceAttributes.length ? (
            <Box bgcolor="grayLightest.main" borderRadius={radius.lg + 'px'} paddingY={2} paddingX={4}>
              <DataDisplay attributes={jobDeviceAttributes} />
            </Box>
          ) : (
            <Notice fullWidth>{t('jobDetailPage.noReturnValuesPlain', 'This device returned no values.')}</Notice>
          )}
        </Gutters>
      ) : (
        <>
          {/* Device Status Summary */}
          <Typography variant="subtitle1">
            <Title>{t('jobDetailPage.devices', 'Devices')}</Title>
            <Stack direction="row" spacing={0.5} marginRight={2} alignItems="center">
              <JobStatusIcon device padding={0} />
              <Typography variant="caption" sx={{ minWidth: 16 }}>
                {jobDevices.total || '-'}
              </Typography>
              {waiting > 0 && (
                <>
                  <JobStatusIcon status="WAITING" padding={0} />
                  <Typography variant="caption" sx={{ minWidth: 16 }}>
                    {waiting}
                  </Typography>
                </>
              )}
              {running > 0 && (
                <>
                  <JobStatusIcon status="RUNNING" padding={0} />
                  <Typography variant="caption" sx={{ minWidth: 16 }}>
                    {running}
                  </Typography>
                </>
              )}
              <JobStatusIcon status="SUCCESS" padding={0} />
              <Typography variant="caption" sx={{ minWidth: 16 }}>
                {jobRunCount(job, 'SUCCESS') || '-'}
              </Typography>
              <JobStatusIcon status="FAILED" padding={0} />
              <Typography variant="caption" sx={{ minWidth: 16 }}>
                {jobRunCount(job, 'FAILED', 'CANCELLED') || '-'}
              </Typography>
            </Stack>
          </Typography>

          {!jobDevices.runs.length ? (
            <Notice gutterTop>{t('jobDetailPage.noDevicesInRun', 'No devices in this run')}</Notice>
          ) : (
            <>
              <List>
                {jobDevices.runs.map((jd, index) => {
                  const run = runs?.[jd.id]?.run
                  return (
                    <ListItemLocation
                      sx={{ paddingRight: 2, alignItems: 'flex-start' }}
                      key={jd.id}
                      to={fileID ? `/script/${fileID}/${jobID}/${jd.id}` : `/runs/job/${jobID}/${jd.id}`}
                      title={jd.device.name}
                      subtitle={
                        run ? (
                          <JobRunResult
                            accountId={accountId}
                            jobId={job.id}
                            jobDeviceId={jd.id}
                            run={run}
                            preview={index < OUTPUT_PREVIEWS}
                          />
                        ) : undefined
                      }
                      icon={<JobStatusIcon status={runs?.[jd.id]?.status || jd.status} device />}
                    />
                  )
                })}
              </List>
              {jobDevices.count > 0 && jobDevices.count < jobDevices.total && (
                <LoadMore
                  from={Math.max(jobDevices.count - JOB_DEVICE_PAGE, 0)}
                  size={JOB_DEVICE_PAGE}
                  count={jobDevices.total}
                  fetching={jobDevices.fetching}
                  onLoadMore={jobDevices.loadMore}
                />
              )}
            </>
          )}
        </>
      )}
    </Container>
  )
}
