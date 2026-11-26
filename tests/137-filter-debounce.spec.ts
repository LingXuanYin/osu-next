// 137：排序 / 分组 / 星级与搜索共用同一个 250 ms 防抖。（两条「窗口里连改几项」的用例用搜索文字改。）
//
// 官方（`../ppy-osu-ref/osu` @ pinned-b11b274d）：`FilterControl` 里每个条件一变都调 `updateCriteria`，发同一个 `CriteriaChanged`（`FilterControl.cs:229-283`、`:328-340`）；
// `SongSelect.criteriaChanged` 取消上一次待决、再排一次 `filter_delay = 250` 之后的筛选（`SongSelect.cs:870-885`），第一次筛选立即执行。星级滑块在这之前另有 50 ms 去抖（`FilterControl.cs:248-259`），
// 所以星级是 50 + 250 = 300 ms。
//
// 做法：页内每帧读一次「列表签名」（匹配数文字 + 按纵向位置排的集合标题 + 分组标题个数），第一次与初值不同的那一帧记下读它时的 `performance.now()`；动作时刻取输入事件处理时的
// `performance.now()`（同一时钟），两者之差就是「从动作到列表真的变」的延时。不取 rAF 回调的参数 `ts`（200）：它是这一帧的起点，防抖定时器可以在帧开始之后、同一帧的 rAF 回调之前触发，
// 那一帧的 `ts` 比定时器触发时刻还早、采到的却已是触发之后的列表，延时会被少算一个帧长（本机远程桌面 31 ms），「不早于 250 ms」的下界就冤枉地红。读它时的 `performance.now()` 不早于列表变化的时刻，
// 下界只会偏严格的那一侧（多算不超过一帧），上界（< 700）有的是余量。控件自己的显示（方向按钮文字）仍是立即的，另有一条断言。
// 设了 `OW_ARTIFACT_DIR`（远端）时把每条的读数写进 `137/`。
import { test, expect, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openLibrary } from './helpers/songSelect43m'
import { dismissNotifications, quiet } from './helpers/songSelect43v'

test.use({ viewport: { width: 1280, height: 720 } })
test.setTimeout(90_000)

const ART = process.env.OW_ARTIFACT_DIR ? join(process.env.OW_ARTIFACT_DIR, '137') : null
function artifact(name: string, data: unknown): void {
  test.info().annotations.push({ type: `137:${name}`, description: JSON.stringify(data).slice(0, 2000) })
  if (!ART) return
  mkdirSync(ART, { recursive: true })
  writeFileSync(join(ART, `${name}.json`), JSON.stringify(data, null, 1))
}

interface Watch {
  marks: number[]
  changes: Array<{ t: number; sig: string }>
  first: string
}

/** 装观察器：记下输入事件处理时的 performance.now()（点击、按键），每帧比一次列表签名，每次变化记一条（时刻 = 读到变化时的 performance.now()）。 */
async function watch(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __w137: Watch & { running: boolean } }
    const sig = (): string => {
      const count = document.querySelector('[data-testid="search-match-count"]')?.textContent ?? ''
      const titles = [...document.querySelectorAll<HTMLElement>('[data-testid="beatmap-set"]')]
        .map((el) => ({ top: el.getBoundingClientRect().top, text: el.querySelector('[data-testid="set-title"]')?.textContent ?? '' }))
        .sort((a, b) => a.top - b.top)
        .map((x) => x.text)
      const headers = document.querySelectorAll('[data-testid="group-header"]').length
      return JSON.stringify({ count, titles, headers })
    }
    const state: Watch & { running: boolean } = { marks: [], changes: [], first: sig(), running: true }
    w.__w137 = state
    for (const type of ['click', 'keydown'] as const) window.addEventListener(type, () => state.marks.push(performance.now()), { capture: true })
    let last = state.first
    const loop = (): void => {
      if (!state.running) return
      const now = sig()
      if (now !== last) {
        state.changes.push({ t: performance.now(), sig: now })
        last = now
      }
      requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  })
}

async function read(page: Page): Promise<Watch> {
  return page.evaluate(() => {
    const s = (window as unknown as { __w137: Watch & { running: boolean } }).__w137
    s.running = false
    return { marks: s.marks, changes: s.changes, first: s.first }
  })
}

async function prepare(page: Page): Promise<void> {
  await openLibrary(page)
  await dismissNotifications(page)
  await quiet(page)
}

/** 动作之后列表第一次变化与「最后一个输入事件」之间的毫秒数。 */
function delayOf(r: Watch): number {
  expect(r.changes.length, '列表变了').toBeGreaterThanOrEqual(1)
  const firstChange = r.changes[0]!.t
  const lastMark = Math.max(...r.marks.filter((m) => m <= firstChange))
  return firstChange - lastMark
}

/** 窗口里的一步：点一下按钮；或把文本框的值设成 `text`（同 Playwright 的 fill：改值、发 input）。 */
type WindowStep = { click: string } | { fill: string; text: string }

