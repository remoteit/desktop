import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { useDispatch } from 'react-redux'
import type { Dispatch } from '../store'
import {
  AppChange,
  AppRelease,
  AvailableApp,
  DeviceApp,
  DeviceAppService,
  graphQLAddDeviceApp,
  graphQLAvailableApps,
  graphQLDeviceApps,
  graphQLRemoveDeviceApp,
  graphQLSetDeviceAppEnabled,
  graphQLSetDeviceAppRelease,
  graphQLSetDeviceAppSetting,
  refused,
} from '../services/graphQLDeviceApps'
import { appServiceOf, isAppService, screenSettingsEditable, serviceApp } from '../helpers/appsHelper'
import { useAccountLocked, useLetIn } from './useAccountLocked'
import { forgettings, readSince, subscribeForgettings } from '../models/accountScope'

type Read = ReturnType<typeof graphQLDeviceApps>

// One read per device for every part of a page that asks in the same moment: its Apps section, and an app's service's
// row in its services and connect panel.
// One asked once an account is let in (letIn), or after one is forgotten (models/accountScope), is a new read, not the
// one still out from before.
const reading = new Map<string, Read>()
function read(deviceId: string, letIn = 0): Read {
  const key = `${deviceId} ${letIn} ${forgettings()}`
  let answer = reading.get(key)
  if (!answer) {
    answer = graphQLDeviceApps(deviceId).finally(() => reading.delete(key))
    reading.set(key, answer)
  }
  return answer
}

// Every part of a page showing a device's apps, told what the device said after one was changed here.
const watchers = new Set<(deviceId: string, apps: DeviceApp[] | null) => void>()
const tell = (deviceId: string, apps: DeviceApp[] | null) => watchers.forEach(watcher => watcher(deviceId, apps))

export type DeviceApps = {
  apps: DeviceApp[] | null | undefined // undefined while read; null where the API has no apps
  // The read did not go through (its apps, or what it may add): none are known, which is not none. retry reads again.
  failed?: boolean
  offersFailed?: boolean // what it may add was not read, its apps were
  retry?: () => void
  // What it may add (the device's catalogue): read once its apps are, and again after one is added or removed.
  available?: AvailableApp[]
  switching?: string // the app being changed, waited for
  // Enabled or disabled; an app the device has no row for (one offered) is added. consentRoot: the person said yes to
  // what its release asks — root's full control of the device, its capabilities (components/AppRootConsent).
  turn: (app: DeviceApp, enabled: boolean, consentRoot?: boolean) => Promise<AppChange<true>>
  // Its channel and pin; consentRoot alone is Update now, to a release waiting for a consent.
  setRelease: (app: DeviceApp, release: AppRelease) => Promise<AppChange<true>>
  // Removed from the device, its files and data with it.
  remove: (app: DeviceApp) => Promise<AppChange<true>>
  setSettings: (app: DeviceApp, settings: Record<string, string>) => Promise<AppChange<true>>
  setSetting: (app: DeviceApp, name: string, value: any) => Promise<boolean>
}

// An app the device still has to act on: started, or removed.
const waiting = (app?: DeviceApp) => app?.state === 'starting' || app?.state === 'removing'

/* A device's apps (services/graphQLDeviceApps): added, enabled or disabled, its channel and pin, removed, and its
   settings. The device acts within seconds: what it says is waited for, up to half a minute — while it starts the app,
   or until it says the app is gone. What it may add is read too, unless the part asking does not offer any (offers
   false
   false). accountId: the account the device is read under (IDevice.accountId).

   An app's services are its device's services, and the device's services (its IDevice in the store) are where every
   part of the portal finds them: their rows, connect panels, Open and Open terminal, and the app's page. A change that
   went through, or a setting that is a port, may add, remove or move them, and nothing else says so while the service
   stays online: the device is read again after one. */
