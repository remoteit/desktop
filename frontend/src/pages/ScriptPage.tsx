import React, { useEffect, useRef } from 'react'
import { selectFile, selectJobs } from '../selectors/scripting'
import { State, Dispatch } from '../store'
import { Redirect, useParams, useHistory } from 'react-router-dom'
import { useSelector, useDispatch } from 'react-redux'
import { useTranslation } from 'react-i18next'
import { List, Typography, Chip, Button } from '@mui/material'
import { LinearProgress } from '../components/LinearProgress'
import { ListItemLocation } from '../components/ListItemLocation'
import { JobStatusIcon } from '../components/JobStatusIcon'
import { JobFailureNote } from '../components/JobRunResult'
import { LoadingMessage } from '../components/LoadingMessage'
import { ReactiveTagNames } from '../components/ReactiveTagNames'
import { Duration } from '../components/Duration'
import { Container } from '../components/Container'
import { IconButton } from '../buttons/IconButton'
import { Gutters } from '../components/Gutters'
import { Notice } from '../components/Notice'
import { Title } from '../components/Title'
import { Icon } from '../components/Icon'
import { jobRunTotal } from '../helpers/jobHelper'
import { selectActiveAccountId } from '../selectors/accounts'
import { listState, loadsNow } from '../models/lists'
import { jobsKey } from '../models/jobs'

const MAX_RUNS = 12

