import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi } from 'vitest'

/* An open search of an account let in (models/accountScope): what it found before is of a reach that changed — read
   again for the same words, though no read was out as it was let in. */

const { fetch, state } = vi.hoisted(() => ({
  fetch: vi.fn(),
  state: {
    user: { email: 'me@x' },
    connections: { all: [] },
    search: { results: {} },
    lists: { entries: {}, run: {}, reading: {}, voids: {} },
  },
}))
vi.mock('react-redux', () => ({
  useSelector: (select: any) => select(state),
  useDispatch: () => ({ search: { fetch } }),
}))
vi.mock('react-router-dom', () => ({ useHistory: () => ({ push: vi.fn() }) }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_: string, text: string) => text }) }))
vi.mock('../selectors/devices', () => ({ selectDeviceModelAttributes: () => ({ query: 'pi' }) }))
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: () => 'ORG' }))
vi.mock('./TargetPlatform', () => ({ TargetPlatform: () => null }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('../models/search', () => ({ sortSearch: (results: any) => results }))
vi.mock('../services/browser', () => ({ default: {} }))
vi.mock('lodash.debounce', () => ({ default: (run: any) => run }))

import { ThemeProvider, createTheme } from '@mui/material/styles'
import { lightColors } from '../styling'
import { GlobalSearch } from './GlobalSearch'
import { forgetAccounts } from '../models/accountScope'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const theme = createTheme({
  palette: Object.fromEntries(Object.entries(lightColors).map(([name, main]) => [name, { main }])) as any,
})

describe('an open search', () => {
  it('is read again once its account is let in, for the same words', async () => {
    await act(async () =>
      createRoot(document.createElement('div')).render(
        <ThemeProvider theme={theme}>
          <GlobalSearch />
        </ThemeProvider>
      )
    )
    expect(fetch).toHaveBeenCalledTimes(1)
    await act(async () => forgetAccounts(['ORG']))
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch).toHaveBeenLastCalledWith('pi')
  })
})
