import React, { useEffect, useRef } from 'react'
import { Box } from '@mui/material'
import { spacing } from '../styling'

/* The app-wide bars across the top (view-as, announcements, the sign-in to update). On a phone the page runs under the
   status bar, and each panel below keeps clear of it with the safe area's top inset (hooks/useSafeArea). A bar is above
   the panels, so while one shows it is the bars that keep clear — or the bar's first line sits under the clock — and the
   panels start right below them: `onShown` tells the app, which then gives the panels no top inset of their own.
   Shown is measured, not known: each bar decides for itself whether it has anything to say. */
export const TopBars: React.FC<{
  insets: ILayout['insets']
  onShown: (shown: boolean) => void
  children: React.ReactNode
}> = ({ insets, onShown, children }) => {
  const bars = useRef<HTMLDivElement>(null)
  const [shown, setShown] = React.useState(false)

  useEffect(() => {
    const el = bars.current
    if (!el) return
    const measure = () => setShown(el.offsetHeight > 0)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Gone with the app's signed-in frame (signed out): no bar shows, so whatever takes the page gets its inset back.
  useEffect(() => {
    onShown(shown)
    return () => onShown(false)
  }, [shown])

  // The whole inset: useSafeArea's `top` is the inset less the gap a panel's own header already leaves.
  const clear = shown && insets?.top ? insets.top + spacing.sm : 0
  return (
    <Box sx={{ width: '100%', paddingTop: clear ? `${clear}px` : undefined }} data-top-bars>
      <div ref={bars}>{children}</div>
    </Box>
  )
}
