import { REGEX_FIRST_PATH, ADMIN_ADDONS_ROUTE } from '../../constants'
import { useMobile } from '../../hooks/useMobile'
import { useChatToggle } from '../../hooks/useChatEnabled'
import { ChatAgentGuide } from '../Chat/ChatAgentGuide'
import React, { useState, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import useNavigationUp from '../../hooks/useNavigationUp'
import browser from '../../services/browser'
import { State } from '../../store'
import { selectDeviceModelAttributes } from '../../selectors/devices'
import { selectPermissions } from '../../selectors/organizations'
import { useLocation, Switch, Route } from 'react-router-dom'
import { useSelector } from 'react-redux'
import { HeaderDeviceOptionMenu } from '../HeaderDeviceOptionMenu'
import { UpgradeNotice } from '../UpgradeNotice'
import { ColumnsButton } from '../../buttons/ColumnsButton'
import { RefreshButton } from '../../buttons/RefreshButton'
import { GlobalSearch } from '../GlobalSearch'
import { FilterButton } from '../../buttons/FilterButton'
import { IconButton } from '../../buttons/IconButton'
import { SidebarMenuButton } from '../../buttons/SidebarMenuButton'
import { Title } from '../Title'
import { PageTitle } from '../PageTitle'
import { useNavSections, useSectionList } from '../../hooks/useNavSections'
import { useInsetTitleBar } from '../../hooks/useInsetTitleBar'
import { Box } from '@mui/material'

type Props = {
  panels?: number
  top?: boolean
}

export const Header: React.FC<Props> = ({ panels = 1, top }) => {
  const { t } = useTranslation()
  const { searched } = useSelector(selectDeviceModelAttributes)
  const permissions = useSelector(selectPermissions)
  const chat = useChatToggle()
  const layout = useSelector((state: State) => state.ui.layout)
  const overlapHeader = useInsetTitleBar() && layout.hideSidebar

  const navigateUp = useNavigationUp(panels)
  const [showSearch, setShowSearch] = useState<boolean>(false)
  const sidebarHidden = layout.hideSidebar
  const mobile = useMobile()
  const inputRef = useRef<HTMLInputElement>(null)
  const location = useLocation()

  const manager = permissions.includes('MANAGE')
  const menu = location.pathname.match(REGEX_FIRST_PATH)?.[0]

  // Admin pages have two-level roots: /admin/users and /admin/partners (without IDs)
  const adminRootPages = [
    '/admin/users',
    '/admin/admins',
    '/admin/partners',
    '/admin/enterprise-licenses',
    '/admin/devices',
    '/admin/notices',
    '/admin/proxies',
    '/admin/upgrades',
    '/partner-stats',
  ]
  // The add-ons page keys its product into the URL (/admin/add-ons/:productId): that is its root
  // list, not a detail with a level above it.
  const isAdminRootPage = adminRootPages.includes(location.pathname) || location.pathname.startsWith(ADMIN_ADDONS_ROUTE)
  const isRootMenu = menu === location.pathname || isAdminRootPage
  const nav = useNavSections()
  const sectionList = useSectionList()
  const backToList =
    layout.showBottomMenu &&
    isRootMenu &&
    menu !== '/add' &&
    !sectionList.section &&
    (nav.section?.pages.length || 0) > 1
      ? nav.section
      : undefined

  return (
    <>
      <Box
        sx={{
          display: 'flex',
          justifyContent: 'flex-start',
          alignItems: 'center',
          height: 45,
          maxHeight: 45,
          flexShrink: 0,
          width: '100%',
          zIndex: 14,
          paddingX: 2.25,
          marginTop: overlapHeader ? 3.5 : 1.5,
        }}
      >
        {sidebarHidden && (layout.singlePanel ? isRootMenu : true) && menu !== '/add' && !backToList && (
          <SidebarMenuButton />
        )}
        {backToList && (
          <IconButton
            title={t('header.back', 'Back')}
            onClick={() => sectionList.open(backToList)}
            icon="chevron-left"
            size="md"
            color="grayDarker"
          />
        )}
        {(layout.hideSidebar || browser.isMobile) && (
          <Route path="/add" exact>
            <IconButton
              title={t('header.back', 'Back')}
              to="/devices"
              icon="chevron-left"
              size="md"
              color="grayDarker"
            />
          </Route>
        )}
        {!isRootMenu && !top && (
          <IconButton
            title={t('header.back', 'Back')}
            onClick={navigateUp}
            icon="chevron-left"
            size="md"
            color="grayDarker"
          />
        )}
        {chat.show && (
          <ChatAgentGuide placement="bottom">
            <IconButton
              fixedWidth
              icon="remote-ai"
              size="lg"
              color={chat.open ? 'primary' : 'grayDarker'}
              title={t('nav.agent', 'Agent')}
              onClick={chat.toggle}
            />
          </ChatAgentGuide>
        )}
        {!showSearch && menu !== '/services' && <RefreshButton size="md" color="grayDarker" />}
        {!sectionList.section && (
          <Route path="/devices">
            {!showSearch && !searched && (
              <IconButton
                size="md"
                icon="search"
                color="grayDarker"
                title={t('header.deviceSearch', 'Device Search')}
                placement="bottom"
                fixedWidth
                onClick={() => {
                  setShowSearch(true)
                  setTimeout(() => inputRef.current?.focus(), 20)
                }}
              />
            )}
            {(!!showSearch || searched) && <GlobalSearch inputRef={inputRef} onClose={() => setShowSearch(false)} />}
          </Route>
        )}
        <Title />
        {!(showSearch && mobile) && !sectionList.section && (
          <>
            <Route path={['/devices', '/devices/select']} exact>
              <FilterButton />
              {!mobile && <ColumnsButton />}
            </Route>
            {manager && (
              <Switch>
                <Route path="/devices" exact>
                  <IconButton
                    to="/devices/select"
                    icon="check-square"
                    size="md"
                    color="grayDarker"
                    title={t('header.showSelect', 'Show select')}
                  />
                </Route>
                <Route path="/devices/select" exact>
                  <IconButton
                    to="/devices"
                    icon="check-square"
                    size="md"
                    type="solid"
                    color="primary"
                    title={t('header.hideSelect', 'Hide select')}
                  />
                </Route>
              </Switch>
            )}
            {!showSearch && (
              <Route path="/devices/:deviceID/:serviceID?">
                <HeaderDeviceOptionMenu />
              </Route>
            )}
          </>
        )}
      </Box>
      <PageTitle panels={panels} />
      <UpgradeNotice />
    </>
  )
}
