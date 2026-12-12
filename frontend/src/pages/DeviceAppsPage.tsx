import React, { useContext } from 'react'
import { DeviceContext } from '../services/Context'
import { DeviceHeaderMenu } from '../components/DeviceHeaderMenu'
import { DeviceApps } from '../components/DeviceApps'
import { Gutters } from '../components/Gutters'

/* A device's Apps tab (/devices/:deviceID/apps): its apps, and Add app (components/DeviceApps). Every device that can
   run apps has it (helpers/deviceTabs; routers/DeviceRouter sends the others to Overview). */
export const DeviceAppsPage: React.FC = () => {
  const { device } = useContext(DeviceContext)

  if (!device) return <DeviceHeaderMenu />

  return (
    <DeviceHeaderMenu>
      <Gutters>
        <DeviceApps device={device} />
      </Gutters>
    </DeviceHeaderMenu>
  )
}
