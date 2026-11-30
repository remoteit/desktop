import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('react-redux', () => ({ useDispatch: () => ({ announcements: { read: vi.fn() } }) }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_: string, fallback: string) => fallback }) }))
vi.mock('./Duration/Duration', () => ({ dateDefaults: {} }))
vi.mock('../buttons/IconButton', () => ({
  IconButton: ({ title, onClick }: any) => <button aria-label={title} onClick={onClick} />,
}))

import { ThemeProvider, createTheme } from '@mui/material/styles'
import { AnnouncementCard } from './AnnouncementCard'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const theme = createTheme({
  palette: ['grayLightest', 'grayDarker', 'primaryLight'].reduce(
    (palette, name) => ({ ...palette, [name]: { main: '#888' } }),
    {}
  ) as any,
})

const data = {
  id: 'notice',
  title: 'Notice',
  type: 'RELEASE',
  modified: new Date(0),
  link: 'https://example.com/episode',
} as IAnnouncement

describe('AnnouncementCard', () => {
  let root: Root
  let container: HTMLDivElement

  const render = (props: Partial<React.ComponentProps<typeof AnnouncementCard>> = {}) =>
    act(() =>
      root.render(
        <ThemeProvider theme={theme}>
          <AnnouncementCard data={data} hideMarkReadAction {...props} />
        </ThemeProvider>
      )
    )
  const buttons = () =>
    Array.from(container.querySelectorAll('button')).map(b => b.textContent || b.getAttribute('aria-label'))

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('renders Learn more as a link, which the popup relies on to dismiss itself', () => {
    render()
    expect(container.querySelector('a[href]')?.textContent).toBe('Learn more')
  })

  it('offers no close controls without onClose', () => {
    render()
    expect(buttons()).toEqual([])
  })

  it('closes from both the header close button and Got it', () => {
    const onClose = vi.fn()
    render({ onClose })
    expect(buttons()).toEqual(['Close', 'Got it'])

    container.querySelectorAll('button').forEach(button => act(() => button.click()))
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
