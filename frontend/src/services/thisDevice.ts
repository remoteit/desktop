/* thisDevice: the bridge from the portal to the machine it is running on (device-package docs/one-app-plan.md, "The
   bridge"). In a plain browser it is absent and the page's device-only parts do not show. In an app it is the native
   shell's: the menu app on a desktop (same-origin HTTP on its local server), the Capacitor shell on a phone (the
   ThisDevice plugin). Both shells implement exactly this file; a change to the bridge is made here first.

   One transport shape for both, so the shells stay alike: every method is `call(method, args)` returning its result,
   and every change arrives as an event.

   - Desktop: POST `bridge/<method>` (relative to the page, which the menu serves under its token path), body the args
     as JSON; 200 with the result as JSON, or 4xx/5xx with `{ "error": { "code", "message", "reason"? } }`. Events: GET
     `bridge/events`, server-sent events, `event: <name>` with the payload as JSON data.
   - Phone: the Capacitor plugin `ThisDevice`, `call({ method, args })` resolving to `{ result }` or rejecting with
     the error's code (and a refusal's reason as its data, `{ reason }`); events through `addListener('event', { name, payload })`.

   The page decides what to show from `info().capabilities` only, never from the platform. Versioning is semver on
   BRIDGE_VERSION: a new method or capability is a minor version; a different major is "update the app".

   Each transport registers itself only where it applies (thisDeviceHttp.ts: an embedded build not running as a
   Capacitor native app; thisDeviceCapacitor.ts: a Capacitor native app), so one embedded bundle serves both shells.

   1.1.0 (additive): NetworkKind 'unknown', for a shell that cannot tell the machine's network (the menu); the
   epoch-seconds unit of auth.accessToken's expiresAt said here; auth.signIn's optional deviceName; DeviceSetting's
   source and locked said from connectd's own fields.

   1.2.0 (additive): the two switches that replace "VPN" as what a person sees (Evan, 2026-10-10) — Access remote
   devices ('access': access.set, the machine reaching its devices by name: connectd's subnet setting) and remote.it
   Protect ('protect': protect.set and protect.route, all of the machine's traffic through an exit). They are
   independent; a shell runs its tunnel whenever either is on (a phone's packet tunnel, off with both off). The exit
   Protect routes through is the engine's (connectd keeps it while Protect is off, beside the device's key): every shell
   and the portal turn Protect back on through the same one. DeviceStatus gains access and protect, BridgeInfo
   deviceKind. vpn.set and vpn stay as they were.

   1.3.0 (additive): the third switch (Evan, 2026-10-10) — Allow remote access to services on the network
   ('lanServices': lanServices.set; DeviceStatus.lanServices): people this machine's services are shared with reach
   hosts on the network it is on, through it. connectd's lan_services setting, which only a client-only device (a
   phone) has a use for — a desktop serves its services whatever it says — so only such a shell offers it. A shell runs
   its tunnel while any of Access, Protect and this is on, and stops it with all three off. settings.set('lan_services')
   still works; the page shows the switch in its place.

   1.4.0 (additive): Allow remote access to services, every device's (Evan, 2026-10-10) — 'services': services.set;
   DeviceStatus.services. connectd's services setting (lan_services renamed): whether this machine serves its
   services — lets people reach the hosts and ports defined as its services, through it; off, none are, nor its ports
   beyond them or its console. On by default on a desktop, off on a phone; every shell offers it. On a phone, turning
   it on also starts the tunnel and asks for the Local Network permission, as lanServices did; on a desktop it is just
   the setting — the difference is the shell's. 'lanServices' (1.3.0) is deprecated: a phone's shell still offers it
   and lanServices.set as services for one version, so a page built before 1.4.0 keeps working; a page uses 'services'
   where offered.

   1.5.0 (additive): everything the menu's own Settings window shows, so This device takes its place (device-package
   docs/one-app-plan.md, "Settings → This device") — the administrator's reason a setting, Access, Protect or the
   services are held (lockedWhy) and a change made here that the portal's newer one replaced (overridden); what is said
   of the subnet's range (subnet.range); whether remote.it's relay carries the device's traffic now (relay); the
   device's owner, since when it is online, its versions, and what removing it is here (device.removal); the detailed
   connection logging ('logging': logging.get, logging.set); the app's own preferences for the person, the machine's
   and every stage's alike ('app': app.get, app.set — Open at login); and taking the device off this machine ('remove':
   device.remove — the shell asks the person and an administrator first).

   1.6.0 (additive): a device stopped on the machine (device-package docs/menu-app.md §7.4, "Quit and Stop": the menu's
   Quit and Stop, or `remoteit-device stop`) — offline, nothing served, Access and Protect off, until started — is
   engine 'stopped' with its details, as an engine not running always was; 'start' (device.start) starts it again, its
   switches back as they were. Stopping is the menu's, not the page's.

   1.7.0 (additive): the 'info' event — info()'s answer again, sent by the shell whenever it changes. What a shell
   offers can follow its engine (the menu's 'services' while the daemon has the setting, 'remove' while it serves its
   section, 'auth' while the stage's sign-in is the menu's), so a page that read info once — opened while the daemon was
   absent — showed what was offered then until it was opened again. ThisDevice keeps info current from the event, and
   asks info once more after it listens (a change between the first answer and the listening would reach no one);
   onInfo tells the page. A shell before 1.7.0 sends none: its info is read once, as it always was. A shell whose info
   cannot change while the page runs (a phone's: its capabilities are fixed in the build) need not send it.

   1.8.0 (additive): the notification permission ('notifications'; PermissionName 'notifications'), where the shell has
   one to ask for — Android's, whose tunnel shows an ongoing notification (Android 13 and later ask the person). Offered,
   permissions.get answers it beside the other two and permissions.request asks it; not offered, permissions.get
   answers the two alone and the page never names it.

   1.9.0 (additive): 'localPorts' — another app on this machine reaches a port the engine listens on at 127.0.0.1
   (graphql-api docs/LOCAL-PORT.md). Only a phone's shell says it, once that is known to work there; a desktop's need
   not, where it always does. Without it, a phone is offered no local ports.

   1.10.0 (additive): DeviceStatus.ports — the machine's local ports as the OS account the shell runs in sees them
   (graphql-api docs/PROXY-GROUPS.md §15, "Local ports listed per account"): the daemon's own status.ports, passed as it
   says them. Absent from a shell or daemon that does not list them; the page then shows what it showed before.
   Also 1.10.0 (additive): who may choose the machine's exit here (graphql-api docs/PROXY-GROUPS.md §15). The exit and
   Protect are the machine's: a local change to the route, or Protect turned on, is taken only from someone signed in
   on this OS account who manages the device, or from the machine's administrator — turning Protect off stays
   everyone's. `ProtectStatus.chooseRefusal` is the engine's reason this account may not choose now (connectd's
   You.ExitRefusal: "Sign in to choose an exit", "Only someone who manages this device chooses its exit", a sign-in
   not confirmed yet), absent where it may; the page shows the exit read-only with it, rather than offering a choice
   the shell would refuse. A shell before 1.10.0 says none: the page offers the choice, and shows the shell's refusal
   when it comes.

   1.12.0 (additive): the menu's two set-once items, so they can leave the tray for This device (device-package
   docs/menu-app.md §7.1, §7.5). 'ssh' (ssh.get, ssh.set; DeviceStatus.ssh): the person's own ssh to the addresses
   they reach, by short-lived certificates — the menu's "Use remote.it for ssh" — offered where the shell sets it up,
   changed only by someone signed in here (needsSignIn says so); in the status, so a change from the menu reaches the
   page. 'exitNode' (exitNode.list, exitNode.join, exitNode.create, exitNode.leave;
   DeviceStatus.exitNode): offering this machine as one of its owner's exits — the menu's "Use this Mac as an exit…":
   the owner's exits and the one it runs with its checks, a join or a new exit, each confirmed by the machine's
   administrator first (a no is 'cancelled'), refused while held (exitNode.held). exitNode.leave takes the machine out
   of the exit it runs: no administrator asked, and refused by the cloud while the exit serves others through it —
   drained and retired first, the account's, on the device's page.

   1.13.0 was several sign-ins at once (auth.mode, auth.setMode, `several`, AuthAccount.signedIn, auth.accessToken's
   `sub`); it is gone (multi-account design: one account in use, others joined to it), and nothing here asks for it.

   1.14.0 (additive): sign-in rules (multi-account contract §1.4, §2.5). auth.upgrade opens an org's session upgrade
   in the surface the shell signs in with, so the session upgraded is the shell's; auth.accessToken's `fresh` asks for
   a new token after the API called the one it had stale.

   1.15.0 (additive): a sign-in older than the app. A shell's sign-in is a grant written from what its build declared
   then; a newer build declares more, and a refresh never widens a grant — only an authorize round does, which a shell
   never opens by itself. AuthAccount.grantStale says so of the active account, and auth.renew is that round, asked for
   by the person from the page.

   1.16.0 (additive) is the menu's Sign in to Wi-Fi (ProtectStatus.wifiSignIn and blocked, protect.wifiSignIn,
   capability 'wifiSignIn'); nothing here asks for it yet.

   1.17.0 (additive): exits are locations (graphql-api docs/LOCATIONS.md §4.4). An exit's id is its location's id, a
   lowercase uuid: still opaque here, compared and passed back as it is (exit.set, protect.route, exitNode.join).
   ExitRef gains `label`, the location's label (never changes, unique within its owner: what the device's command line
   takes), shown beside its name only from a shell at 1.17.0 or later. exitNode.create makes a location owned by the
   device's owner with its exit on and this machine its member; the cloud picks its label.

   1.18.0 (additive; graphql-api docs/EXIT-REFS.md §3.4): an exit chosen here is one request the engine makes to
   Remote.It, taken or refused at once; the exit itself arrives with the device's settings a few hundred ms after it is
   taken. ProtectStatus.pending is such a choice, taken and not applied yet — its exit and since (when it was made on the
   machine), and protect (true where the choice turns Protect on: exit.set naming an exit, or Protect on alone; false for
   the route alone; absent from an older engine, not known) —, absent otherwise; route stays the one before it until it
   lands, so the page shows the pending exit, never the one it replaces, connecting where Protect is on or turns on.
   Every status a 1.18.0 shell hands the page — a call's answer and the status event alike — carries seq (from 1, only
   increasing within the shell's process, one counter for both) and epoch (random per process): the page keeps the
   highest seq of one epoch, and starts over at another epoch. The event does not leave the page on a state only an
   answer showed: once an answer went out, it sends its next snapshot even where it equals its last. A refusal (BridgeError 'refused') carries reason, its stable word ('policy', 'dormant', …), for
   the page to say in its own words; a word the page does not know is said in the shell's words. Such a request can take
   up to 25 s. A shell before 1.18.0 says neither: the route is the exit, and a refusal is its words alone. */

