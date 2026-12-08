// Glue between the osu!next build (classic script `assets/app.js`, loaded by
// game.html) and Devvit: links to other sites open through navigateTo, which
// asks the user to confirm before leaving Reddit. A plain anchor or
// window.open would be blocked or open inside the post's iframe.
import {navigateTo} from '@devvit/web/client'

function isExternal(url: string): boolean {
  try {
    const u = new URL(url, location.href)
    return (
      (u.protocol === 'http:' || u.protocol === 'https:') &&
      u.origin !== location.origin
    )
  } catch {
    return false
  }
}

document.addEventListener(
  'click',
  ev => {
    const target =
      ev.target instanceof Element ? ev.target.closest('a[href]') : null
    if (!(target instanceof HTMLAnchorElement) || !isExternal(target.href))
      return
    ev.preventDefault()
    ev.stopPropagation()
    navigateTo(target.href)
  },
  {capture: true},
)

const openWindow = window.open.bind(window)
window.open = (url?: string | URL, ...rest) => {
  const href = url === undefined ? '' : `${url}`
  if (isExternal(href)) {
    navigateTo(new URL(href, location.href).href)
    return null
  }
  return openWindow(url, ...rest)
}
