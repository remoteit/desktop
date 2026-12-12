import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch, useSelector } from 'react-redux'
import { Box, Button, Checkbox, List, Stack, Typography } from '@mui/material'
import { Dispatch, State } from '../store'
import { selectActiveAccountId } from '../selectors/accounts'
import { deviceDisableFields, disabledAdaptor, graphQLFetchDisabledDevices } from '../services/deviceDisable'
import { useDecommissionRule, useDeviceDisable, useDisabledDevicesAccess } from '../hooks/useDeviceDisable'
import { disabledDescription } from '../components/DisabledDeviceNotice'
import { DecommissionDialog } from '../components/DecommissionDialog'
import { ListItemCheckbox } from '../components/ListItemCheckbox'
import { LoadingMessage } from '../components/LoadingMessage'
import { TargetPlatform } from '../components/TargetPlatform'
import { IconButton } from '../buttons/IconButton'
import { Container } from '../components/Container'
import { Gutters } from '../components/Gutters'
import { Notice } from '../components/Notice'
import { Title } from '../components/Title'
import { Body } from '../components/Body'
import { Icon } from '../components/Icon'

type ReadOf<T> = T & { accountId: string }

type DisabledRow = Pick<IDevice, 'id' | 'name' | 'disabled' | 'disabledAt' | 'disabledReason' | 'disabledBy'> & {
  platform?: number
  owner?: IUserRef
}

/* The account's disabled devices that the reader may manage (graphql-api docs/DEVICE-DISABLE.md): when each was
   disabled, by whom or by the expiry, and Restore — and Decommission… for the owner or an org admin — one, or those
   ticked. Read here, apart from the device lists, which leave disabled devices out. */
