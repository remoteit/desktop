import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch, useSelector } from 'react-redux'
import { useHistory, useLocation } from 'react-router-dom'
import {
  Box,
  Badge,
  BottomNavigation,
  BottomNavigationAction,
  Divider,
  Drawer,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
} from '@mui/material'
import { Dispatch } from '../store'
import { selectLimitsLookup } from '../selectors/organizations'
import { useNavSections } from '../hooks/useNavSections'
import { useCounts } from '../hooks/useCounts'
import { useChatToggle } from '../hooks/useChatEnabled'
import { NAV_PAGES, NavSectionId, VisibleSection } from '../helpers/navSections'
import { NavGroup, useOpenGroup } from './NavGroup'
import { ListItemLocation } from './ListItemLocation'
import { ListItemLink } from './ListItemLink'
import { Icon } from './Icon'

const MORE = 'more'
const TABS: NavSectionId[] = ['thisDevice', 'devices', 'network']

type Props = {
  layout: ILayout
}

export const BottomMenu: React.FC<Props> = ({ layout }) => {
  const { t } = useTranslation()
  const dispatch = useDispatch<Dispatch>()
  const counts = useCounts()
  const limits = useSelector(selectLimitsLookup)
  const nav = useNavSections()
  const group = useOpenGroup()
  const history = useHistory()
  const { pathname } = useLocation()
  const chat = useChatToggle()
  const [more, setMore] = useState(false)

  const tabs = nav.sections.filter(section => TABS.includes(section.id))
  const rest = nav.sections.filter(section => !TABS.includes(section.id))
  const value = nav.section && TABS.includes(nav.section.id) ? nav.section.id : MORE

  // Every way from the bottom menu to a page — a tab, a section or a link under More — leaves through here: an open
  // chat is closed, or it stays over the page gone to with no way to close it (the menu hides its close button).
  const leave = () => {
    if (chat.open) chat.toggle()
    setMore(false)
  }

  // A section's name goes to the page last used in it, or back to its first page from inside it. The bar only shows
  // over a page's own list, so these are the pages' list addresses, not the item last opened there.
  const open = (section: VisibleSection) => {
    if (section.pages.length < 2) {
      if (nav.section?.id !== section.id) nav.openSection(section)
      return
    }
    const to = NAV_PAGES[nav.section?.id === section.id ? section.pages[0] : nav.landing(section)].to
    if (to !== pathname) history.push(to)
  }

  const select = (id: string) => {
    if (id === MORE) return setMore(true)
    leave()
    const section = tabs.find(section => section.id === id)
    if (section) open(section)
  }

  return (
    <Box
      sx={{
        borderTop: '1px solid',
        borderColor: layout.mobile ? 'transparent' : 'grayLighter.main',
        paddingBottom: layout.insets.bottom ? layout.insets.bottom + 'px' : 0,
        '& .MuiBadge-badge': { top: -2, right: -10 },
        '& .MuiBottomNavigationAction-label.Mui-selected': { fontSize: '0.75rem' },
      }}
    >
      <BottomNavigation showLabels value={value} onChange={(_, id) => select(id)}>
        {tabs.map(section => (
          <BottomNavigationAction
            key={section.id}
            label={section.label(t)}
            value={section.id}
            icon={<Icon size="md" name={section.icon} />}
          />
        ))}
        <BottomNavigationAction
          label={t('nav.more', 'More')}
          value={MORE}
          icon={
            <Badge variant="dot" color="error" invisible={!counts.unreadAnnouncements}>
              <Icon size="md" name="ellipsis-h" />
            </Badge>
          }
        />
      </BottomNavigation>
      <Drawer
        anchor="bottom"
        open={more}
        onClose={() => setMore(false)}
        PaperProps={{
          sx: { borderTopLeftRadius: 12, borderTopRightRadius: 12, paddingBottom: layout.insets.bottomPx },
        }}
      >
        {/* Each row that goes somewhere leaves; a group's name, and the space around its pages, do not. */}
        <List aria-label={t('nav.more', 'More')}>
          {rest.map(section =>
            section.pages.length < 2 ? (
              <ListItemButton
                key={section.id}
                selected={nav.section?.id === section.id}
                onClick={() => {
                  leave()
                  open(section)
                }}
              >
                <ListItemIcon>
                  <Icon size="md" name={section.icon} fixedWidth />
                </ListItemIcon>
                <ListItemText primary={section.label(t)} />
              </ListItemButton>
            ) : (
              <NavGroup key={section.id} section={section} group={group} onPick={leave} />
            )
          )}
          {!!rest.length && <Divider sx={{ marginY: 1 }} />}
          <ListItemLocation
            title={t('nav.announcements', 'Announcements')}
            to="/announcements"
            icon="bullhorn"
            badge={counts.unreadAnnouncements}
            onClick={leave}
          />
          {limits.support > 10 ? (
            <ListItemLocation
              title={t('nav.feedback', 'Feedback')}
              onClick={() => {
                leave()
                dispatch.feedback.reset()
              }}
              to="/feedback"
              icon="message"
            />
          ) : (
            <ListItemLink
              title={t('nav.supportForum', 'Support Forum')}
              href="https://link.remote.it/forum"
              icon="comments"
              onClick={leave}
            />
          )}
          <ListItemLocation
            title={t('nav.settings', 'Settings')}
            icon="sliders-h"
            to="/settings"
            match="/settings"
            onClick={leave}
          />
        </List>
      </Drawer>
    </Box>
  )
}
