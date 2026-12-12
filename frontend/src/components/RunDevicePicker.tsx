import React, { useEffect, useState } from 'react'
import { useSelector } from 'react-redux'
import { useTranslation } from 'react-i18next'
import {
  Box,
  Button,
  Checkbox,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  TextField,
  Typography,
} from '@mui/material'
import { getAllDevices } from '../selectors/devices'
import {
  Location,
  LocationCandidate,
  LocationMember,
  graphQLAddLocationDevice,
  graphQLLocationCandidates,
  isRefused,
} from '../services/graphQLLocations'
import { candidateFitLine, candidatesShown, lanAddWarning, refusalWhy } from '../helpers/memberWords'
import { CarrierWhy } from './CarrierWhy'
import { LoadingMessage } from './LoadingMessage'
import { Notice } from './Notice'
import { Gutters } from './Gutters'
import { FormField, choiceListSx } from './FormField'

// An account of more than this many devices names those to weigh.
export const CANDIDATES_MAX = 1000

type Props = {
  location: Location
  onAdded: (member: LocationMember) => void
  onClose?: () => void
}

const nameOf = (device: { id: string; name: string | null }) => device.name || device.id

/* Devices to add to a location (graphql locationCandidates): its owner's devices you manage, each fit to be added, or why
   not in graphql's words — another account's, a role on there it cannot serve, using the location as its own exit,
   serving others in another location — beside it, with how to allow it where its machine forbids a role. A client only
   and the location's members are not listed. One in another location says so: adding it moves it. A search narrows
   them by name, and several are added at once, one after another: each joins out of service and goes into service as the
   location's activation says. Added to a location whose exit's users reach its members' local networks, each opens its
   own to them: said above the button, naming those chosen. */