/**
 * 页内依次执行一串动作，相邻两步之间在页内等 100 ms，整串在一次 `page.evaluate` 里跑完（207）。
 * 两步的间隔由页内计时决定、远小于 250 ms 防抖窗，不再取决于 Playwright 的往返：远端有负载时往返能超过 250 ms，防抖会在第二步之前就生效。
 * 派发的就是 Playwright 的 click / fill 会触发的事件：`el.click()` 对按钮发 click；文本框改 `value` 再发 input（`bind:value` 收的是 input）。
 * 两步之间必须隔开，不能整串写在同一个同步任务里：Svelte 把筛选的 `$effect` 攒到任务结束才跑一次，防抖只见最后的状态，两步之间的间隔就等于零。
 */
async function actInWindow(page: Page, steps: readonly WindowStep[]): Promise<void> {
  await page.evaluate(async (list) => {
    for (const [i, step] of list.entries()) {
      const id = 'click' in step ? step.click : step.fill
      const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
      if (!el) throw new Error(`找不到 data-testid=${id}`)
      if ('click' in step) el.click()
      else {
        ;(el as HTMLInputElement).value = step.text
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }
      if (i < list.length - 1) await new Promise<void>((resolve) => setTimeout(resolve, 100))
    }
  }, steps)
}

test('排序方向：点下去之后列表 250 ms 才重排；按钮文字立即换', async ({ page }) => {
  await prepare(page)
  await watch(page)
  const before = await page.getByTestId('sort-direction').innerText()
  await page.getByTestId('sort-direction').click()
  expect(await page.getByTestId('sort-direction').innerText(), '控件自己的显示是立即的').not.toBe(before)
  await page.waitForTimeout(800)
  const r = await read(page)
  const d = delayOf(r)
  artifact('sort-direction', { d, marks: r.marks, changes: r.changes.map((c) => c.t) })
  expect(d, '列表在 250 ms 之后才变').toBeGreaterThanOrEqual(245)
  expect(d, '但不能拖得更久').toBeLessThan(700)
})

test('分组方式：点选项的那一下起 250 ms 才出现分组标题', async ({ page }) => {
  await prepare(page)
  const trigger = page.getByTestId('group-select')
  await trigger.click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  const listId = await trigger.getAttribute('aria-controls')
  const option = page.locator(`[id="${listId}"] [role="option"][data-value="artist"]`)
  await expect(option).toBeVisible()
  await page.waitForTimeout(400)
  await watch(page)
  await option.click()
  await page.waitForTimeout(800)
  const r = await read(page)
  const d = delayOf(r)
  artifact('group-select', { d, marks: r.marks, changes: r.changes.map((c) => c.t) })
  expect(d, '分组在 250 ms 之后才生效').toBeGreaterThanOrEqual(245)
  expect(d).toBeLessThan(700)
  expect(r.changes.at(-1)!.sig).toContain('"headers":3')
})

test('星级下界拉到头：滑块 50 ms 去抖之后再走 250 ms 防抖，共约 300 ms', async ({ page }) => {
  await prepare(page)
  const lower = page.getByTestId('star-range-lower')
  await lower.focus()
  await watch(page)
  await page.keyboard.press('End')
  await page.waitForTimeout(900)
  const r = await read(page)
  const d = delayOf(r)
  artifact('star-range', { d, marks: r.marks, changes: r.changes.map((c) => c.t) })
  expect(d, '星级 50 + 250 ms').toBeGreaterThanOrEqual(295)
  expect(d).toBeLessThan(800)
})

test('窗口里连改几项又改回原样：搜索打了又清、方向点了两次，列表一次都不动', async ({ page }) => {
  await prepare(page)
  await watch(page)
  await actInWindow(page, [
    { click: 'sort-direction' },
    { fill: 'search-input', text: 'zz137-no-match' },
    { fill: 'search-input', text: '' },
    { click: 'sort-direction' },
  ])
  await page.waitForTimeout(900)
  const r = await read(page)
  artifact('burst', { marks: r.marks, changes: r.changes.map((c) => c.t) })
  // 搜索打了又清、方向点了两次：最后回到起点——窗口里没有值得生效的变化，列表一次都不该动。
  expect(r.changes.length, '打了又清、点了两次回到原样：列表不动').toBe(0)
})

test('窗口里连改几项：合成一次，第一次变化就是两项都生效的结果', async ({ page }) => {
  await prepare(page)
  await watch(page)
  await actInWindow(page, [{ click: 'sort-direction' }, { fill: 'search-input', text: 'zz137-no-match' }])
  await page.waitForTimeout(900)
  const r = await read(page)
  artifact('burst-two', { marks: r.marks, changes: r.changes.map((c) => c.t) })
  // 列表第一次变化落在最后一个动作之后 250 ms：第一次点击之后的 100 ms 窗口里没有任何变化（两项合成一次，没有先生效一项）。
  // 变化之后列表自己的进场动画还会让面板重新挂载，签名随之再变几次，所以不数「一共变了几次」，看第一次与最后的结果。
  expect(delayOf(r), '从最后一次动作起 250 ms').toBeGreaterThanOrEqual(245)
  expect(r.changes[0]!.sig, '第一次变化就是两项都生效之后的结果').toContain('"count":"0 个匹配"')
})