export const BRIDGE_VERSION = '1.18.0'

export type Capability =
  | 'status' // status() and the 'status' event
  | 'vpn' // vpn.set
  | 'exit' // exit.list, exit.set
  | 'settings' // settings.get, settings.set
  | 'permissions' // permissions.get, permissions.request (phones)
  | 'diagnostics' // diagnostics.save
  | 'registration' // device.register for an installed app waiting for an account
  | 'auth' // auth.* — the shell signs in; the portal starts no flow of its own
  | 'stages' // stages.* — other stages joined beside the home stage (never in a prod build)
  | 'access' // 1.2.0: access.set — Access remote devices; DeviceStatus.access
  | 'protect' // 1.2.0: protect.set, protect.route — remote.it Protect; DeviceStatus.protect
  | 'lanServices' // 1.3.0, deprecated by 'services': lanServices.set; DeviceStatus.lanServices
  | 'services' // 1.4.0: services.set — Allow remote access to services; DeviceStatus.services
  | 'logging' // 1.5.0: logging.get, logging.set — the detailed connection logging
  | 'app' // 1.5.0: app.get, app.set — the app's own preferences for the person (Open at login)
  | 'remove' // 1.5.0: device.remove — take the device off this machine (DeviceStatus.device.removal)
  | 'start' // 1.6.0: device.start — start remote.it again on a machine where it was stopped (engine 'stopped')
  | 'notifications' // 1.8.0: the notification permission, in permissions.get and permissions.request ('permissions')
  | 'localPorts' // 1.9.0: other apps here reach the engine's 127.0.0.1 listeners — a phone offers local ports only with it
  | 'ssh' // 1.12.0: ssh.get, ssh.set — the person's own ssh to the addresses they reach
  | 'exitNode' // 1.12.0: exitNode.list, .join, .create, .leave — offer this machine as an exit; DeviceStatus.exitNode