export const RunDevicePicker: React.FC<Props> = ({ location, onAdded, onClose }) => {
  const { t } = useTranslation()
  const devices = useSelector(getAllDevices)
  const [candidates, setCandidates] = useState<LocationCandidate[] | { reason: string }>()
  const [search, setSearch] = useState('')
  const [showUnfit, setShowUnfit] = useState(false)
  const [chosen, setChosen] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  // Each device refused at its add, by id, in graphql's words; read again after each add.
  const [refusals, setRefusals] = useState<ILookup<string>>({})
  const [reads, setReads] = useState(0)
  const owner = location.owner.id.toUpperCase()

  // Read when shown, and again after each add — those added are members now. An account with too many devices to weigh
  // whole is weighed by those the app has listed.
  useEffect(() => {
    let live = true
    const listed = () =>
      devices
        .filter(device => device.owner?.id?.toUpperCase() === owner && device.permissions.includes('MANAGE'))
        .map(device => device.id)
        .filter((id, index, all) => all.indexOf(id) === index)
        .slice(0, CANDIDATES_MAX)
    ;(async () => {
      let read = await graphQLLocationCandidates(location.id)
      if (isRefused(read) && listed().length) read = await graphQLLocationCandidates(location.id, listed())
      if (live) setCandidates(read)
    })()
    return () => {
      live = false
    }
  }, [location.id, owner, reads])

  const all = Array.isArray(candidates) ? candidatesShown(candidates, location.id) : []
  const fit = all.filter(candidate => candidate.fit)
  // The search field shows with more than eight to choose from, and stays while a search is set, so a search is never
  // left narrowing the list unseen.
  const searching = all.length > 8 || !!search
  const matched = search.trim()
    ? all.filter(candidate => nameOf(candidate.device).toLowerCase().includes(search.trim().toLowerCase()))
    : all
  // Devices that can't be added wait behind a toggle while some can, so the choice stays short.
  const unfit = matched.filter(candidate => !candidate.fit)
  const folded = !showUnfit && unfit.length < matched.length
  const shown = folded ? matched.filter(candidate => candidate.fit) : matched
  // Only the chosen devices still fit are added: one added meanwhile, or no longer fit, is not chosen.
  const listed = chosen.filter(id => fit.some(candidate => candidate.device.id === id))
  const nameById = (id: string) =>
    nameOf(all.find(candidate => candidate.device.id === id)?.device ?? { id, name: null })

  const toggle = (id: string) =>
    setChosen(list => (list.includes(id) ? list.filter(each => each !== id) : [...list, id]))

  const add = async () => {
    setBusy(true)
    const refused: ILookup<string> = {}
    for (const id of listed) {
      const result = await graphQLAddLocationDevice(location.id, id)
      if (isRefused(result)) refused[id] = result.reason
      else onAdded(result)
    }
    setBusy(false)
    setRefusals(refused)
    setChosen(Object.keys(refused))
    setReads(count => count + 1)
  }

  if (candidates === undefined) return <LoadingMessage />

  return (
    <Box data-device-picker>
      {isRefused(candidates) && (
        <Gutters top={null}>
          <Notice severity="error" fullWidth>
            {candidates.reason || t('memberPicker.unread', 'Couldn’t load your devices. Try again.')}
          </Notice>
        </Gutters>
      )}
      {!!Object.keys(refusals).length && (
        <Gutters top={null}>
          <Notice severity="warning" fullWidth>
            {Object.keys(refusals).map(id => (
              <div key={id} data-refused={id}>
                {t('memberPicker.refused', '{{device}}: {{reason}}', {
                  device: nameById(id),
                  reason: refusals[id] || t('memberPicker.notAdded', 'Couldn’t add it. Try again.'),
                })}
              </div>
            ))}
          </Notice>
        </Gutters>
      )}
      {searching && (
        <FormField>
          <TextField
            variant="filled"
            label={t('memberPicker.search', 'Find a device')}
            value={search}
            onChange={event => setSearch(event.target.value)}
          />
        </FormField>
      )}
      {Array.isArray(candidates) && !all.length ? (
        <Typography variant="body2" color="textSecondary" component="p" sx={{ marginX: 4.5, paddingY: 1 }} data-none>
          {t('memberPicker.none', 'You have no device to add yet. Add a device first.')}
        </Typography>
      ) : (
        <List dense disablePadding sx={{ ...choiceListSx, maxHeight: 340, overflowY: 'auto' }}>
          {shown.map(candidate => (
            <ListItemButton
              key={candidate.device.id}
              dense
              disabled={!candidate.fit}
              data-candidate={candidate.device.id}
              data-fit={candidate.fit ? 'yes' : 'no'}
              onClick={() => candidate.fit && toggle(candidate.device.id)}
            >
              <ListItemIcon>
                <Checkbox
                  size="small"
                  checked={chosen.includes(candidate.device.id)}
                  disabled={!candidate.fit}
                  tabIndex={-1}
                  disableRipple
                />
              </ListItemIcon>
              <ListItemText
                primary={nameOf(candidate.device)}
                secondaryTypographyProps={{ component: 'div' }}
                secondary={
                  candidate.fit ? (
                    candidateFitLine(t, candidate) || undefined
                  ) : (
                    <CarrierWhy why={refusalWhy(t, candidate.refusal ?? '')} />
                  )
                }
              />
            </ListItemButton>
          ))}
        </List>
      )}
      {!!unfit.length && unfit.length < matched.length && (
        <Gutters top="xs" bottom={null}>
          <Button size="small" onClick={() => setShowUnfit(!showUnfit)} data-show-unfit>
            {showUnfit
              ? t('memberPicker.hideUnfit', 'Hide devices that can’t be added')
              : t('memberPicker.showUnfit', {
                  count: unfit.length,
                  defaultValue_one: 'Show {{count}} device that can’t be added',
                  defaultValue_other: 'Show {{count}} devices that can’t be added',
                })}
          </Button>
        </Gutters>
      )}
      {location.exit && location.settings.lan && (
        <Gutters>
          <Notice severity="warning" fullWidth>
            <span data-lan-warning>{lanAddWarning(t, listed.map(nameById))}</span>
          </Notice>
        </Gutters>
      )}
      <Gutters>
        <Button variant="contained" disabled={busy || !listed.length} data-add onClick={add}>
          {listed.length
            ? t('memberPicker.add', {
                count: listed.length,
                defaultValue_one: 'Add {{count}} device',
                defaultValue_other: 'Add {{count}} devices',
              })
            : t('memberPicker.addNone', 'Add devices')}
        </Button>
        {onClose && (
          <Button disabled={busy} onClick={onClose} data-close>
            {t('memberPicker.close', 'Done')}
          </Button>
        )}
      </Gutters>
    </Box>
  )
}
