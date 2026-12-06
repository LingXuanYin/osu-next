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

// Leaderboard: the best scores reported from this post and this subreddit (top 3 here,
// so the attribution block below stays on the first screen).
type Entry = {
  username: string
  title: string
  version: string
  mode: string
  totalScore: number
  accuracy: number
}

const board = document.getElementById('board') as HTMLElement
const list = document.getElementById('board-list') as HTMLOListElement
const tabs = [
  ...board.querySelectorAll<HTMLButtonElement>('button[data-scope]'),
]

async function showBoard(scope: string): Promise<void> {
  for (const tab of tabs)
    tab.setAttribute('aria-pressed', String(tab.dataset.scope === scope))
  let entries: Entry[] = []
  try {
    const rsp = await fetch(`/api/leaderboard?scope=${scope}`)
    if (rsp.ok) entries = ((await rsp.json()) as {entries: Entry[]}).entries
  } catch {
    // leave the list empty
  }
  list.replaceChildren(
    ...(entries.length === 0
      ? [row(['No scores yet. Be the first!'], 'empty')]
      : entries
          .slice(0, 3)
          .map((e, i) =>
            row([
              `${i + 1}.`,
              `u/${e.username} · ${e.title} [${e.version}] (${e.mode})`,
              `${Math.round(e.totalScore).toLocaleString('en-US')} · ${(e.accuracy * 100).toFixed(2)}%`,
            ]),
          )),
  )
  board.hidden = false
}

function row(cells: string[], className?: string): HTMLLIElement {
  const li = document.createElement('li')
  if (className) li.className = className
  for (const text of cells) {
    const span = document.createElement('span')
    span.textContent = text
    li.append(span)
  }
  return li
}

for (const tab of tabs)
  tab.addEventListener(
    'click',
    () => void showBoard(tab.dataset.scope ?? 'post'),
  )
void showBoard('post')