export type Platform = 'mac' | 'windows' | 'linux' | 'ios' | 'android'
export type Shell = 'menu' | 'capacitor'

export type BridgeInfo = {
  bridgeVersion: string
  platform: Platform
  shell: Shell
  shellVersion: string
  // The home stage: the one this app or package was built for ('prod', 'dev', 'solo', …).
  stage: string
  capabilities: Capability[]
  // 1.2.0: what this machine is called in a sentence ("Mac", "iPhone", "computer"): "All traffic from this Mac …".
  deviceKind?: string
}

export type EngineState = 'starting' | 'online' | 'offline' | 'signedOut' | 'stopped'
export type NetworkKind = 'wifi' | 'wired' | 'cellular' | 'none' | 'unknown'

// An exit to route through: a location whose exit is on, by its id (opaque). kind 'remoteit': one of Remote.It's.
// 1.17.0: label, the location's label.
export type ExitRef = { id: string; name: string; kind: 'device' | 'remoteit'; label?: string }

// 1.18.0: the exit of a choice Remote.It took and the engine has not applied yet, since — when it was made on the
// machine (RFC 3339, to the ms) —, and whether it turns Protect on (absent: not known).
export type ExitPending = ExitRef & { since: string; protect?: boolean }

// 1.2.0: Access remote devices — this machine reaching its devices by name (connectd's subnet setting). locked: the
// machine's administrator holds it.
// 1.5.0 lockedWhy: the administrator's reason, in the shell's words.
export type AccessStatus = { on: boolean; changing?: boolean; error?: string; locked?: boolean; lockedWhy?: string }

