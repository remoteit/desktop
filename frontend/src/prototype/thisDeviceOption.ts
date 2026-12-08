import { useEffect, useState } from 'react'
import { useSelector } from 'react-redux'
import { State } from '../store'
import { DeviceStatus } from '../services/thisDevice'
import { useThisDevice } from '../hooks/useThisDevice'
import { selectDevice } from '../selectors/devices'

export type ThisDeviceOption = 'A' | 'B' | 'C'

const KEY = 'prototype.thisDevice'

export function thisDeviceOption(): ThisDeviceOption {
  const asked = new URLSearchParams(window.location.search).get('thisDevice')?.toUpperCase()
  if (asked === 'A' || asked === 'B' || asked === 'C') localStorage.setItem(KEY, asked)
  const kept = localStorage.getItem(KEY)
  return kept === 'B' || kept === 'C' ? kept : 'A'
}

export function useThisMachine() {
  const device = useThisDevice()
  const [status, setStatus] = useState<DeviceStatus>()
  useEffect(() => {
    if (!device?.has('status')) return
    device.call('status', {}).then(setStatus, () => {})
    return device.on('status', setStatus)
  }, [device])
  const uid = status?.device?.uid
  const signedIn = useSelector((state: State) => state.auth.authenticated)
  const account = useSelector((state: State) => (uid && signedIn ? selectDevice(state, undefined, uid) : undefined))
  const kind = device?.info.deviceKind || 'device'
  return { option: thisDeviceOption(), device, status, uid, account, kind, signedIn }
}