export function useDeviceApps(
  deviceId?: string,
  { offers = true, accountId }: { offers?: boolean; accountId?: string } = {}
): DeviceApps {
  const dispatch = useDispatch<Dispatch>()
  // An account forgotten (models/accountScope): what was read may have been under access that ended — none shown, and
  // read anew; a read out from before lands nowhere.
  const forgets = useSyncExternalStore(subscribeForgettings, forgettings)
  // Those read, with the device and reach they were read of: another device's, or those of a reach since forgotten,
  // are not this one's.
  const of = `${deviceId} ${forgets}`
  const [held, setHeld] = useState<{ of: string; apps: DeviceApp[] | null; failed?: boolean }>()
  const apps = held?.of === of ? held.apps : undefined
  const setApps = (apps: DeviceApp[] | null) => setHeld({ of, apps })
  // A read that did not go through, of its apps (failed) or of what it may add (offersFailed): said as that, and
  // read again when asked.
  const [offersFailed, setOffersFailed] = useState(false)
  const [again, setAgain] = useState(0)
  const failed = held?.of === of && !!held.failed
  const retry = useCallback(() => {
    setHeld(undefined)
    setAgain(n => n + 1)
  }, [])
  const [switching, setSwitching] = useState<string>()
  const [available, setAvailable] = useState<AvailableApp[]>()
  const ids = apps?.map(app => app.id).join(',')
  // Read again once its account is let in: refused while it was locked, the read said it had none.
  const locked = useAccountLocked(accountId)
  const letIn = useLetIn()

  useEffect(() => {
    setAvailable(undefined)
    setOffersFailed(false)
    if (!offers || !deviceId || apps === undefined || apps === null) return
    let current = true
    graphQLAvailableApps(deviceId).then(result => {
      if (!current) return
      setOffersFailed(result === 'ERROR')
      setAvailable(result === 'ERROR' ? [] : result)
    })
    return () => {
      current = false
    }
  }, [offers, deviceId, ids, apps === null, locked, again])

  // Those shown stay while read again for its account let in.
  useEffect(() => {
    if (!deviceId) return
    let current = true
    read(deviceId, letIn).then(result => {
      if (!current) return
      if (result === 'ERROR') setHeld({ of, apps: null, failed: true })
      else setApps(result)
    })
    const watcher = (changed: string, now: DeviceApp[] | null) => changed === deviceId && setApps(now)
    watchers.add(watcher)
    return () => {
      current = false
      watchers.delete(watcher)
    }
  }, [deviceId, locked, forgets, again])

  const readDevice = useCallback(async () => {
    // Read again in the account it is listed in; a device no list here holds (this one's own, unlisted) is not read.
    if (deviceId && accountId)
      await dispatch.devices.fetchSingleFull({ id: deviceId, accountId, hidden: true, silent: true })
  }, [dispatch, deviceId, accountId])

  // A change, then what the device says of it, every part of the page told; then the device, its services as they are.
  const change = useCallback(
    async (app: DeviceApp, call: () => Promise<AppChange<unknown>>): Promise<AppChange<true>> => {
      if (!deviceId) return { reason: '' }
      setSwitching(app.id)
      const answer = await call()
      if (!refused(answer)) {
        // Half a minute by the clock: a read that fails can take long to say so.
        const until = Date.now() + 30_000
        while (Date.now() < until) {
          // A device's read is of whichever account lists it: one out as any account is forgotten answers nothing.
          const current = readSince()
          const now = await graphQLDeviceApps(deviceId)
          if (!current()) break
          // A read that did not go through says nothing: what is shown stays, and the device is asked again.
          if (now !== 'ERROR') {
            tell(deviceId, now)
            if (!waiting(now?.find(a => a.id === app.id))) break
          }
          await new Promise(resolve => setTimeout(resolve, 2_000))
        }
        await readDevice()
      }
      setSwitching(undefined)
      return refused(answer) ? answer : true
    },
    [deviceId, readDevice]
  )

  const turn = useCallback(
    (app: DeviceApp, enabled: boolean, consentRoot?: boolean) =>
      change(app, () =>
        apps?.some(a => a.id === app.id)
          ? graphQLSetDeviceAppEnabled(deviceId!, app.id, enabled, consentRoot || undefined)
          : graphQLAddDeviceApp(deviceId!, app.id, consentRoot ? { consentRoot } : {})
      ),
    [change, deviceId, apps]
  )

  const setRelease = useCallback(
    (app: DeviceApp, release: AppRelease) => change(app, () => graphQLSetDeviceAppRelease(deviceId!, app.id, release)),
    [change, deviceId]
  )

  const remove = useCallback(
    (app: DeviceApp) => change(app, () => graphQLRemoveDeviceApp(deviceId!, app.id)),
    [change, deviceId]
  )

  // Each ScreenView row now edits one field. Never use addDeviceApp here:
  // it requests enabled=true, even if an admin disabled the app after the read.
  const setSettings = useCallback(
    async (app: DeviceApp, settings: Record<string, string>): Promise<AppChange<true>> => {
      const entries = Object.entries(settings)
      if (!deviceId || !screenSettingsEditable(app) || entries.length !== 1) return { reason: '' }
      const [[name, value]] = entries
      if (!app.settings.some(s => s.name === name)) return { reason: '' }
      const current = readSince()
      const before = await graphQLDeviceApps(deviceId)
      if (!current() || !before || before === 'ERROR') return { reason: '' }
      const live = before.find(a => a.id === app.id)
      if (
        !live ||
        !screenSettingsEditable(live) ||
        live.version !== app.version ||
        live.serviceId !== app.serviceId ||
        app.settings.some(
          s =>
            !live.settings.some(
              f => f.name === s.name && f.value === s.value && f.control === s.control && !!f.locked === !!s.locked
            )
        )
      ) {
        tell(deviceId, before)
        return { reason: '' }
      }
      const setting = await graphQLSetDeviceAppSetting(deviceId, app.id, name, value)
      if (!setting) return { reason: '' }
      if (current()) {
        const updated = { ...live, settings: live.settings.map(s => (s.name === name ? setting : s)) }
        tell(deviceId, before.map(a => (a.id === app.id ? updated : a)))
      }
      return true
    },
    [deviceId]
  )

  const setSetting = useCallback(
    async (app: DeviceApp, name: string, value: any) => {
      if (!deviceId) return false
      const current = readSince()
      const setting = await graphQLSetDeviceAppSetting(deviceId, app.id, name, value)
      if (!setting) return false
      // The apps shown as the save began are of a reach since forgotten: read anew rather than told.
      if (!current()) return true
      const now = (apps ?? []).map(a =>
        a.id === app.id ? { ...a, settings: a.settings.map(s => (s.name === name ? setting : s)) } : a
      )
      tell(deviceId, now)
      // A port setting moves its service's port, which graphql keeps in step before it answers.
      if (isPortSetting(app, name)) await readDevice()
      return true
    },
    [deviceId, apps, readDevice]
  )

  return {
    apps,
    failed,
    offersFailed,
    retry,
    available,
    switching,
    turn,
    setRelease,
    remove,
    setSettings,
    setSetting,
  }
}

// Whether a setting is one of an app's ports: a service's (portSetting), or a listener's.
const isPortSetting = (app: DeviceApp, name: string) =>
  app.portSetting === name ||
  app.services.some(service => service.portSetting === name || service.listeners.some(l => l.portSetting === name))

/* The app a service of a device belongs to (helpers/appsHelper serviceApp) and which of its services it is
   (appServiceOf), with its device's apps to turn it on: read only for a service at an app's host, so a device's other
   services ask nothing. */
export type ServiceApp = DeviceApps & { app?: DeviceApp; appService?: DeviceAppService }
export function useServiceApp(device?: IDevice, service?: IService): ServiceApp {
  const deviceApps = useDeviceApps(isAppService(service) ? device?.id : undefined, {
    offers: false,
    accountId: device?.accountId,
  })
  const app = serviceApp(deviceApps.apps, service)
  return { ...deviceApps, app, appService: appServiceOf(app, service) }
}
