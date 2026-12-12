import React, { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'
import {
  Box,
  Chip,
  Collapse,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Theme,
  useMediaQuery,
  useTheme,
} from '@mui/material'
import { Icon } from './Icon'
import { useCounts } from '../hooks/useCounts'
import { useNavSections } from '../hooks/useNavSections'
import { getLocale } from '../helpers/dateHelper'
import { spacing, LIST_ITEM_ICON_WIDTH } from '../styling'
import { NAV_PAGES, NavPageId, NavSectionId, VisibleSection, navPageLabel } from '../helpers/navSections'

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

/* One group is open at a time. It starts as the group of the page you are on and follows you to another section, or
   to a page outside them all; between those moves a group's name opens it, or closes it when it is the open one.
   What the names say, what is shown and what a click toggles are this one value. */
export function useOpenGroup() {
  const nav = useNavSections()
  const { pathname } = useLocation()
  const theme = useTheme()
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)', { noSsr: true })
  const timeout = reduceMotion ? 0 : theme.transitions.duration.shorter
  const current = nav.section && nav.section.pages.length > 1 ? nav.section.id : undefined
  // Where you are, for this list: the section, whether it is a group yet (a page of it can arrive late), or the page.
  const place = `${nav.section?.id ?? pathname.split('/')[1]} ${!!current}`
  const [state, setState] = useState({ place, open: current })

  useEffect(() => {
    if (state.place === place) return
    const follow = () => setState({ place, open: current })
    if (!timeout) return follow()
    // Started with the route change, the transition ran while the new page rendered and jumped to its end.
    return whenIdle(follow)
  }, [place, state.place, timeout])

  const toggle = (id: NavSectionId) => setState(was => ({ ...was, open: was.open === id ? undefined : id }))
  return { current, open: state.open, timeout, toggle }
}

type Props = {
  section: VisibleSection
  /* From useOpenGroup, which the list of sections holds. */
  group: ReturnType<typeof useOpenGroup>
  dense?: boolean
  /* A page was picked. */
  onPick?: () => void
  /* Beside the section's name. */
  children?: React.ReactNode
}

/* A section with several pages. Its name only opens and closes the list of its pages: the pages are the links. */
export const NavGroup: React.FC<Props> = ({ section, group, dense, onPick, children }) => {
  const { t } = useTranslation()
  const counts = useCounts()
  const nav = useNavSections()
  const id = useId()
  const here = group.current === section.id
  const open = group.open === section.id

  return (
    <>
      {/* Closed, the name carries the mark of the page you are on, which is out of sight. */}
      <ListItemButton
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-current={here && !open ? 'true' : undefined}
        selected={here && !open}
        onClick={() => group.toggle(section.id)}
        sx={here ? { '& .MuiListItemText-primary': { fontWeight: 500 } } : undefined}
        dense={dense}
      >
        <ListItemIcon>
          <Icon name={section.icon} size="md" fixedWidth />
        </ListItemIcon>
        <ListItemText primary={section.label(t)} sx={children ? undefined : { paddingRight: 2 }} />
        {children}
      </ListItemButton>
      <Collapse
        component="li"
        id={id}
        in={open}
        timeout={group.timeout}
        unmountOnExit
        sx={{ listStyle: 'none' }}
        {...(open ? {} : { inert: '' })}
      >
        <Box sx={groupSx}>
          <RuleCaret />
          <Box component="ul" aria-label={section.label(t)} sx={pagesSx}>
            {section.pages.map(page => (
              <li key={page}>
                <PageLink id={page} current={nav.page === page} to={nav.pageTo(page)} dense={dense} onClick={onPick}>
                  {page === 'connections' && !!counts.active && (
                    <Chip size="small" label={counts.active.toLocaleString(getLocale())} />
                  )}
                </PageLink>
              </li>
            ))}
          </Box>
        </Box>
      </Collapse>
    </>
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

const PageLink: React.FC<{
  id: NavPageId
  current: boolean
  to: string
  dense?: boolean
  onClick?: () => void
  children?: React.ReactNode
}> = ({ id, current, to, dense, onClick, children }) => {
  const { t } = useTranslation()
  return (
    <ListItemButton
      component={Link}
      to={to}
      onClick={onClick}
      selected={current}
      aria-current={current ? 'page' : undefined}
      dense={dense}
      sx={dense ? { minHeight: 34, paddingY: 0.25 } : undefined}
    >
      <ListItemIcon>
        <Icon name={NAV_PAGES[id].icon} size="base" fixedWidth />
      </ListItemIcon>
      <ListItemText primary={navPageLabel(id, t)} />
      {children}
    </ListItemButton>
  )
}
