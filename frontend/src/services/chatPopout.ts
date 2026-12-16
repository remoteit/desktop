// import type only: the chat model value-imports this service (signout
// broadcast), so a value import here would create a runtime cycle
import type { ChatTranscriptMessage } from '../models/chat'
// Shared with electron/src/ElectronApp.ts, which allows and sizes the window
import { CHAT_POPOUT_PARAM, CHAT_POPOUT_SIZE } from '@common/constants'
import { EMBEDDED } from '../constants'

/**
 * Chat popout: the panel moves into its own window (same bundle, boot flag)
 * and the conversation hands off over a BroadcastChannel. This module owns
 * the flag, the channel, and the protocol; it never imports the store —
 * callers inject handlers (avoids store/model import cycles).
 */
const OWNER_KEY = 'chatPopoutOwner'
// Rides beside CHAT_POPOUT_PARAM: the ACCOUNT SCOPE the opening window ran under. Frontend-only —
// Electron's window-open handler keys on CHAT_POPOUT_PARAM alone — so it lives here, not in common.
const SCOPE_PARAM = 'chatPopoutScope'

// Captured at module-evaluation time, before any routing can touch the URL

const bootQuery = new URLSearchParams(window.location.search)
export const isChatPopout = bootQuery.has(CHAT_POPOUT_PARAM)
// The popout's identity — the flag's value ties it to the one tab that opened
// it. Every main tab hears the shared channel, so directed messages carry
// this id and non-owner tabs ignore them.
const popoutId = bootQuery.get(CHAT_POPOUT_PARAM) || ''
/* The account scope of the window that opened this popout — the store's initial accounts.activeId
   (store.ts). The popout persists nothing, so without it every org-scoped read — the chat's org
   above all — would fall back to the PERSONAL account, and the popout's turns would name a
   different org than the opener's. User-controlled like the rest of the URL, and safe that way:
   a scope the user is no member of is cleared again by accounts.parse. */
export const popoutScopeId = bootQuery.get(SCOPE_PARAM) || ''
// Rides beside it too: the ACCOUNT the opening tab is (services/oidc oidcAccountKey), which the popout binds to at boot
// (oidcBootTab) — a popout acts as its opener's account, whatever the browser's default is.
const ACCOUNT_PARAM = 'chatPopoutAccount'
export const popoutAccountKey = bootQuery.get(ACCOUNT_PARAM) || ''

// Per-tab (sessionStorage survives a reload of the owning tab, but no other
// tab has it): the id of the popout this tab opened, by the account it opened it as. A tab switched to another account
// pairs with that account's popout only; the one it opened as the first goes on as that account, is nothing of this
// one's, and is its again once the tab is switched back.
type Owners = { [account: string]: string }
const owners = (): Owners => {
  const raw = window.sessionStorage.getItem(OWNER_KEY)
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object') return parsed as Owners
  } catch {
    /* a bare id, from a build before popouts were per account: the account-less one's */
  }
  return { '': raw }
}
const ownerId = (account: string | undefined): string | null => owners()[account ?? ''] ?? null
/* Messages name the account they are of (each window's: the opener's tab account, the popout's own), and a window
   hears only its own account's. One naming none — a window of a build before accounts — is no account's: a window that
   has an account takes no transcript from it, nor gives one; the chat stays where it is. */
const otherAccount = (message: { account?: string }, mine: string | undefined) =>
  (message.account || '') !== (mine || '')

export type ChatHandoff = {
  messages: ChatTranscriptMessage[]
  conversationId: string
  title: string
}

// Every message except the broadcast 'signout' is directed: it carries the
// popout's id so only the owning tab and its popout react to each other
type PopoutMessage = { account?: string } & (
  | { type: 'hello'; id: string }
  | { type: 'adopt'; id: string; payload: ChatHandoff }
  | { type: 'handback'; id: string; payload: ChatHandoff }
  | { type: 'ping'; id: string }
  | { type: 'alive'; id: string }
  | { type: 'signout' }
)

