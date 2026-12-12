import React, { useState, useEffect, useRef, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams, useHistory } from 'react-router-dom'
import { useSelector, useDispatch } from 'react-redux'
import { Typography } from '@mui/material'
import { State, Dispatch, store } from '../store'
import { selectScript } from '../selectors/scripting'
import { getDevices, getAllDevices } from '../selectors/devices'
import { selectRole } from '../selectors/organizations'
import { initialForm } from '../models/files'
import { jobRunsComplete } from '../helpers/jobHelper'
import { VALID_JOB_ID_LENGTH } from '../constants'
import { ScriptRunForm } from '../components/ScriptRunForm'
import { Container } from '../components/Container'
import { selectActiveAccountId } from '../selectors/accounts'
import { detailKey, listState, loadsNow } from '../models/lists'
import { jobDetailKey, jobsKey } from '../models/jobs'
import { Notice } from '../components/Notice'

type Props = {
  isNew?: boolean
}

export const ScriptRunPage: React.FC<Props> = ({ isNew }) => {
  const { t } = useTranslation()
  const dispatch = useDispatch<Dispatch>()
  const accountId = useSelector(selectActiveAccountId)
  const history = useHistory()
  const { fileID, jobID } = useParams<{ fileID?: string; jobID?: string }>()

  const role = useSelector(selectRole)
  const script = useSelector((state: State) => (fileID ? selectScript(state, undefined, fileID, jobID) : undefined))
  const selectedIds = useSelector((state: State) => state.ui.selected)
  const scriptFormFromState = useSelector((state: State) => state.ui.scriptForm)
  const scriptRunForms = useSelector((state: State) => state.ui.scriptRunForms)
  const devices = useSelector(getDevices)
  const allDevices = useSelector(getAllDevices)
  // The account's files, or this script's own read of its file (a refresh): its arguments may be changing.
  const fetching = useSelector(
    (state: State) =>
      listState(state, 'files', accountId).loading ||
      (!!fileID && listState(state, 'files', detailKey(accountId, `file:${fileID}`)).loading)
  )
  const singlePanel = useSelector((state: State) => state.ui.layout.singlePanel)

  const [running, setRunning] = useState(false)
  // The run the form was filled from, by its id and the stamp of the read that wrote it (models/itemCache): nothing is
  // run or prepared from it until it is the run this route resolves to, as held now.
  const [formFor, setFormFor] = useState<string>()
  const named = !!jobID && jobID.length >= VALID_JOB_ID_LENGTH
  const resolvedId = script?.job?.id
  const resolvedAt = useSelector((state: State) =>
    resolvedId ? state.jobs.items?.[accountId]?.[resolvedId]?.at : undefined
  )
  const formKey = resolvedId ? `${resolvedId}@${resolvedAt}` : undefined
  // A script's latest (no run named): only once its own runs list answered — the latest is the newest there.
  const ownListReady = useSelector((state: State) => {
    if (!fileID || named) return true
    const own = listState(state, 'jobs', jobsKey(accountId, fileID))
    return own.reads > 0 && !own.loading
  })
  // The script's own runs list read where a latest is asked for and it needs reading — once each time it is let go of.
  const ownLoads = useSelector(
    (state: State) => !!fileID && !!jobID && !named && loadsNow(state, 'jobs', jobsKey(accountId, fileID))
  )
  const ownVoids = useSelector((state: State) =>
    fileID ? listState(state, 'jobs', jobsKey(accountId, fileID)).voids : 0
  )
  const ownTried = useRef(new Set<string>())
  useEffect(() => {
    const attempt = `${accountId}/${fileID}/${ownVoids}`
    if (!ownLoads || !fileID || ownTried.current.has(attempt)) return
    ownTried.current.add(attempt)
    dispatch.jobs.fetch({ fileID, accountId })
  }, [ownLoads, ownVoids, fileID, accountId])
  // A read of the run out (a Refresh, its page): the form waits for it.
  const runReading = useSelector(
    (state: State) => !!jobID && listState(state, 'jobs', jobDetailKey(accountId, resolvedId || jobID)).loading
  )
  // A named run found gone: the form says why it cannot be used.
  const runGone = useSelector(
    (state: State) =>
      named && !script?.job && !!state.jobs.items?.[accountId]?.[jobID!] && !state.jobs.items[accountId][jobID!].item
  )
  // The fills of the form from a named run begun: only the latest lands.
  const fills = useRef(0)
  // The named run's own read let go of (an account let in, forgotten): asked for again.
  const namedVoids = useSelector((state: State) =>
    jobID ? listState(state, 'jobs', jobDetailKey(accountId, jobID)).voids : 0
  )
  // Its read let go of while the form is filled from it: read again, the form kept from use until it is, then filled
  // again from the run as read.
  // Verified only by a read of it that answered since (its cache stamp moving on: models/itemCache) — this one, or a
  // Refresh's; a failed one leaves the form held.
  const seenVoids = useRef(namedVoids)
  const heldAt = useSelector((state: State) => (jobID ? state.jobs.items?.[accountId]?.[jobID]?.at : undefined))
  const [verifyAfter, setVerifyAfter] = useState<number>()
  const verifying = verifyAfter !== undefined
  useEffect(() => {
    if (namedVoids === seenVoids.current || !jobID || jobID.length < VALID_JOB_ID_LENGTH) return
    seenVoids.current = namedVoids
    setVerifyAfter(heldAt ?? -Infinity)
    dispatch.jobs.fetchSingle({ jobId: jobID, accountId })
  }, [namedVoids])
  useEffect(() => {
    if (verifyAfter === undefined || heldAt === undefined || heldAt <= verifyAfter) return
    setVerifyAfter(undefined)
  }, [heldAt, verifyAfter])
  // Held while the form is not filled from the run as held now (read again since: filled again), while a read of it is
  // out, while a let-go read is unanswered — and only while the run is still there: one gone since (deleted elsewhere)
  // is not run again as a new one.
  const awaitingRun =
    !isNew &&
    !!jobID &&
    (verifying ||
      runReading ||
      !ownListReady ||
      // A run to fill from: filled from it as held now. None (a script never run, its history read empty): a new run's
      // form — unless a run named by its id is not there.
      (script?.job ? !formKey || formFor !== formKey : named) ||
      (named && script?.job?.id !== jobID))
  const [unauthorized, setUnauthorized] = useState<IDevice[]>()
  const [jobTargets, setJobTargets] = useState<IJobDevice['device'][]>()
  const [runForm, setRunForm] = useState<IFileForm>({
    ...role,
    ...initialForm,
    fileId: fileID || '',
    access: isNew && selectedIds.length ? 'SELECTED' : 'NONE',
  })

  // Snapshot of the edit form passed from ScriptEditPage (new script flow only)
  const editFormSnapshotRef = useRef<IFileForm | undefined>(undefined)

  const hasConsumedScriptForm = useRef(false)
  const hasMountedJobEffectRef = useRef(false)
  const runFormRef = useRef(runForm)
  runFormRef.current = runForm
  const prevJobIDRef = useRef(jobID)
  const jobIDRef = useRef(jobID)
  jobIDRef.current = jobID

  // Helper to save current "new run" form to per-script persistent storage
  const saveRunForm = () => {
    const id = fileID || 'new'
    const current = store.getState().ui.scriptRunForms
    dispatch.ui.set({ scriptRunForms: { ...current, [id]: { ...runFormRef.current, fileId: id } } })
  }

  // When jobID changes, save the current "new run" form before switching
  useEffect(() => {
    if (hasMountedJobEffectRef.current && !prevJobIDRef.current && !!jobID && !isNew) saveRunForm()
    hasMountedJobEffectRef.current = true
    prevJobIDRef.current = jobID
    hasConsumedScriptForm.current = false
    setJobTargets(undefined)
  }, [jobID])

  // Save working run form to per-script storage on unmount
  useEffect(() => {
    return () => {
      if (!isNew && !jobIDRef.current) {
        const id = fileID || 'new'
        dispatch.ui.set({
          scriptRunForms: { ...store.getState().ui.scriptRunForms, [id]: { ...runFormRef.current, fileId: id } },
        })
      }
    }
  }, [fileID])

  // Ensure files are loaded (needed for FileSelect arguments)
  useEffect(() => {
    dispatch.files.fetchIfEmpty(accountId)
  }, [])

  // Initialize run form from scriptFormFromState or prepared job (existing only)
  useEffect(() => {
    if (isNew || !script) return

    const tagValues = script?.job?.tag?.values || []

    if (!jobID && scriptFormFromState && scriptFormFromState.fileId === script.id && !hasConsumedScriptForm.current) {
      hasConsumedScriptForm.current = true
      setRunForm(prev => ({ ...prev, ...scriptFormFromState }))
      dispatch.ui.set({ scriptForm: undefined })
    } else if (jobID && ownListReady && (!hasConsumedScriptForm.current || (formFor !== formKey && script.job))) {
      // A named run not filled yet is filled from the run as held now — a refresh of it starts the fill again, and only
      // the latest fill lands.
      const fill = ++fills.current
      const job = script.job
      const filling = formKey
      // A run named by its id not held yet: read by its id, the form filled once it is (never as a new run).
      if (!job && jobID.length >= VALID_JOB_ID_LENGTH) {
        dispatch.jobs.fetchSingle({ jobId: jobID, accountId })
        return
      }
      hasConsumedScriptForm.current = true
      const prefill = (targets: IJobDevice['device'][]) => {
        const defaultDeviceIds = targets.map(d => d.id)
        const access = tagValues.length
          ? 'TAG'
          : defaultDeviceIds.length
          ? 'CUSTOM'
          : selectedIds.length
          ? 'SELECTED'
          : 'NONE'
        const argumentValues: IArgumentValue[] =
          job?.arguments?.map(arg => ({ name: arg.name, value: arg.value || '' })) || []
        setJobTargets(targets)
        setRunForm({
          ...role,
          ...initialForm,
          fileId: script.id,
          jobId: job?.status === 'READY' ? job?.id : undefined,
          deviceIds: defaultDeviceIds,
          tag: job?.tag ?? initialForm.tag,
          access,
          argumentValues,
        })
        // Ready for this run, as held when the fill began, only now: its targets and arguments in the form.
        setFormFor(filling)
      }
      // The job holds only its first runs where it has more: every one is read for the form.
      if (!job || jobRunsComplete(job)) prefill(job?.jobDevices.map(jd => jd.device) || [])
      else
        dispatch.jobs.fetchTargets({ job, accountId }).then(targets => {
          // Failed: filled by no one — read again as the run is read again (a refresh), the form kept from use meanwhile.
          if (fill !== fills.current) return
          if (!targets) hasConsumedScriptForm.current = false
          else if (jobIDRef.current === jobID) prefill(targets)
        })
    } else if (!jobID && !hasConsumedScriptForm.current && scriptRunForms[script.id]) {
      hasConsumedScriptForm.current = true
      setRunForm({ ...role, ...initialForm, ...scriptRunForms[script.id] })
    } else if (!hasConsumedScriptForm.current) {
      hasConsumedScriptForm.current = true
      setRunForm({ ...role, ...initialForm, fileId: script.id, access: selectedIds.length ? 'SELECTED' : 'NONE' })
    }
  }, [fileID, script?.id, jobID, script?.job, namedVoids, formFor, formKey, ownListReady])

  // Initialize run form from scriptFormFromState (new script only)
  useEffect(() => {
    if (!isNew) return
    if (scriptFormFromState && !hasConsumedScriptForm.current) {
      hasConsumedScriptForm.current = true
      editFormSnapshotRef.current = scriptFormFromState
      dispatch.ui.set({ scriptForm: undefined })
    }
  }, [isNew])

  // Update access when selectedIds change
  useEffect(() => {
    if (selectedIds.length) setRunForm(prev => ({ ...prev, access: 'SELECTED' }))
  }, [selectedIds])

  // Check authorization for selected devices
  useEffect(() => {
    if (!selectedIds.length && runForm.access !== 'CUSTOM') return
    const deviceIds = runForm.access === 'SELECTED' ? selectedIds : runForm.deviceIds
    dispatch.jobs
      .unauthorized({ deviceIds, accountId })
      .then(result => setUnauthorized(result.length ? result : undefined))
  }, [selectedIds, runForm.deviceIds, runForm.access])

  // Get arguments from server (existing) or from the edit form snapshot (new)
  const serverArguments = script?.versions?.[0]?.arguments || []
  const scriptArguments: IFileArgument[] = isNew
    ? (editFormSnapshotRef.current?.argumentDefinitions ?? []).map((def, i) => ({
        name: def.name,
        desc: def.desc || '',
        argumentType: def.type,
        options: def.options || [],
        order: i,
      }))
    : serverArguments

  // Build a lookup of job device names
  const jobDeviceNames: Record<string, string> = useMemo(() => {
    const lookup: Record<string, string> = {}
    ;(jobTargets || script?.job?.jobDevices.map(jd => jd.device))?.forEach(d => {
      lookup[d.id] = d.name
    })
    return lookup
  }, [jobTargets, script?.job?.jobDevices])

  // Resolve device names for the current run form, ordered by the device list so the run
  // follows whatever sort the user has chosen. Derived rather than stored, so changing the
  // sort after selecting reorders these too. Devices no longer in the list go last.
  const resolvedDevices: { id: string; name: string }[] = useMemo(() => {
    const ids = runForm.access === 'SELECTED' ? selectedIds : runForm.access === 'CUSTOM' ? runForm.deviceIds : []
    const order = new Map(devices.map((device, index) => [device.id, index]))
    return ids
      .map(id => {
        if (jobDeviceNames[id]) return { id, name: jobDeviceNames[id] }
        const device = devices.find(d => d.id === id) || allDevices.find(d => d.id === id)
        return { id, name: device?.name || id.slice(0, 8) + '…' }
      })
      .sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity))
  }, [runForm.access, runForm.deviceIds, selectedIds, jobDeviceNames, devices, allDevices])

  const uploadScript = async (): Promise<string | undefined> => {
    const snapshot = editFormSnapshotRef.current
    if (!snapshot) return undefined
    snapshot.file = new File([snapshot.script ?? ''], snapshot.name, { type: snapshot.file?.type ?? 'text/plain' })
    return await dispatch.files.upload({ form: snapshot, accountId })
  }

  const handleRun = async () => {
    setRunning(true)
    const form = { ...runForm }
    if (runForm.access === 'SELECTED' || runForm.access === 'CUSTOM') form.deviceIds = resolvedDevices.map(d => d.id)
    if (isNew) {
      const newFileId = await uploadScript()
      if (newFileId) {
        form.fileId = newFileId
        await dispatch.jobs.saveRun({ form, accountId })
      }
      dispatch.ui.set({ selected: [], scriptForm: undefined })
    } else {
      await dispatch.jobs.saveRun({ form, accountId })
      dispatch.ui.set({ selected: [] })
    }
    setRunning(false)
  }

  const handlePrepare = async () => {
    setRunning(true)
    const form = { ...runForm }
    if (runForm.access === 'SELECTED' || runForm.access === 'CUSTOM') form.deviceIds = resolvedDevices.map(d => d.id)
    if (isNew) {
      const newFileId = await uploadScript()
      if (newFileId) {
        form.fileId = newFileId
        await dispatch.jobs.save({ form, accountId })
      }
      dispatch.ui.set({ selected: [], scriptForm: undefined })
    } else {
      await dispatch.jobs.save({ form, accountId })
      dispatch.ui.set({ selected: [] })
    }
    setRunning(false)
  }

  const handleSelectDevices = () => {
    dispatch.ui.set({
      scriptForm: {
        ...(isNew ? editFormSnapshotRef.current ?? {} : {}),
        ...runForm,
        deviceIds: runForm.deviceIds,
        tag: runForm.tag,
        access: runForm.access,
        argumentValues: runForm.argumentValues,
        jobId: runForm.jobId,
      },
    })
    history.push('/devices/select/scripts')
  }

  const handleClearUnauthorized = () => {
    const unauthorizedIds = new Set((unauthorized ?? []).map(device => device.id))
    dispatch.ui.set({ selected: selectedIds.filter(id => !unauthorizedIds.has(id)) })
    if (runForm.access === 'CUSTOM') {
      setRunForm(prev => ({ ...prev, deviceIds: prev.deviceIds.filter(id => !unauthorizedIds.has(id)) }))
    }
  }

  const hasValidEditSnapshot = !isNew || !!(editFormSnapshotRef.current?.name && editFormSnapshotRef.current?.script)

  const canRun =
    !unauthorized &&
    ((runForm.access === 'SELECTED' && selectedIds.length > 0) ||
      (runForm.access === 'TAG' && (runForm.tag?.values.length ?? 0) > 0) ||
      (runForm.access === 'CUSTOM' && runForm.deviceIds.length > 0))

  const requiredArgsFilled =
    scriptArguments.length === 0 ||
    scriptArguments.every(arg => runForm.argumentValues?.find(v => v.name === arg.name)?.value)

  if (!isNew && !script) return null

  return (
    <Container
      integrated
      bodyProps={{ inset: true, verticalOverflow: true, gutterBottom: true }}
      header={
        <Typography variant="h1">
          {isNew
            ? t('scriptRunPage.runScript', 'Run script')
            : singlePanel && script?.name
            ? script.name
            : t('scriptPage.newRunTitle', 'New run')}
        </Typography>
      }
    >
      {runGone && (
        <Notice severity="warning" gutterBottom>
          {t('scriptRunPage.runGone', 'This prepared run no longer exists, so it can’t be run or saved.')}
        </Notice>
      )}
      <ScriptRunForm
        runForm={runForm}
        scriptArguments={scriptArguments}
        selectedIds={selectedIds}
        resolvedDevices={resolvedDevices}
        unauthorized={unauthorized}
        running={running}
        fetching={fetching || awaitingRun}
        canRun={canRun}
        requiredArgsFilled={requiredArgsFilled}
        hasValidEditSnapshot={hasValidEditSnapshot}
        onFormChange={setRunForm}
        onSelectDevices={handleSelectDevices}
        onClearUnauthorized={handleClearUnauthorized}
        onRun={handleRun}
        onPrepare={handlePrepare}
      />
    </Container>
  )
}
