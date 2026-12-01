import { useState, useCallback } from 'react'
import { Capacitor } from '@capacitor/core'
import { Clipboard } from '@capacitor/clipboard'

type ClipboardOptions = {
  copiedTimeout?: number
  onCopied?: () => void
}

// Safari refuses a clipboard write that only starts after a fetch the click began; a ClipboardItem
// handed the pending text keeps the click's permission. Native shells have no such rule.
export async function writePending(text: Promise<string>) {
  if (!Capacitor.isNativePlatform() && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      const blob = text.then(value => new Blob([value], { type: 'text/plain' }))
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
      return
    } catch {}
  }
  await Clipboard.write({ string: await text })
}

const useClipboard = (options: ClipboardOptions = {}) => {
  const { copiedTimeout = 1500, onCopied } = options
  const [copied, setCopied] = useState(false)

  const copy = useCallback(
    async (copyValue?: string | number | Promise<string>) => {
      if (copyValue === undefined) return
      if (copyValue instanceof Promise) await writePending(copyValue)
      else await Clipboard.write({ string: String(copyValue ?? '') })
      setCopied(true)
      setTimeout(() => {
        setCopied(false)
        onCopied?.()
      }, copiedTimeout)
    },
    [copiedTimeout, onCopied]
  )

  return { copy, copied }
}

export default useClipboard