export type PopoutMainHandlers = {
  /** This tab's account key (services/oidc oidcTabAccountKey): the popout it pairs with is that account's. */
  account: () => string | undefined
  getHandoff: () => ChatHandoff
  /** handback arrived: apply the transcript and reopen the dock */
  adopt: (payload: ChatHandoff) => void
  /** popout said hello: hide the dock */
  onPopoutOpened: () => void
  /** popout vanished without a handback: reopen the dock as-is */
  onPopoutLost: () => void
  /** boot reconciliation: does a popout exist right now? */
  onPresence: (present: boolean) => void
}

export type PopoutWindowHandlers = {
  /** The account this popout actually acts as (its tab account's key): what its messages name, so an opener of another
   *  account never takes or gives it a transcript. */
  account: () => string | undefined
  adopt: (payload: ChatHandoff) => void
  getHandoff: () => ChatHandoff
  onSignout: () => void
}

const CHANNEL = 'remoteit-chat-popout'
const WINDOW_NAME = 'remoteit-chat'
const WINDOW_FEATURES = `popup=yes,width=${CHAT_POPOUT_SIZE.width},height=${CHAT_POPOUT_SIZE.height}`
const POLL_INTERVAL = 2000
const PRESENCE_TIMEOUT = 500

const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL) : null
const post = (message: PopoutMessage) => channel?.postMessage(message)
/* The whole handoff rides the channel. Without it a popout would open, never say hello, never be
   adopted, and neither window could hand the transcript back — so the action is not offered. Nor in the portal the menu
   app embeds: its window opens no other, and its server answers no address but the page's own. */
export const chatPopoutSupported = channel !== null && !EMBEDDED

let popoutWindow: Window | null = null
let pollTimer: number | undefined
let aliveResolve: ((alive: boolean) => void) | null = null
let missedPings = 0
let suppressHandback = false

/* One liveness probe: resolves true on the popout's 'alive' reply, false
   after PRESENCE_TIMEOUT. The boot presence check and the crash-net poll
   both await this instead of threading shared timing flags. */
const pingPopout = (id: string, account: string | undefined): Promise<boolean> =>
  new Promise(resolve => {
    aliveResolve?.(false) // a superseded probe counts as unanswered
    aliveResolve = alive => {
      aliveResolve = null
      resolve(alive)
    }
    post({ type: 'ping', id, account })
    window.setTimeout(() => aliveResolve?.(false), PRESENCE_TIMEOUT)
  })

/* ---------- main-window side ---------- */

/* `scope` is the opener's account scope (accounts.activeId, or the user for the personal
   account) — see popoutScopeId for why the popout needs it handed over at boot. */
/* `account`: the opener's account key (services/oidc oidcTabAccountKey). */
export function openChatPopout(scope?: string, account?: string): boolean {
  if (!chatPopoutSupported) return false // no handoff possible (the button is hidden; this is the backstop)
  // Reuse the stored id so re-clicking Pop out re-targets the same named
  // window instead of orphaning it under a new identity
  const id = ownerId(account) || crypto.randomUUID().slice(0, 8)
  const query = new URLSearchParams({ [CHAT_POPOUT_PARAM]: id })
  if (scope) query.set(SCOPE_PARAM, scope)
  if (account) query.set(ACCOUNT_PARAM, account)
  // Name the window PER OWNER so a re-click from THIS tab reuses only its own popup. A single
  // constant name let a second main tab's window.open reuse and navigate the first tab's popup,
  // orphaning the first tab's handle (its dock never restored, its ping never sent).
  const opened = window.open(`${window.location.origin}/?${query}`, `${WINDOW_NAME}-${id}`, WINDOW_FEATURES)
  if (!opened) return false // popup blocked — dock stays; hello never arrives
  window.sessionStorage.setItem(OWNER_KEY, JSON.stringify({ ...owners(), [account ?? '']: id }))
  popoutWindow = opened
  return true
}