export const ScriptPage: React.FC = () => {
  const { t } = useTranslation()
  const dispatch = useDispatch<Dispatch>()
  const accountId = useSelector(selectActiveAccountId)
  const history = useHistory()
  const { fileID } = useParams<{ fileID?: string }>()
  const file = useSelector((state: State) => selectFile(state, undefined, fileID))
  // The script's own runs list, where it was read (selectors/scripting selectJobs): one history with its latest.
  const jobs = useSelector((state: State) => selectJobs(state, undefined, fileID)).filter(j => j.file?.id === fileID)
  const fetching = useSelector((state: State) => listState(state, 'files', accountId).loading)
  // The account's files are read once the app has signed in: until then a script's address is not known to be wrong.
  const loaded = useSelector((state: State) => listState(state, 'files', accountId).loaded)

  // Load jobs if not already loaded — and again where that read was voided while out (models/lists: a forgetting or a
  // let-in).
  // The script's own runs list (jobsKey), the one its history shows (selectors/scripting selectJobs): read where it needs
  // reading — never read, or let go of — and no read of it is out.
  // Once each time it is let go of: one failing is read again by Refresh, never in a loop.
  const loads = useSelector((state: State) => !!fileID && loadsNow(state, 'jobs', jobsKey(accountId, fileID)))
  const voids = useSelector((state: State) => (fileID ? listState(state, 'jobs', jobsKey(accountId, fileID)).voids : 0))
  const tried = useRef(new Set<string>())
  useEffect(() => {
    const attempt = `${accountId}/${fileID}/${voids}`
    if (!loads || fetching || !file || tried.current.has(attempt)) return
    tried.current.add(attempt)
    dispatch.jobs.fetch({ fileID: file.id, accountId })
  }, [file, loads, fetching, voids])

  if (!file) return loaded && !fetching ? <Redirect to={{ pathname: '/scripts', state: { isRedirect: true } }} /> : <LoadingMessage />

  // Split jobs into groups
  const readyJobs = jobs.filter(j => j.status === 'READY')
  const runningJobs = jobs.filter(j => j.status === 'RUNNING' || j.status === 'WAITING')
  // selectJobs is already newest first
  const allCompleted = jobs.filter(j => j.status === 'SUCCESS' || j.status === 'FAILED' || j.status === 'CANCELLED')
  const completedJobs = allCompleted.slice(0, MAX_RUNS)
  const hasMoreRuns = allCompleted.length > completedJobs.length

  const args = file.versions?.[0]?.arguments

  const renderJobRow = (job: IJob) => {
    const deviceCount = jobRunTotal(job)
    const deviceLabel =
      deviceCount === 1 && job.jobDevices[0]
        ? job.jobDevices[0].device.name
        : deviceCount === 0
        ? t('scriptPage.noDevices', 'No devices')
        : t('scriptPage.deviceCount', { count: deviceCount, defaultValue: '{{count}} devices' })
    const tagNames = job.tag?.values || []
    const to = job.status === 'READY' ? `/script/${file.id}/${job.id}/run` : `/script/${file.id}/${job.id}`
    const matchPath = job.status === 'READY' ? `/script/${file.id}/${job.id}/run` : `/script/${file.id}/${job.id}`

    return (
      <ListItemLocation
        dense
        key={job.id}
        to={to}
        match={matchPath}
        icon={<JobStatusIcon status={job.status} padding={0.5} />}
        title={deviceLabel}
        subtitle={job.status === 'FAILED' ? <JobFailureNote job={job} /> : undefined}
      >
        {tagNames.length > 0 && <ReactiveTagNames tags={tagNames} small max={1} />}
        <Typography variant="caption" color="grayDarkest.main" noWrap sx={{ flexShrink: 0, ml: 0.5, mr: 2 }}>
          <Duration startDate={new Date(job.updated)} humanizeOptions={{ largest: 1 }} tiered ago />
        </Typography>
      </ListItemLocation>
    )
  }

  return (
    <Container
      bodyProps={{ verticalOverflow: true }}
      header={
        <>
          <List disablePadding>
            <ListItemLocation
              to={`/script/${fileID}/latest/run`}
              title={<Typography variant="h2">{file.name}</Typography>}
              icon="scroll"
              exactMatch
            />
          </List>
          {/* ── Script Details ── */}
          <Gutters top={null} inset="xl" sx={{ marginLeft: 5 }}>
            {file.shortDesc && (
              <Typography variant="caption" component="p" gutterBottom>
                {file.shortDesc}
              </Typography>
            )}
            <Button
              variant="contained"
              color="primary"
              size="small"
              startIcon={<Icon name="pencil" size="sm" fixedWidth />}
              sx={{ mr: 1 }}
              onClick={() => history.push(`/script/${fileID}/edit`)}
            >
              {t('scriptPage.edit', 'Edit')}
            </Button>
          </Gutters>
          <List disablePadding sx={{ marginBottom: 2 }}>
            {args && args.length > 0 && (
              <ListItemLocation
                dense
                icon="sliders"
                iconTooltip="Arguments"
                title={args.map(arg => (
                  <Chip key={arg.name} label={arg.name} size="small" variant="outlined" />
                ))}
              />
            )}
            <ListItemLocation
              icon="calendar"
              subtitle={
                <>
                  {t('scriptPage.created', 'Created')}{' '}
                  <Duration startDate={new Date(file.created)} humanizeOptions={{ largest: 1 }} ago />
                  <br />
                  {t('scriptPage.updated', 'Updated')}{' '}
                  <Duration startDate={new Date(file.updated)} humanizeOptions={{ largest: 1 }} ago />
                </>
              }
            />
          </List>
          <LinearProgress loading={fetching} />
        </>
      }
    >
      {/* ── Ready ── */}
      {readyJobs.length > 0 && (
        <>
          <Typography variant="subtitle1">
            <Title>{t('scriptPage.ready', 'Ready')}</Title>
            <IconButton
              icon="plus"
              title={t('scriptPage.newRunTitle', 'New run')}
              size="md"
              onClick={() => history.push(`/script/${fileID}/run`)}
            />
          </Typography>
          <List>{readyJobs.map(renderJobRow)}</List>
        </>
      )}

      {/* ── Running ── */}
      {runningJobs.length > 0 && (
        <>
          <Typography variant="subtitle1">
            <Title>{t('scriptPage.running', 'Running')}</Title>
          </Typography>
          <List>{runningJobs.map(renderJobRow)}</List>
        </>
      )}

      {/* ── Runs ── */}
      <Typography variant="subtitle1">
        <Title>{t('scriptPage.runs', 'Runs')}</Title>
        {!readyJobs.length && (
          <IconButton
            icon="plus"
            title={t('scriptPage.newRunTitle', 'New run')}
            size="md"
            onClick={() => {
              history.push(`/script/${fileID}/run`)
            }}
          />
        )}
      </Typography>
      {completedJobs.length ? (
        <>
          <List>{completedJobs.map(renderJobRow)}</List>
          {hasMoreRuns && (
            <Button
              size="small"
              variant="text"
              sx={{ display: 'block', mx: 'auto', mt: 1 }}
              onClick={() => history.push(`/runs/${fileID}`)}
            >
              {t('scriptPage.viewAllRuns', 'View all runs')}
            </Button>
          )}
        </>
      ) : (
        <Notice sx={{ mx: 2 }}>{t('scriptPage.noRunsYet', 'No runs yet.')}</Notice>
      )}
    </Container>
  )
}
