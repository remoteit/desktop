/* What a tab does as its account comes and goes from the browser (store.ts): gone (signed out in another tab, its
   sign-in ended) — `onGone`, once per going, which closes what the tab had of it (models/auth accountGone); back
   (signed in again elsewhere) — `onBack`, which boots the page again as the account, since what was closed for it is
   not opened again in place. A tab that starts with its account already gone closes it at once. */
export function watchTabAccount(opts: {
  subscribe: (listener: () => void) => unknown
  gone: () => string | undefined
  bound: () => string | undefined
  onGone: () => void
  onBack: () => void
}): void {
  let gone: string | undefined
  const heard = () => {
    const now = opts.gone()
    if (now && now !== gone) opts.onGone()
    else if (gone && !now && opts.bound()) opts.onBack()
    gone = now
  }
  opts.subscribe(heard)
  heard()
}