// 1.2.0: remote.it Protect — all of this machine's traffic through an exit. route is the exit it routes through, said
// while Protect is off too (the engine keeps it): Protect on goes through it. killSwitch: traffic stops while the exit
// cannot be reached, rather than going out the usual way (always on a desktop; a phone's setting). error: why the
// exit chosen is not used (refused, or another stage's Protect on), or that it cannot be reached. locked: held by the
// machine's administrator (Protect's own control) or its product.
// 1.18.0 pending: an exit chosen here that Remote.It took and the engine has not applied yet; route is still the one
// before it. changing: Protect on and its exit still connecting.
export type ProtectStatus = {
  on: boolean
  route?: ExitRef
  pending?: ExitPending
  changing?: boolean
  error?: string
  killSwitch?: boolean
  locked?: boolean
  lockedWhy?: string // 1.5.0
  // 1.10.0: why this OS account may not choose the exit (the route, or Protect on) here; absent: it may.
  chooseRefusal?: string
}

// 1.4.0: Allow remote access to services — connectd's services setting (1.3.0's lanServices, a phone's, the same
// shape): on, this machine's services — hosts and ports defined as its services (on a phone, hosts on the network it
// is on) — take connections from whoever they are shared with, through it; off, none.
// What keeps them from being reached while it is on: onLocalNetwork false (cellular alone, or no network: there are no
// neighbours to reach), and localNetworkPermission (a phone's Local Network permission, which its dials need; absent
// where the shell has none to ask). error: why the last change was not made, or why it is not working. locked: the
// machine's administrator holds it. The connections themselves are DeviceStatus.served.
export type ServicesStatus = {
  on: boolean
  changing?: boolean
  error?: string
  locked?: boolean
  lockedWhy?: string // 1.5.0
  onLocalNetwork?: boolean
  localNetworkPermission?: PermissionState
}
// 1.3.0's name for it.
export type LanServicesStatus = ServicesStatus

// 1.5.0: what is said of the subnet's IPv4 range, only when there is something to say — off for want of a free range,
// a range shared with another network, a move within the last hour (at: RFC 3339).
export type SubnetRange = {
  noRange?: string
  warning?: string
  moved?: { from: string; to: string; at: string; why?: string }
}

export type DeviceStatus = {
  // 1.18.0: the snapshot's place among every status the shell hands the page, answers and events alike (seq, from 1,
  // only increasing), and the shell process it is of (epoch, 16 hex). Absent before 1.18.0.
  seq?: number
  epoch?: string
  stage: string
  // 1.5.0: owner, since (online since, RFC 3339), package and connectd (versions), and removal — what device.remove is
  // here: 'remove' (this stage's device off this machine) or 'uninstall' (the machine's only one: the app goes too).
  device?: {
    uid: string
    name: string
    dnsName?: string
    owner?: string
    since?: string
    package?: string
    connectd?: string
    removal?: 'remove' | 'uninstall'
  }
  registration?: { name: string; platform: number; pendingAccount?: string }
  engine: EngineState
  signedIn?: { sub: string; email?: string }
  // iOS 1.13: accounts whose device keys the tunnel has confirmed, not pending logins.
  signIns?: { sub: string; email?: string }[]
  vpn: { on: boolean; changing?: boolean; error?: string }
  // The exit traffic goes through while the VPN is on; absent: none (the machine's own internet).
  exit?: ExitRef & { state: 'connecting' | 'up' | 'down'; error?: string }
  subnet?: { on: boolean; domain?: string; ipv4?: string; ipv6?: string; range?: SubnetRange }
  network: NetworkKind
  // This machine's services and the connections open to them through it (a phone's shell): connectd's `served`.
  served?: { service: string; target: string; sessions: number; lastError?: string }[]
  // 1.2.0, with the 'access' and 'protect' capabilities.
  access?: AccessStatus
  protect?: ProtectStatus
  // 1.3.0, with the 'lanServices' capability (deprecated: services).
  lanServices?: LanServicesStatus
  // 1.4.0, with the 'services' capability.
  services?: ServicesStatus
  // 1.5.0: whether remote.it's relay (the websocket setting) carries this device's traffic now.
  relay?: { using: boolean }
  // 1.10.0: the local ports that answer this OS account — every one, to the machine's administrator. Absent: not said.
  ports?: ListedPort[]
  // 1.12.0, with 'exitNode' and 'ssh'.
  exitNode?: ExitNodeStatus
  ssh?: SshState
}

