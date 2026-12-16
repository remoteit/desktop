import React, { useSyncExternalStore } from 'react'
import { HashRouter } from 'react-router-dom'
import { oidcSubscribe, oidcTabBasename } from '../services/oidc'

/* The app's router, under this tab's account (services/oidc, "the account on the address"): every route lives under
   #/u/<key>/ in a plain browser, so links, new tabs and bookmarks carry the account. The basename changes only when the
   tab is bound to another account — a sign-in completing in it, the one moment that happens without a reload — and the
   router is then made anew on the address the binding wrote. */
export const TabRouter: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const basename = useSyncExternalStore(oidcSubscribe, oidcTabBasename)
  return (
    <HashRouter key={basename} basename={basename}>
      {children}
    </HashRouter>
  )
}
