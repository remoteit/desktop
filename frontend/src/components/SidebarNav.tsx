import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { selectLimitsLookup } from '../selectors/organizations'
import { useSelector, useDispatch } from 'react-redux'
import { State, Dispatch } from '../store'
import { Link, useLocation } from 'react-router-dom'
import {
  Box,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Divider,
  Tooltip,
  Chip,
  Collapse,
  Theme,
  useMediaQuery,
  useTheme,
} from '@mui/material'
import { ListItemLocation } from './ListItemLocation'
import { UpgradeBanner } from './UpgradeBanner'
import { ResellerLogo } from './ResellerLogo'
import { ListItemLink } from './ListItemLink'
import { Icon } from './Icon'
import { useCounts } from '../hooks/useCounts'
import { getLocale } from '../helpers/dateHelper'
import { spacing, LIST_ITEM_ICON_WIDTH } from '../styling'
import { useNavSections } from '../hooks/useNavSections'
import { NAV_PAGES, NavPageId, NavSectionId, VisibleSection, sectionMatch, navPageLabel } from '../helpers/navSections'

const listSx = (theme: Theme) => ({
  position: 'static',
  '& .MuiBadge-badge': { right: 12 },
  '& .MuiListItemIcon-root': { color: theme.palette.grayDark.main },
  '& .MuiListItemText-primary': { color: theme.palette.grayDarkest.main },
  '& .MuiChip-root': { marginRight: `${spacing.sm}px` },
  '& .MuiListItemButton-root:hover .MuiListItemText-primary': { color: theme.palette.black.main },
  '& .MuiDivider-root': { margin: `${spacing.md}px ${spacing.lg}px`, borderColor: theme.palette.grayLight.main },
  '& .MuiListItemButton-root.Mui-selected, & .MuiListItemButton-root.Mui-selected:hover': {
    backgroundColor: theme.palette.primaryLighter.main,
    '& .MuiListItemIcon-root': { color: theme.palette.grayDarker.main },
    '& .MuiListItemText-primary': { color: theme.palette.black.main, fontWeight: 500 },
  },
})

const CARET = 8
const CARET_WIDTH = CARET * 2 + 1

const ruleColor = (theme: Theme) => theme.palette.grayLight.main

const groupSx = (theme: Theme) => ({
  marginX: `${spacing.md}px`,
  paddingTop: `${spacing.xxs}px`,
  paddingBottom: `${spacing.md}px`,
  '& > ul': { borderBottom: `1px solid ${ruleColor(theme)}` },
  '& .MuiListItemButton-root': { marginLeft: 0, marginRight: 0, width: '100%' },
})

const pagesSx = { listStyle: 'none', margin: 0, paddingX: 0, paddingY: `${spacing.xxs}px` }

const RuleCaret: React.FC = () => (
  <Box
    aria-hidden
    sx={theme => ({
      display: 'flex',
      alignItems: 'flex-end',
      height: CARET + 1,
      color: ruleColor(theme),
      '& > span': { flex: 1, borderBottom: '1px solid currentColor' },
      '& > span:first-of-type': { flex: 'none', width: Math.round((LIST_ITEM_ICON_WIDTH - CARET_WIDTH) / 2) },
    })}
  >
    <span />
    <svg
      width={CARET_WIDTH}
      height={CARET + 1}
      viewBox={`0 0 ${CARET_WIDTH} ${CARET + 1}`}
      style={{ display: 'block' }}
    >
      <path
        d={`M0 ${CARET + 0.5} H0.5 L${CARET + 0.5} 0.5 L${CARET_WIDTH - 0.5} ${CARET + 0.5} H${CARET_WIDTH}`}
        fill="none"
        stroke="currentColor"
      />
    </svg>
    <span />
  </Box>
)