/* 1.10.0: a local port of the machine as the daemon lists it to the caller's OS account (connectd control/client
   status.go Port). id is the initiator's (graphql's LocalPort.initiatorId), target the service's id, bind as served,
   tls the name it is served under, state the initiator's: armed, active, refused, bind-failed, rejected. Whose it is:
   scope 'machine', every account's; 'account', person's (email theirs where the daemon knows it), yours the caller's
   own. To the administrator alone: another person's, and one that answers no one (noOne: its person is signed in on no
   account here, or a scope the daemon does not serve). */
export type ListedPort = {
  id: string
  port: number
  bind: string
  proto: 'tcp' | 'udp' | string
  target: string
  tls?: string
  state: string
  scope: 'machine' | 'account' | string
  person?: string
  email?: string
  yours?: boolean
  noOne?: boolean
}

/* 1.12.0: "Use this machine as an exit" as the shell has it. held: why this account may not here — 'viewer' (it may
   not change remote.it here), 'forbidden' (the administrator forbids exits on this machine), 'portal' (the
   administrator keeps it to the portal); absent: it may. lanLocal: this machine decides whether an exit's users reach
   its own local network (its administrator keeps its exit node local), whatever the exit's setting says. */
export type ExitNodeStatus = { held?: 'viewer' | 'forbidden' | 'portal' | string; lanLocal?: boolean }

// One of the owner's locations with its exit on, to join as its member: its devices, those in service, the devices
// using it, whether none is in service (dormant), and whether its users reach the local network of each of its devices
// (lan, the location's setting).
export type ExitNodeExit = {
  id: string
  name: string
  devices: number
  inService: number
  users: number
  dormant: boolean
  lan: boolean
}

// A check that keeps a device joining from service, in the cloud's words: passed; pending, waiting on what comes by
// itself; else failed, something to put right.
export type ExitNodeCheck = { name: string; passed: boolean; pending: boolean; reason: string }

// The location this machine serves as a member: its state there ('active', 'draining', 'retired'), joining until its
// checks pass, its LAN open, and the checks — after a join or a create.
export type ExitNodeRuns = {
  id: string
  name: string
  state: 'active' | 'draining' | 'retired' | string
  joining: boolean
  lan: boolean
  checks?: ExitNodeCheck[] | null
}

export type ExitNodeList = { exits: ExitNodeExit[] | null; runs: ExitNodeRuns | null }
// created: the cloud made the location; turnedOn: the engine turned the machine's exit node on itself (its administrator
// keeps it local).
export type ExitNodeJoined = {
  exit: { id: string; name: string }
  runs: ExitNodeRuns
  created: boolean
  turnedOn: boolean
}

// left: the location the machine served; turnedOff: the engine turned the machine's exit node off itself (its administrator
// keeps it local).
export type ExitNodeLeft = { left: { id: string; name: string }; turnedOff?: boolean }

// 1.12.0: the person's own ssh to the addresses they reach. needsSignIn: they are not signed in here, and it changes
// only once they are.
export type SshState = { on: boolean; needsSignIn?: boolean }

export type SettingValue = string | number | boolean | null

// Settings by their connectd names (device-package docs/device-settings.md): exit_node, services, printers, …
// `source` says who set the value standing now: either side sets, the newer stands. From connectd's `from`: `local`,
// `config` (the machine's configuration file) and `policy` → 'machine'; `cloud` → 'cloud'; anything else → 'default'.
// `locked`: the machine may not change it — connectd's `control` is `off`, `on` or `cloud` (or a value it fixes), or
// `from` is `policy`.
// 1.5.0: lockedWhy, the administrator's reason it is locked; overridden, a change made here that the portal's newer one
// replaced, said by the shell.
export type DeviceSetting = {
  name: string
  value: SettingValue
  source: 'machine' | 'cloud' | 'default'
  locked?: boolean
  lockedWhy?: string
  overridden?: string
  // An app's setting (its id, remoteit.console): its state as the daemon has it (connectd's client.Setting.App) —
  // running, starting, unavailable or disabled, the version it holds, and why ("Turned off on this device by its
  // administrator"). `remoteit-device set <id> off` disables it, `on` enables it.
  app?: DeviceSettingApp
}

