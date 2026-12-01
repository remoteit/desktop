import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { write } = vi.hoisted(() => ({ write: vi.fn() }))
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }))
vi.mock('@capacitor/clipboard', () => ({ Clipboard: { write } }))

import { writePending } from './useClipboard'

class FakeClipboardItem {
  constructor(readonly items: Record<string, Promise<Blob>>) {}
}

describe('writePending', () => {
  const clipboardWrite = vi.fn()

  beforeEach(() => {
    write.mockReset().mockResolvedValue(undefined)
    clipboardWrite.mockReset()
    vi.stubGlobal('ClipboardItem', FakeClipboardItem)
    vi.stubGlobal('navigator', { clipboard: { write: clipboardWrite } })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('hands the browser a ClipboardItem built on the pending text, without waiting for it first', async () => {
    let resolve!: (text: string) => void
    const text = new Promise<string>(r => (resolve = r))
    clipboardWrite.mockImplementation(async ([item]: FakeClipboardItem[]) => {
      const blob = await item.items['text/plain']
      expect([blob.type, blob.size]).toEqual(['text/plain', 'copied'.length])
    })
    const writing = writePending(text)
    expect(clipboardWrite).toHaveBeenCalledTimes(1)
    resolve('copied')
    await writing
    expect(write).not.toHaveBeenCalled()
  })

  it('falls back to the plugin when the browser refuses the item', async () => {
    clipboardWrite.mockRejectedValue(new Error('NotAllowedError'))
    await writePending(Promise.resolve('copied'))
    expect(write).toHaveBeenCalledWith({ string: 'copied' })
  })

  it('rejects, writing nothing, when the text never arrives', async () => {
    clipboardWrite.mockImplementation(async ([item]: FakeClipboardItem[]) => item.items['text/plain'])
    await expect(writePending(Promise.reject(new Error('offline')))).rejects.toThrow('offline')
    expect(write).not.toHaveBeenCalled()
  })
})
