import React, { act } from 'react'
import { ListItemButton, ThemeProvider, createTheme } from '@mui/material'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { GridList } from './GridList'

vi.mock('./GridListHeader', async () => {
  const { ListSubheader } = await import('@mui/material')
  return { MIN_COLUMN_WIDTH: 50, GridListHeader: () => <ListSubheader>Name</ListSubheader> }
})

const theme = createTheme()
Object.assign(theme.palette, {
  white: { main: '#fff' },
  grayDarkest: { main: '#333' },
  grayLighter: { main: '#ddd' },
  primaryLight: { main: '#9cf' },
  primaryHighlight: { main: '#edf8ff' },
  primaryLighter: { main: '#d6efff' },
})

it('spaces its first row under the header without a selector emotion warns about', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const previousActEnvironment = (globalThis as any).IS_REACT_ACT_ENVIRONMENT
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  try {
    await act(async () => {
      root.render(
        <ThemeProvider theme={theme}>
          <GridList attributes={[]} columnWidths={{}} rowShrink={6}>
            <ListItemButton>First</ListItemButton>
            <ListItemButton>Second</ListItemButton>
          </GridList>
        </ThemeProvider>
      )
    })
    const [first, second] = container.querySelectorAll('.MuiListItemButton-root')
    const spacing = [...document.styleSheets]
      .flatMap(sheet => [...sheet.cssRules])
      .filter((rule): rule is CSSStyleRule => 'selectorText' in rule && /margin-top: ?3px/.test(rule.cssText))
    expect(spacing.some(rule => first.matches(rule.selectorText))).toBe(true)
    expect(spacing.some(rule => second.matches(rule.selectorText))).toBe(false)
    expect(error.mock.calls.flat().join(' ')).not.toMatch(/potentially unsafe when doing server-side rendering/)
  } finally {
    await act(async () => root.unmount())
    container.remove()
    ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = previousActEnvironment
    error.mockRestore()
  }
})
