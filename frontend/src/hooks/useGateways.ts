import { useSelector } from 'react-redux'
import { createSelector } from 'reselect'
import { getAllDevices } from '../selectors/devices'
import { canHost } from '../helpers/virtualDeviceHelper'

// The devices loaded so far that the viewer may host a virtual device on, by name: those a list shows, or read whole
// since — not one only held beside the lists (a list left it out: perhaps deleted), until read again.
export const selectGateways = createSelector([getAllDevices], devices =>
  devices
    .filter(device => (!device.hidden || device.loaded) && canHost(device))
    .sort((a, b) => a.name.localeCompare(b.name))
)

export const useGateways = (): IDevice[] => useSelector(selectGateways)
