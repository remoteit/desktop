import { useMemo } from 'react'
import { useSelector, useDispatch } from 'react-redux'
import { useLocation } from 'react-router-dom'
import { State, Dispatch } from '../store'
import { selectUserLimitsLookup } from '../selectors/organizations'
import browser from '../services/browser'
import { selectChatPreview } from '../models/chatSample'
import { useViewportSelect, useViewportWiderThan } from './useViewportWidth'
import { onNavPage } from '../helpers/navSections'
import {
  CHAT_FEATURE,
  CHAT_AGENT_GUIDE,
  CHAT_PANEL_WIDTH_MIN,
  CHAT_PANEL_WIDTH_MAX,
  CHAT_MIN_CONTENT_WIDTH,
  HIDE_SIDEBAR_WIDTH,
  HIDE_TWO_PANEL_WIDTH,
  SHOW_TRIPLE_PANEL_WIDTH,
  MOBILE_WIDTH,
  SIDEBAR_WIDTH,
  ORGANIZATION_BAR_WIDTH,
} from '../constants'

/* Whether the Remote.It AI chat exists for this user at all — the single gate the chat
   button, the docked column and everything the panel loads hang off. Nothing chat-related
   mounts without it, so a user without the feature makes no agent requests.

   It is a LICENSE feature, but unlike tagging/saml/roles it follows the SIGNED-IN USER,
   not the account you are viewing: the ai-agent add-on licence (Admin → Add-ons) is
   granted to a person, so switching to an organization neither grants nor takes away the
   chat. Only the Test UI preview below skips this gate — not a dev build, not the AI portal. A user holding it
   can still switch the feature off in Test Settings → Features, and one without it has
   no row there. */
export const selectChatLicensed = (state: State): boolean => !!selectUserLimitsLookup(state)[CHAT_FEATURE]

export const selectChatEnabled = (state: State): boolean => selectChatLicensed(state) || selectChatPreview(state)

/* Previewed without the licence, the health probe only reports the refusal, which hides the intro and the
   composer under review. A send still reaches the agent and shows its answer. */
export const selectChatProbesHealth = (state: State): boolean => selectChatLicensed(state) || !selectChatPreview(state)

export const useChatEnabled = (): boolean => useSelector(selectChatEnabled)

/* The Agent page is the chat itself, so the side panel stands aside while it shows. */
const useAgentPage = (): boolean => onNavPage('agent', useLocation().pathname)

/* The chat is showing in this window — on the Agent page or in the side panel — and isn't popped out into its own. */
export const useChatShown = (): boolean => {
  const page = useAgentPage()
  return useSelector((state: State) => (state.ui.chatOpen || page) && !state.ui.chatPoppedOut)
}

/* The side panel is showing: the person opened it, it isn't popped out, and the Agent page isn't up. */
export const useChatOpen = (): boolean => {
  const page = useAgentPage()
  return useSelector((state: State) => state.ui.chatOpen && !state.ui.chatPoppedOut) && !page
}

/* The chat button's contract for the header and the mobile bottom bar. Using it finishes the tour step
   aimed at it: the bottom-bar bubble wraps only the icon, so taps beside it never reached its dismiss. */
export const useChatToggle = () => {
  const enabled = useChatEnabled()
  const page = useAgentPage()
  const poppedOut = useSelector((state: State) => state.ui.chatPoppedOut)
  // Still open while it stands aside for the Agent page: a phone tab picked from there must close it, or it returns over that tab.
  const open = useSelector((state: State) => state.ui.chatOpen) && enabled && !poppedOut
  const dispatch = useDispatch<Dispatch>()
  const toggle = () => {
    dispatch.ui.pop(CHAT_AGENT_GUIDE)
    dispatch.ui.setPersistent({ chatOpen: !open })
  }
  return { show: enabled && !poppedOut && !page, open, toggle }
}

/* The widest the chat column may be dragged: whatever the window holds once the
   content keeps CHAT_MIN_CONTENT_WIDTH. The sidebar does not cap the drag — the layout
   breakpoints below measure the REMAINING width, so a chat dragged wide collapses the
   sidebar into the hamburger exactly as narrowing the window would. This is also what
   keeps the column docked as the WINDOW shrinks: the chat gives up its own width first,
   down to CHAT_PANEL_WIDTH_MIN, rather than the app flipping to a full-screen chat. */
// Two ceilings: what the window can spare, and what the transcript can actually use.
// The floor wins over both — a window too small for either still gets a usable column.
export const chatMaxWidth = (viewport: number): number =>
  Math.max(CHAT_PANEL_WIDTH_MIN, Math.min(CHAT_PANEL_WIDTH_MAX, viewport - CHAT_MIN_CONTENT_WIDTH))

