import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { openChatPopout } from './chatPopout'

/* The popout is a second window of the same bundle, told who it is — and, since round 4,
   which account it is for — entirely through its URL. These pin that contract at the source. */
describe('chatPopout — openChatPopout', () => {
  beforeEach(() => window.sessionStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  it('names the window per owning tab and hands the account scope over in the URL', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue({} as Window)
    expect(openChatPopout('org-1')).toBe(true)
    const [url, name] = open.mock.calls[0]
    const query = new URL(url as string).searchParams
    const id = query.get('chatPopout')
    expect(id).toBeTruthy()
    // The opener's scope rides along so the popout can boot under it instead of the personal
    // account its unset activeId would default to.
    expect(query.get('chatPopoutScope')).toBe('org-1')
    // Per-OWNER name: a constant name let a second main tab's window.open reuse and navigate
    // the first tab's popup, orphaning that tab's handle.
    expect(name).toBe(`remoteit-chat-${id}`)
    // Remembered so a re-click from this tab re-targets the same window.
    expect(JSON.parse(window.sessionStorage.getItem('chatPopoutOwner')!)).toEqual({ '': id })
  })

  it('names the opener’s account on the popout’s address, and pairs only while the tab is that account', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue({} as Window)
    openChatPopout('org-1', 'key-a')
    openChatPopout('org-1', 'key-a')
    openChatPopout('org-1', 'key-b')
    const queries = open.mock.calls.map(([url]) => new URL(url as string).searchParams)
    expect(queries[0].get('chatPopoutAccount')).toBe('key-a')
    // The same account re-targets its popout; this tab switched to another account opens one of that account's.
    expect(queries[1].get('chatPopout')).toBe(queries[0].get('chatPopout'))
    expect(queries[2].get('chatPopout')).not.toBe(queries[0].get('chatPopout'))
  })

  it('re-targets the same id (and window name) on a second click from the same tab', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue({} as Window)
    openChatPopout('org-1')
    openChatPopout('org-1')
    const ids = open.mock.calls.map(([url]) => new URL(url as string).searchParams.get('chatPopout'))
    expect(ids[0]).toBe(ids[1])
    expect(open.mock.calls[0][1]).toBe(open.mock.calls[1][1])
  })

  it('omits the scope param when there is none', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue({} as Window)
    openChatPopout()
    expect(new URL(open.mock.calls[0][0] as string).searchParams.has('chatPopoutScope')).toBe(false)
  })

  it('reports a blocked popup and remembers no owner', () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    expect(openChatPopout('org-1')).toBe(false)
    expect(window.sessionStorage.getItem('chatPopoutOwner')).toBeNull()
  })

  /* The whole handoff rides a BroadcastChannel. Without one a popout would open, never say
     hello, never be adopted, and neither window could hand the transcript back. */
  it('is unsupported, and refuses to open, where BroadcastChannel is missing', async () => {
    vi.stubGlobal('BroadcastChannel', undefined)
    vi.resetModules()
    const open = vi.spyOn(window, 'open').mockReturnValue({} as Window)
    const fresh = await import('./chatPopout')
    expect(fresh.chatPopoutSupported).toBe(false)
    expect(fresh.openChatPopout('org-1')).toBe(false)
    expect(open).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  /* The menu app's portal: its window opens no other, and its server answers no address but the page's own. */
  it('is unsupported, and refuses to open, in the portal the menu app embeds', async () => {
    vi.resetModules()
    vi.doMock('../constants', async () => ({ ...(await vi.importActual<object>('../constants')), EMBEDDED: true }))
    const open = vi.spyOn(window, 'open').mockReturnValue({} as Window)
    const fresh = await import('./chatPopout')
    expect(fresh.chatPopoutSupported).toBe(false)
    expect(fresh.openChatPopout('org-1')).toBe(false)
    expect(open).not.toHaveBeenCalled()
    vi.doUnmock('../constants')
    vi.resetModules()
  })
})

/* Popouts and windows of different accounts share the one channel: each hears only its own account's. */
describe('chatPopout — one account’s popout and window', () => {
  class Channel {
    static all: Channel[] = []
    listeners: ((e: MessageEvent) => void)[] = []
    constructor() {
      Channel.all.push(this)
    }
    addEventListener(_: string, f: (e: MessageEvent) => void) {
      this.listeners.push(f)
    }
    removeEventListener() {}
    postMessage(data: unknown) {
      for (const c of Channel.all) if (c !== this) c.listeners.forEach(f => f({ data } as MessageEvent))
    }
  }
  beforeEach(() => {
    Channel.all = []
    window.sessionStorage.clear()
    vi.stubGlobal('BroadcastChannel', Channel)
  })
  afterEach(() => vi.unstubAllGlobals())

  const popoutOf = async (account: string, id: string) => {
    window.history.replaceState({}, '', `/?chatPopout=${id}&chatPopoutAccount=${account}`)
    vi.resetModules()
    const m = await import('./chatPopout')
    window.history.replaceState({}, '', '/')
    return m
  }

  it('a popout of one account closes for that account’s sign-out only', async () => {
    const popout = await popoutOf('key-a', 'p1')
    const onSignout = vi.fn()
    popout.initChatPopoutWindow({ account: () => 'key-a', adopt: vi.fn(), getHandoff: () => ({} as any), onSignout })
    vi.resetModules()
    const main = await import('./chatPopout')
    main.broadcastChatSignout('key-b')
    expect(onSignout).not.toHaveBeenCalled()
    main.broadcastChatSignout('key-a')
    expect(onSignout).toHaveBeenCalledTimes(1)
  })

  it('a tab switched to another account takes no handback from the popout it opened as the first', async () => {
    vi.resetModules()
    const main = await import('./chatPopout')
    vi.spyOn(window, 'open').mockReturnValue({} as Window)
    main.openChatPopout(undefined, 'key-a')
    const id = JSON.parse(window.sessionStorage.getItem('chatPopoutOwner')!)['key-a']
    let account = 'key-b' // the tab was switched to b, its popout still a's
    const adopt = vi.fn()
    main.initChatPopoutMain({
      account: () => account,
      adopt,
      getHandoff: () => ({} as any),
      onPopoutOpened: vi.fn(),
      onPopoutLost: vi.fn(),
      onPresence: vi.fn(),
    })
    const popout = await popoutOf('key-a', id)
    vi.spyOn(window, 'close').mockImplementation(() => {})
    popout.popIn({ messages: [], conversationId: 'c', title: 'a’s chat' }, 'key-a')
    expect(adopt).not.toHaveBeenCalled()
    account = 'key-a'
    // A popout of a build before accounts names none: no account's, so no transcript of it is taken.
    popout.popIn({ messages: [], conversationId: 'c', title: 'a’s chat' })
    expect(adopt).not.toHaveBeenCalled()
    popout.popIn({ messages: [], conversationId: 'c', title: 'a’s chat' }, 'key-a')
    expect(adopt).toHaveBeenCalledTimes(1)
  })
})

describe('chatPopout — a tab’s popouts by account', () => {
  beforeEach(() => window.sessionStorage.clear())

  it('a tab keeps the popout it opened as one account while it opens another as the next, and finds the first again', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue({} as Window)
    openChatPopout(undefined, 'key-a')
    openChatPopout(undefined, 'key-b')
    openChatPopout(undefined, 'key-a')
    const ids = open.mock.calls.map(([url]) => new URL(url as string).searchParams.get('chatPopout'))
    expect(ids[2]).toBe(ids[0])
    expect(ids[1]).not.toBe(ids[0])
  })
})