export const SidebarNav: React.FC = () => {
  const counts = useCounts()
  const reseller = useSelector((state: State) => state.user.reseller)
  const limits = useSelector(selectLimitsLookup)
  const insets = useSelector((state: State) => state.ui.layout.insets)
  const dispatch = useDispatch<Dispatch>()
  const { t } = useTranslation()
  const nav = useNavSections()
  const { pathname } = useLocation()
  const theme = useTheme()
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)', { noSsr: true })
  const timeout = reduceMotion ? 0 : theme.transitions.duration.shorter
  const shown = useSettled(nav.section?.id, !timeout)

  if (nav.remoteUI)
    return (
      <List sx={listSx}>
        <ListItemLocation
          title={t('nav.thisDevice', 'This Device')}
          to="/devices"
          match="/devices/:any?/:any?/:any?"
          icon="laptop"
          dense
        />
        <ListItemLocation title={t('nav.logs', 'Logs')} to="/logs" icon="file-alt" dense />
      </List>
    )

  const count = (id: NavSectionId) => {
    const value = id === 'devices' ? counts.devices : id === 'network' ? counts.networks : undefined
    if (!value) return null
    const title = id === 'devices' ? t('nav.totalDevices', 'Total Devices') : t('nav.totalNetworks', 'Total Networks')
    return (
      <Tooltip title={title} placement="top" arrow>
        <Chip size="small" label={value.toLocaleString(getLocale())} />
      </Tooltip>
    )
  }

  const pages = (section: VisibleSection, open: boolean) => (
    <Collapse
      component="li"
      in={open}
      timeout={timeout}
      unmountOnExit
      sx={{ listStyle: 'none' }}
      {...(open ? {} : { inert: '' })}
    >
      <Box sx={groupSx}>
        <RuleCaret />
        <Box component="ul" aria-label={section.label(t)} sx={pagesSx}>
          {section.pages.map(id => (
            <li key={id}>
              <PageLink id={id} current={nav.page === id} to={NAV_PAGES[id].to && nav.pageTo(id)} onOpen={nav.open}>
                {id === 'connections' && !!counts.active && (
                  <Chip size="small" label={counts.active.toLocaleString(getLocale())} />
                )}
              </PageLink>
            </li>
          ))}
        </Box>
      </Box>
    </Collapse>
  )

  return (
    <List sx={listSx}>
      {nav.sections.map(section => {
        const landing = nav.landing(section)
        const grouped = section.pages.length > 1
        const open = nav.section?.id === section.id && grouped
        const first = open ? NAV_PAGES[section.pages[0]].to : undefined
        const to = first ?? (NAV_PAGES[landing].to && nav.pageTo(landing))
        const here = !!first && first === pathname
        return (
          <React.Fragment key={section.id}>
            <ListItemLocation
              title={section.label(t)}
              icon={section.icon}
              to={here ? undefined : to}
              onClick={here ? () => {} : to ? undefined : () => nav.open(landing)}
              match={open ? [] : sectionMatch(section)}
              sx={open ? { '& .MuiListItemText-primary': { fontWeight: 500 } } : undefined}
              dense
            >
              {count(section.id)}
            </ListItemLocation>
            {grouped && pages(section, shown === section.id)}
          </React.Fragment>
        )
      })}
      <Box
        sx={theme => ({
          width: '100%',
          position: 'fixed',
          bottom: insets.bottom || spacing.lg,
          backgroundColor: theme.palette.grayLighter.main,
          zIndex: 3,
        })}
      >
        <UpgradeBanner />
        <ResellerLogo reseller={reseller} marginLeft={4} size="small">
          <Divider />
        </ResellerLogo>
        <ListItemLocation
          title={t('nav.announcements', 'Announcements')}
          to="/announcements"
          icon="bullhorn"
          badge={counts.unreadAnnouncements}
          dense
        />
        {limits.support > 10 ? (
          <ListItemLocation
            title={t('nav.feedback', 'Feedback')}
            onClick={() => dispatch.feedback.reset()}
            to="/feedback"
            icon="message"
            dense
          />
        ) : (
          <ListItemLink
            title={t('nav.supportForum', 'Support Forum')}
            href="https://link.remote.it/forum"
            icon="comments"
            dense
          />
        )}
        <ListItemLocation
          title={t('nav.settings', 'Settings')}
          icon="sliders-h"
          to="/settings"
          match="/settings"
          dense
        />
      </Box>
    </List>
  )
}

function whenIdle(run: () => void): () => void {
  const idle = window.requestIdleCallback
  if (typeof idle !== 'function') {
    const id = window.setTimeout(run, 50)
    return () => window.clearTimeout(id)
  }
  const id = idle(run, { timeout: 200 })
  return () => window.cancelIdleCallback(id)
}

function useSettled<T>(value: T, now: boolean): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    if (now) return setSettled(value)
    // Started with the route change, the transition ran while the new page rendered and jumped to its end.
    return whenIdle(() => setSettled(value))
  }, [value, now])
  return settled
}

const PageLink: React.FC<{
  id: NavPageId
  current: boolean
  to?: string
  onOpen: (id: NavPageId) => void
  children?: React.ReactNode
}> = ({ id, current, to, onOpen, children }) => {
  const { t } = useTranslation()
  const props = to ? { component: Link, to } : { component: 'button', onClick: () => onOpen(id) }
  return (
    <ListItemButton
      {...props}
      selected={current}
      aria-current={current ? 'page' : undefined}
      dense
      sx={{ minHeight: 34, paddingY: 0.25 }}
    >
      <ListItemIcon>
        <Icon name={NAV_PAGES[id].icon} size="base" fixedWidth />
      </ListItemIcon>
      <ListItemText primary={navPageLabel(id, t)} />
      {children}
    </ListItemButton>
  )
}
