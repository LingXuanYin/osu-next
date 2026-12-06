import {navigateTo, requestExpandedMode} from '@devvit/web/client'

const startBtn = document.getElementById('start-btn') as HTMLButtonElement
startBtn.addEventListener('click', ev => requestExpandedMode(ev, 'game'))

// External links leave Reddit through navigateTo (Reddit asks the user to confirm).
for (const a of document.querySelectorAll<HTMLAnchorElement>(
  'a[href^="http"]',
)) {
  a.addEventListener('click', ev => {
    ev.preventDefault()
    navigateTo(a.href)
  })
}