export const DisabledDevicesPage: React.FC = () => {
  const { t } = useTranslation()
  const dispatch = useDispatch<Dispatch>()
  const served = useDeviceDisable()
  const access = useDisabledDevicesAccess()
  const canDecommission = useDecommissionRule()
  const accountId = useSelector(selectActiveAccountId)
  const destroying = useSelector((state: State) => state.ui.destroying)
  // What was read, and what is ticked or being decommissioned, is kept with the account it is of: after a switch (on
  // mobile the route stays) none of it is shown or acted on under the next account — nor is a late answer for the one
  // before — even while that one's read is out or has failed.
  const [read, setRead] = useState<ReadOf<{ rows: DisabledRow[]; total: number; failed: boolean }>>()
  const [ticked, setTicked] = useState<ReadOf<{ ids: string[] }>>()
  const [decommissioning, setDecommissioning] = useState<ReadOf<{ rows: DisabledRow[] }>>()
  const [loadingFor, setLoadingFor] = useState<string>()
  const latest = useRef(0)
  const shown = useRef(accountId)
  shown.current = accountId
  const current = read?.accountId === accountId ? read : undefined
  const rows = current?.rows || []
  const total = current?.total || 0
  const failed = !!current?.failed
  const loading = loadingFor === accountId || !current
  const selected = ticked?.accountId === accountId ? ticked.ids.filter(id => rows.some(r => r.id === id)) : []
  const decommission = decommissioning?.accountId === accountId ? decommissioning.rows : []
  const setSelected = (change: (ids: string[]) => string[]) => setTicked({ accountId, ids: change(selected) })
  const setDecommission = (rows: DisabledRow[]) => setDecommissioning({ accountId, rows })

  const load = useCallback(
    async (from = 0) => {
      // A read asked for an account no longer shown (a restore or decommission there ending after a switch) is not
      // made: it would overtake the shown account's read and leave it loading.
      if (accountId !== shown.current) return
      const request = ++latest.current
      setLoadingFor(accountId)
      const response = await graphQLFetchDisabledDevices(accountId, from, await deviceDisableFields())
      // Only the latest read's answer is kept: one for an account switched from, or overtaken, is dropped.
      if (request !== latest.current) return
      setLoadingFor(undefined)
      if (response === 'ERROR')
        // A first page that fails leaves nothing of the account read before; a later one keeps the pages read.
        return setRead(previous =>
          from && previous?.accountId === accountId
            ? { ...previous, failed: true }
            : { accountId, rows: [], total: 0, failed: true }
        )
      const devices = response?.data?.data?.login?.account?.devices
      const page: DisabledRow[] = (devices?.items || []).map((d: any) => ({
        id: d.id,
        name: d.name,
        platform: d.platform,
        owner: d.owner,
        ...disabledAdaptor(d),
      }))
      setRead(previous => ({
        accountId,
        total: devices?.total || 0,
        failed: false,
        rows:
          from && previous?.accountId === accountId
            ? [...previous.rows, ...page.filter(p => !previous.rows.some(r => r.id === p.id))]
            : page,
      }))
      if (!from) setTicked(undefined)
    },
    [accountId]
  )

  useEffect(() => {
    if (served && access) load()
  }, [served, access, load])

  if (!access)
    return (
      <Body center>
        <Typography variant="body2" color="textSecondary">
          {t('disabledDevicesPage.needsManage', 'Only people who can manage devices here see disabled devices.')}
        </Typography>
      </Body>
    )

  const restore = async (ids: string[]) => {
    if (await dispatch.devices.restore({ ids, accountId })) load()
  }

  const byId = (ids: string[]) => rows.filter(r => ids.includes(r.id))
  const allSelected = !!rows.length && selected.length === rows.length
  // Decommission is the owner's or an org admin's: offered on the ticked only when it may be on every one of them.
  const decommissionable = rows.some(row => canDecommission(row))
  const decommissionSelected = !!selected.length && byId(selected).every(row => canDecommission(row))

  return (
    <Container
      gutterBottom
      header={
        <>
          <Typography variant="h1">
            <Title>{t('disabledDevicesPage.title', 'Disabled devices')}</Title>
          </Typography>
          <Gutters bottom="sm">
            <Typography variant="body2" color="textSecondary">
              {t(
                'disabledDevicesPage.descriptionPlain',
                'A disabled device serves nothing and doesn’t count toward your plan. It keeps its services, shares and settings. Restore it or delete it permanently.'
              )}
            </Typography>
          </Gutters>
          {!!rows.length && (
            <Stack direction="row" alignItems="center" spacing={1} sx={{ paddingLeft: 1, paddingRight: 3 }}>
              <Checkbox
                checked={allSelected}
                indeterminate={!!selected.length && !allSelected}
                onChange={event => setSelected(() => (event.target.checked ? rows.map(r => r.id) : []))}
                checkedIcon={<Icon name="check-square" size="md" type="solid" />}
                indeterminateIcon={<Icon name="minus-square" size="md" type="solid" />}
                icon={<Icon name="square" size="md" />}
                inputProps={{ 'aria-label': t('disabledDevicesPage.selectAll', 'Select all') }}
              />
              <Typography variant="caption" sx={{ flexGrow: 1 }}>
                {selected.length
                  ? t('disabledDevicesPage.selectedCount', {
                      count: selected.length,
                      defaultValue_one: '{{count}} selected',
                      defaultValue_other: '{{count}} selected',
                    })
                  : t('disabledDevicesPage.count', {
                      count: total,
                      defaultValue_one: '{{count}} disabled device',
                      defaultValue_other: '{{count}} disabled devices',
                    })}
              </Typography>
              <Button
                size="small"
                variant="contained"
                disabled={!selected.length || destroying}
                onClick={() => restore(selected)}
              >
                {t('disabledDevicesPage.restoreSelected', 'Restore')}
              </Button>
              {decommissionable && (
                <Button
                  size="small"
                  color="error"
                  disabled={!decommissionSelected || destroying}
                  onClick={() => setDecommission(byId(selected))}
                >
                  {t('disabledDevicesPage.deleteSelected', 'Delete permanently…')}
                </Button>
              )}
            </Stack>
          )}
        </>
      }
    >
      {!served ? (
        served === undefined ? (
          <LoadingMessage />
        ) : (
          <Notice gutterTop>
            {t('disabledDevicesPage.notServed', 'This server does not list disabled devices yet.')}
          </Notice>
        )
      ) : loading && !rows.length ? (
        <LoadingMessage />
      ) : failed ? (
        <Notice severity="error" gutterTop>
          {t('disabledDevicesPage.failedRetry', 'Couldn’t load disabled devices. Reload the page to try again.')}
        </Notice>
      ) : !rows.length ? (
        <Body center>
          <Typography variant="body2" color="textSecondary">
            {t('disabledDevicesPage.emptyManaged', 'No disabled devices that you manage.')}
          </Typography>
        </Body>
      ) : (
        <>
          <List>
            {rows.map(row => (
              <ListItemCheckbox
                key={row.id}
                checked={selected.includes(row.id)}
                label={
                  <Box display="flex" alignItems="center">
                    <TargetPlatform id={row.platform} size="md" inlineLeft />
                    {row.name}
                  </Box>
                }
                subLabel={disabledDescription(t, row)}
                onClick={checked =>
                  setSelected(previous => (checked ? [...previous, row.id] : previous.filter(id => id !== row.id)))
                }
              >
                <Stack direction="row" onClick={event => event.stopPropagation()}>
                  <IconButton
                    icon="rotate-left"
                    title={t('disabledDevicesPage.restore', 'Restore')}
                    disabled={destroying}
                    onClick={() => restore([row.id])}
                  />
                  {canDecommission(row) && (
                    <IconButton
                      icon="trash"
                      title={t('disabledDevicesPage.deletePermanently', 'Delete permanently…')}
                      disabled={destroying}
                      onClick={() => setDecommission([row])}
                    />
                  )}
                  <IconButton
                    icon="angle-right"
                    title={t('disabledDevicesPage.open', 'Open')}
                    to={`/devices/${row.id}`}
                  />
                </Stack>
              </ListItemCheckbox>
            ))}
          </List>
          {rows.length < total && (
            <Box display="flex" justifyContent="center">
              <Button size="small" disabled={loading} onClick={() => load(rows.length)}>
                {t('disabledDevicesPage.more', 'Load more')}
              </Button>
            </Box>
          )}
        </>
      )}
      <DecommissionDialog
        open={!!decommission.length}
        devices={decommission}
        onClose={() => setDecommissioning(undefined)}
        onDone={() => load()}
      />
    </Container>
  )
}