export type DeviceSettingApp = { state: 'running' | 'starting' | 'unavailable' | 'disabled' | string; version?: string; detail?: string }

// 1.5.0: the app's own preferences for the person on this machine — the machine's, not a stage's, so every stage's
// page shows them alike. openAtLogin absent where the app keeps no login item itself.
export type AppPrefs = { openAtLogin?: { on: boolean; pending?: boolean; error?: string } }

// 1.5.0: the detailed connection logging (a line a second for each connection in the log), until remote.it restarts.
export type LoggingState = { detailed: boolean; error?: string }

// notifications (1.8.0) only where the shell offers 'notifications'.
export type PermissionName = 'localNetwork' | 'vpnConfiguration' | 'notifications'
export type PermissionState = 'granted' | 'denied' | 'notAsked' | 'unknown'

// grantStale (1.15.0), of the active account: the shell's kept sign-in for it was written from another declaration than
// this build of the shell makes, so the API refuses what the build added until auth.renew. Absent: not stale.
export type AuthAccount = { sub: string; email?: string; name?: string; active: boolean; grantStale?: boolean }

export type StageStatus = {
  stage: string
  joined: boolean
  signedIn?: { sub: string; email?: string }
  registration?: { name: string; platform: number; pendingAccount?: string }
  engine: EngineState
}

export type BridgeErrorCode =
  | 'unsupported' // no such method, or its capability is not offered
  | 'notSignedIn'
  | 'refused' // the machine's policy, or a person without the right
  | 'busy' // another change is in progress (a VPN starting)
  | 'unavailable' // the engine is not running
  | 'cancelled' // the person cancelled (a sign-in, a permission prompt)
  | 'failed'

/* reason (1.18.0): a refusal's stable word, where it has one — Remote.It's for an exit chosen here ('policy',
   'own-location', 'not-allowed', 'no-such-exit', 'exit-off', 'dormant', 'not-an-exit', 'no-one-behind',
   'cloud-control', 'product-lock', 'out-of-order', 'unsigned', and words added later), or the engine's own ('offline',
   'not-taken', and 'no-answer': asked, and Remote.It did not answer in time — no refusal; nothing taken as far as the
   device knows, though Remote.It may still take it), or Remote.It's limit on how often a device changes its exit
   ('too-often'). The message is the shell's words for it, said where the page does
   not know the word. */
export class BridgeError extends Error {
  constructor(public code: BridgeErrorCode, message?: string, public reason?: string) {
    super(message || code)
    this.name = 'BridgeError'
  }
}