/* Width the docked chat column occupies — single source for the fit-check
   below, App's reserved layout width, and ChatPanel's rendered width. The
   stored width is clamped to what fits, so a column dragged wide on a large
   display still docks (narrower) on a small one instead of sticking as an
   overlay the user has no handle to resize. */
const chatWidthFor = (stored: number, viewport: number): number =>
  Math.min(Math.max(stored, CHAT_PANEL_WIDTH_MIN), chatMaxWidth(viewport))
export const useChatWidth = (): number => {
  const stored = useSelector((state: State) => state.ui.chatWidth)
  return useViewportSelect(w => chatWidthFor(stored, w))
}

/* Whether the open chat reserves layout width (docked) or covers the app as an
   overlay. Taking the whole screen is a PHONE behaviour, not a small-window one:
   a narrow desktop window keeps the column and lets the chat and the content share
   what there is. On a real screen the chat is always a column — it is resized by
   dragging its edge, not by a maximize toggle. The threshold is DERIVED — the window must hold the column at its minimum and the
   content at its minimum — rather than borrowed from the two-panel breakpoint, which
   is what used to un-dock the chat on windows as wide as 1150px. Deliberately
   independent of the chat's CURRENT width: gating docking on the width that docking
   determines is what let the panel flip out from under a drag. */
export const useChatDocked = (): boolean => {
  const enabled = useChatEnabled()
  const open = useChatOpen()
  const fits = useViewportWiderThan(CHAT_PANEL_WIDTH_MIN + CHAT_MIN_CONTENT_WIDTH)
  return enabled && open && !browser.isMobile && fits
}

/* The layout's breakpoints, measured against the width the app actually has left: the
   window minus the docked chat column. Every breakpoint (sidebar, single/triple panel,
   mobile) measures THIS instead of the raw window, so docking the chat reflows the app
   the same way shrinking the window does. Consistency is arithmetic, not luck: docked
   guarantees HIDE_TWO_PANEL_WIDTH remains, and a visible sidebar implies more than
   HIDE_SIDEBAR_WIDTH remains — which more than covers sidebar chrome plus a panel.
   Subscribed as the packed answer, so App re-renders when a breakpoint flips, not on
   every frame of a resize or a chat drag. */
export const useLayoutBreakpoints = () => {
  const docked = useChatDocked()
  const stored = useSelector((state: State) => state.ui.chatWidth)
  const packed = useViewportSelect(w => layoutBreakpoints(docked ? w - chatWidthFor(stored, w) : w))
  return useMemo(
    () => ({
      hideSidebar: !!(packed & 1),
      singlePanel: !!(packed & 2),
      triplePanel: !!(packed & 4),
      mobile: !!(packed & 8),
    }),
    [packed]
  )
}

/* max-width media query semantics (≤) against the effective width — shared by App
   and the components that mirror its sidebar breakpoint (Header, AvatarMenu…) */
export const useHideSidebar = (): boolean => useLayoutBreakpoints().hideSidebar

/* Width of the left chrome (sidebar + org bar) the layout reserves — App's sidePanelWidth, the
   chrome the content panels share their row with, and the chat overlay's left edge. The docked
   chat is NOT in that row (it is a column beside the whole app side) and must not be counted:
   the panels' own parent already excludes it, and adding it back subtracted the chat twice,
   which drove their max width below their minimum and froze the drag. */
export const useSidebarWidth = (showOrgs: boolean): number => {
  const hideSidebar = useHideSidebar()
  return hideSidebar ? 0 : SIDEBAR_WIDTH + (showOrgs ? ORGANIZATION_BAR_WIDTH : 0)
}

/* The app reads the chat's width ONLY through these thresholds — the sidebar collapsing,
   one panel or two or three, phone size. Nothing downstream wants the pixel value, so a
   drag has to publish once per threshold it crosses rather than once per frame. Packed
   into one number purely so two widths can be compared for "same layout" in a line. */
export const layoutBreakpoints = (effectiveWidth: number): number =>
  (effectiveWidth <= HIDE_SIDEBAR_WIDTH ? 1 : 0) +
  (effectiveWidth <= HIDE_TWO_PANEL_WIDTH ? 2 : 0) +
  (effectiveWidth >= SHOW_TRIPLE_PANEL_WIDTH ? 4 : 0) +
  (effectiveWidth <= MOBILE_WIDTH ? 8 : 0)