export function initChatPopoutMain(handlers: PopoutMainHandlers): () => void {
  if (!channel) return () => {}
  const listener = (event: MessageEvent<PopoutMessage>) => {
    const message = event.data
    // Only the tab that owns this popout speaks its protocol; every other
    // tab hears the channel too and must not adopt, hide its dock, or poll
    const account = handlers.account()
    if (message.type === 'signout' || otherAccount(message, account) || message.id !== ownerId(account)) return
    switch (message.type) {
      case 'hello':
        post({ type: 'adopt', id: message.id, account, payload: handlers.getHandoff() })
        handlers.onPopoutOpened()
        startPolling(handlers)
        break
      case 'handback':
        stopPolling()
        handlers.adopt(message.payload)
        break
      case 'alive':
        aliveResolve?.(true)
        break
    }
  }
  channel.addEventListener('message', listener)
  return () => {
    channel.removeEventListener('message', listener)
    stopPolling()
  }
}

/* Ask whether a popout survives from a previous page load; corrects a stale
   persisted poppedOut flag either way */
export function checkPopoutPresence(handlers: PopoutMainHandlers): void {
  const account = handlers.account()
  const id = ownerId(account)
  if (!channel || !id) {
    // Not this tab's popout (or no channel) — treat as absent for this tab
    handlers.onPresence(false)
    return
  }
  pingPopout(id, account).then(present => {
    handlers.onPresence(present)
    if (present) startPolling(handlers)
  })
}

/** `account`: the account signing out (its key); only that account's popouts close. */
export function broadcastChatSignout(account?: string): void {
  post({ type: 'signout', account })
  // The popout is being closed deliberately — a lagging poll must not
  // race in afterward and report it lost into freshly-reset state.
  stopPolling()
}

/* Crash net: a popout that dies without beforeunload still restores the
   dock. Uses the window handle when we have one (same page load), pings
   otherwise (main was reloaded while popped out). Two consecutive missed
   replies are required before declaring it lost, so one slow reply doesn't
   false-positive. */
function startPolling(handlers: PopoutMainHandlers) {
  if (pollTimer) return
  missedPings = 0
  pollTimer = window.setInterval(() => {
    if (popoutWindow) {
      if (popoutWindow.closed) lost(handlers)
      return
    }
    const account = handlers.account()
    pingPopout(ownerId(account) || '', account).then(alive => {
      if (!pollTimer) return
      if (alive) missedPings = 0
      else if (++missedPings >= 2) lost(handlers)
    })
  }, POLL_INTERVAL)
}

function stopPolling() {
  if (pollTimer) window.clearInterval(pollTimer)
  pollTimer = undefined
  popoutWindow = null
  missedPings = 0
}

function lost(handlers: PopoutMainHandlers) {
  stopPolling()
  handlers.onPopoutLost()
}

/* ---------- popout-window side ---------- */

export function initChatPopoutWindow(handlers: PopoutWindowHandlers): () => void {
  if (!channel) return () => {}
  const messageListener = (event: MessageEvent<PopoutMessage>) => {
    const message = event.data
    // Directed messages must come from the owning tab; sign-out is broadcast, to one account's popouts
    if (otherAccount(message, handlers.account())) return
    if (message.type !== 'signout' && message.id !== popoutId) return
    switch (message.type) {
      case 'adopt':
        // Main's copy is authoritative at hand-off; until it arrives the
        // window shows its own boot-time transcript
        handlers.adopt(message.payload)
        break
      case 'ping':
        post({ type: 'alive', id: popoutId, account: handlers.account() })
        break
      case 'signout':
        suppressHandback = true // sign-out clears the transcript; nothing to hand back
        handlers.onSignout()
        break
    }
  }
  const beforeUnloadListener = () => {
    if (!suppressHandback)
      post({ type: 'handback', id: popoutId, account: handlers.account(), payload: handlers.getHandoff() })
  }
  channel.addEventListener('message', messageListener)
  window.addEventListener('beforeunload', beforeUnloadListener)
  post({ type: 'hello', id: popoutId, account: handlers.account() })
  return () => {
    channel.removeEventListener('message', messageListener)
    window.removeEventListener('beforeunload', beforeUnloadListener)
  }
}

/** `account`: the account this popout acts as (PopoutWindowHandlers.account). */
export function popIn(payload: ChatHandoff, account?: string): void {
  post({ type: 'handback', id: popoutId, account, payload })
  suppressHandback = true // beforeunload would duplicate it (harmless but noisy)
  window.close()
}