// Every method: its args and its result. Both shells implement exactly these.
export type BridgeMethods = {
  info: { args: {}; result: BridgeInfo }
  status: { args: {}; result: DeviceStatus }
  // 1.0: the menu's Protect, a phone's packet tunnel; a page with 'access' and 'protect' uses those.
  'vpn.set': { args: { on: boolean }; result: DeviceStatus }
  // 1.2.0: Access remote devices on or off. A phone starts its tunnel for it, and stops it when Protect is off too.
  'access.set': { args: { on: boolean }; result: DeviceStatus }
  // 1.2.0: Protect on — through protect.route, the exit it routes through ('refused' when there is none yet and more
  // than one to choose from) — or off, that exit kept. A phone starts its tunnel for it, and stops it when Access is off.
  'protect.set': { args: { on: boolean }; result: DeviceStatus }
  // 1.2.0: the exit Protect routes through: with Protect on the exit changes to it; off, it is kept for when Protect
  // is turned on, and nothing else changes.
  'protect.route': { args: { id: string }; result: DeviceStatus }
  // 1.3.0, deprecated by services.set: Allow remote access to services on the network on or off. A phone starts its tunnel
  // for it and asks for the Local Network permission as it turns on; off, it stops the tunnel when Access and Protect
  // are off too.
  'lanServices.set': { args: { on: boolean }; result: DeviceStatus }
  // 1.4.0: Allow remote access to services on or off (connectd's services). A phone starts its tunnel for it and asks
  // for the Local Network permission as it turns on, and stops the tunnel when Access and Protect are off too; on a
  // desktop it is the setting alone. lanServices.set (1.3.0) is the same, deprecated.
  'services.set': { args: { on: boolean }; result: DeviceStatus }
  'exit.list': { args: {}; result: ExitRef[] }
  'exit.set': { args: { id: string | null }; result: DeviceStatus }
  'settings.get': { args: {}; result: DeviceSetting[] }
  'settings.set': { args: { name: string; value: SettingValue }; result: DeviceSetting }
  'permissions.get': {
    args: {}
    result: Record<'localNetwork' | 'vpnConfiguration', PermissionState> & { notifications?: PermissionState }
  }
  'permissions.request': { args: { name: PermissionName }; result: PermissionState }
  'diagnostics.save': { args: {}; result: { saved: boolean; where?: string } }
  // An access token for the API, from the shell's sign-in; the shell keeps the refresh token and the DPoP key.
  // `resource` absent: the stage's API. expiresAt is the token's expiry in seconds since the epoch (a JWT's exp).
  // `fresh`: a new token, not one the shell holds — the API refused the one it had as made before the session changed
  // (STALE_SESSION). A shell that does not know it ignores it.
  'auth.accessToken': {
    args: { resource?: string; scope?: string; fresh?: boolean }
    result: { accessToken: string; expiresAt: number; tokenType: 'Bearer' | 'DPoP' }
  }
  // A DPoP proof for one request, made with the shell's key (only where the token is DPoP).
  'auth.dpopProof': { args: { method: string; url: string; accessToken: string }; result: { proof: string } }
  'auth.accounts': { args: {}; result: AuthAccount[] }
  // deviceName: what to call this machine where the first sign-in registers it (a phone; iOS gives an app only
  // "iPhone"). A shell that registers nothing ignores it.
  'auth.signIn': { args: { addAccount?: boolean; deviceName?: string }; result: AuthAccount }
  'auth.switch': { args: { sub: string }; result: AuthAccount }
  'auth.signOut': { args: { sub?: string }; result: {} }
  // A session upgrade (an org's SSO, or a stronger sign-in) opened in the surface the shell signs in with, so the sign-in
  // session's cookie is there: the system browser on a desktop, ASWebAuthenticationSession (not ephemeral) on iOS, the
  // sign-in's Custom Tab on Android. Resolves once the person is back (`returned`), or once it is open where the shell
  // cannot tell (`opened`): the page then reads the account again when it is looked at.
  'auth.upgrade': { args: { url: string }; result: { returned: boolean } }
  // 1.15.0: one authorize round for the active account, in the surface the shell signs in with and naming it
  // (login_hint, no prompt), so its grant is written again from this build's declaration; the person stays signed in.
  // `renewed`: the grant was replaced — the shell has dropped the tokens it held and sends the auth event, the active
  // account no longer grantStale. Not renewed: the round was not finished there, or the browser answered as someone
  // else, and nothing changed. 'busy': a sign-in or renewal the shell opened earlier is still waiting in the browser.
  'auth.renew': { args: {}; result: { renewed: boolean } }
  // 1.5.0
  'logging.get': { args: {}; result: LoggingState }
  'logging.set': { args: { detailed: boolean }; result: LoggingState }
  'app.get': { args: {}; result: AppPrefs }
  'app.set': { args: { openAtLogin: boolean }; result: AppPrefs }
  // The shell asks the person, then an administrator; removed false when either said no.
  'device.register': { args: { code?: string; name: string; accountId: string }; result: string }
  'device.remove': { args: {}; result: { removed: boolean } }
  // 1.6.0: remote.it started again where it was stopped; nothing to do while it runs.
  'device.start': { args: {}; result: DeviceStatus }
  // 1.12.0
  'ssh.get': { args: {}; result: SshState }
  'ssh.set': { args: { on: boolean }; result: SshState }
  // The cloud's answers, through the engine; join and create are confirmed by the machine's administrator first.
  'exitNode.list': { args: {}; result: ExitNodeList }
  'exitNode.join': { args: { id: string }; result: ExitNodeJoined }
  // A new location with its exit on, this machine its member. name: the location's; absent or empty, "<device> exit".
  'exitNode.create': { args: { name?: string }; result: ExitNodeJoined }
  // Out of the location it serves: no administrator asked; the cloud refuses while it serves others through it.
  'exitNode.leave': { args: {}; result: ExitNodeLeft }
  'stages.list': { args: {}; result: StageStatus[] }
  'stages.join': { args: { stage: string }; result: StageStatus }
  'stages.leave': { args: { stage: string }; result: {} }
  'stages.signIn': { args: { stage: string }; result: StageStatus }
}

