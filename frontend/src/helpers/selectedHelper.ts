import structuredClone from '@ungap/structured-clone'
import { getDevices } from '../selectors/devices'
import { byName } from './utilHelper'
import { State } from '../store'

export function eachSelectedDevice(
  state: State,
  accountId: string,
  selected: IDevice['id'][],
  callback: (device: IDevice) => void
) {
  getDevices(state, accountId).forEach(device => {
    if (selected.includes(device.id)) callback(structuredClone(device))
  })
}

export function getSelectedTags(devices?: IDevice[], selected?: IDevice['id'][]) {
  let result: ITag[] = []
  devices?.forEach(d => {
    if (selected?.includes(d.id)) {
      d.tags.forEach(t => {
        if (!result.find(r => r.name === t.name)) result.push(t)
      })
    }
  })
  return result.sort(byName)
}