export type BridgeMethod = keyof BridgeMethods

export type BridgeEvents = {
  status: DeviceStatus
  settings: DeviceSetting[]
  // The shell's sign-in changed (signed in, out, switched, or the session ended): the portal reads auth.* again.
  auth: { active?: AuthAccount }
  stages: StageStatus[]
  // 1.7.0: info()'s answer, changed — what the shell offers now.
  info: BridgeInfo
}

export type BridgeEvent = keyof BridgeEvents

// What a shell's transport provides; thisDevice wraps it.
export interface BridgeTransport {
  call<M extends BridgeMethod>(method: M, args: BridgeMethods[M]['args']): Promise<BridgeMethods[M]['result']>
  on<E extends BridgeEvent>(event: E, listener: (payload: BridgeEvents[E]) => void): () => void
}

/** info as compared for a change: the same value in one form — its keys in order, its capabilities as a set. */
export const infoKey = (info: BridgeInfo): string =>
  JSON.stringify(
    Object.keys(info)
      .sort()
      .map(k => [k, k === 'capabilities' ? [...info.capabilities].sort() : (info as any)[k]])
  )

export class ThisDevice {
  private current: BridgeInfo
  private infoListeners = new Set<(info: BridgeInfo) => void>()
  private following = false

  constructor(private transport: BridgeTransport, info: BridgeInfo) {
    this.current = info
  }

  /** What the shell is and offers now: as it last said (1.7.0's info event), never only as it said at boot. */
  get info(): BridgeInfo {
    return this.current
  }

  has(capability: Capability) {
    return this.current.capabilities.includes(capability)
  }

  /** Keeps info current: the shell's info event, and info asked once more now that the event is listened for. Once;
   *  never with a shell of another major version, whose bridge the page does not use. */
  follow() {
    if (this.following || !this.compatible) return
    this.following = true
    this.transport.on('info', info => this.update(info))
    this.transport.call('info', {}).then(
      info => this.update(info),
      () => {}
    )
  }

  /** Told whenever info changes; returns the way to stop. */
  onInfo(listener: (info: BridgeInfo) => void) {
    this.infoListeners.add(listener)
    return () => {
      this.infoListeners.delete(listener)
    }
  }

  private update(info: BridgeInfo) {
    if (!info || !Array.isArray(info.capabilities) || infoKey(info) === infoKey(this.current)) return
    this.current = info
    for (const listener of [...this.infoListeners]) listener(info)
  }

  // Whether this page can run against the shell's bridge at all (the majors match).
  get compatible() {
    return major(this.info.bridgeVersion) === major(BRIDGE_VERSION)
  }

  /** Whether the shell's bridge has what `version` of it added: this page's major, and that minor or a later one. */
  since(version: string) {
    return this.compatible && minor(this.info.bridgeVersion) >= minor(version)
  }

  call<M extends BridgeMethod>(method: M, args: BridgeMethods[M]['args']) {
    return this.transport.call(method, args)
  }

  on<E extends BridgeEvent>(event: E, listener: (payload: BridgeEvents[E]) => void) {
    return this.transport.on(event, listener)
  }
}

const major = (version: string) => version.split('.')[0]
const minor = (version: string) => Number(version.split('.')[1]) || 0

// A shell's transport registers itself at boot (thisDeviceHttp.ts on a desktop, thisDeviceCapacitor.ts on a phone);
// none registered: a plain browser, and thisDevice is absent.
let detect: (() => Promise<BridgeTransport | undefined>) | undefined
let resolved: Promise<ThisDevice | undefined> | undefined
let known: ThisDevice | null | undefined

export function registerBridgeTransport(find: () => Promise<BridgeTransport | undefined>) {
  detect = find
  resolved = undefined
  known = undefined
}

export function thisDevice(): Promise<ThisDevice | undefined> {
  if (!resolved) {
    resolved = (async () => {
      const transport = await detect?.().catch(() => undefined)
      if (!transport) return undefined
      const info = await transport.call('info', {}).catch(() => undefined)
      if (!info) return undefined
      const device = new ThisDevice(transport, info)
      device.follow()
      return device
    })()
    const asked = resolved
    asked.then(d => resolved === asked && (known = d ?? null))
  }
  return resolved
}

/** thisDevice's answer once it has one — null where there is none — else undefined: for a first render that must not
 *  wait a turn for an answer the boot already has (the sign-in asks it before anything draws). */
export const thisDeviceKnown = (): ThisDevice | null | undefined => known
