// 284：选歌页点击任务里不做强制样式 / 布局的同步读。
//
// 改前（远端 RTX 4090 D，277 / 281 c-perfdiag 诊断，报告 `close-2026-11-14/c-perfdiag.md` 281 节与范围外第 1、2 条）：
//   1. 点面板：点击任务里 `flushScrollToSelection` → `animateListScrollTo` → `listScrollTopNow` 读 `el.scrollTop` 取居中动画的起点，
//      把刚被点击改脏的整列面板（164 个元素）样式算一遍，6.2–6.7 ms。官方在 `UpdateAfterChildren` 里滚（`Carousel.cs:1010-1020`），不当场读 DOM。
//   2. 点 Options 动作按钮：`footerOperation` → `closeFooterPanel` → `focusAfterClose` → `focusSearchResting` 在点击任务里 `focus()`，
//      强制 236 个元素样式重算 12.6 ms。261 只把入场聚焦挪进了 rAF，这条路径没跟上。
//
// 判据：开 CDP tracing（`devtools.timeline` 加 `.stack`），取这一次点击涉及的输入任务（含 pointerdown / pointerup / mouseup / click 的事件分发的 `RunTask`；
// `click` 之后同一任务里的微任务——Svelte 的刷新与 `tick().then`——都在里面），把任务里**页面脚本强制的** `UpdateLayoutTree`（样式重算）与 `Layout`（布局）的耗时相加，主判据是元素数 ≤ 40（改前 164 / 642），毫秒数宽上限 6 ms。
// 「脚本强制」= 事件带 JS 栈且栈里有带 URL 的帧：任务里 Chromium 顺带做的帧渲染更新（没有栈）是帧的账，不算；Playwright 注入脚本的命中检查（栈里没有 URL）也不算。
// 点击之后的 rAF 与帧末的账不在这些任务里。Playwright 自己的 trace 关掉（`trace: 'off'`，`tools/local/README.md`「量长帧要关 tracing」）。
// 另核：焦点最终落点不变（点 Options 动作之后落回搜索框）。
import { test, expect, type Browser, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'

test.use({ trace: 'off' })

const SET_COUNT = 8
const title = (n: number): string => `284 fixture ${String(n).padStart(2, '0')}`
// 主判据是被强制重算样式的元素数（与机器快慢无关）：改前点面板 164–175 个、Options 642–678 个，改后 ≤ 9 个；毫秒数只做宽上限（冷启动下几个元素也可能 3 ms，一次远端读到 3.46 ms / 9 个元素）。
const BUDGET_ELEMENTS = 40
const BUDGET_MS = 6

function fixtures(): Array<{ name: string; mimeType: string; buffer: Buffer }> {
  return Array.from({ length: SET_COUNT }, (_, i) => {
    const n = i + 1
    const osu = (version: string) => buildMenuTestOsu({ setId: 828400 + n, version, title: title(n), previewTimeMs: 0, lastObjectTimeMs: 1500 })
    return { name: `284-${n}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'a.osu': osu(`284-${n}-A`), 'b.osu': osu(`284-${n}-B`), 'c.osu': osu(`284-${n}-C`) }, toneWav(2)) }
  })
}

async function importLibrary(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await expect(page.getByTestId('empty-library')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles(fixtures())
  await page.getByTestId('search-input').fill(title(SET_COUNT))
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1, { timeout: 60_000 })
  await page.getByTestId('search-input').fill('')
  await expect(page.getByTestId('beatmap-row').first()).toBeVisible()
  await page.waitForTimeout(1500) // 进场、导入后的居中与首挂淡入走完
}

interface Ev {
  name: string
  ph: string
  ts: number
  dur?: number
  pid: number
  tid: number
  args?: { data?: { type?: string }; elementCount?: number; beginData?: { stackTrace?: { url?: string }[] } }
}

const INPUT_TYPES = new Set(['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click'])

interface ClickTaskReading {
  tasks: number
  styleMs: number
  styleElements: number
  layoutMs: number
  taskMs: number
}

/** 样式重算 / 布局是页面脚本强制的：事件带 JS 栈，且栈里有带 URL 的帧。Playwright 自己的注入脚本（命中检查 `expectHitTarget`）没有 URL，不算页面的账。
 *  输入任务里 Chromium 把帧的渲染更新也放在同一个 `RunTask` 里（点击改脏的东西在那里算，没有栈）：那一笔是帧的账，不是脚本强制的。 */
function forcedByPageScript(e: Ev): boolean {
  const stack = e.args?.beginData?.stackTrace ?? []
  return stack.some((f) => typeof f.url === 'string' && f.url !== '')
}

/** 纯函数：从 trace 里取一次点击涉及的输入任务，把任务里脚本强制的样式重算与布局耗时相加。 */
function readClickTasks(events: readonly Ev[]): ClickTaskReading {
  const dispatch = events.filter((e) => e.name === 'EventDispatch' && e.ph === 'X' && INPUT_TYPES.has(e.args?.data?.type ?? ''))
  const runTasks = events.filter((e) => e.name === 'RunTask' && e.ph === 'X' && (e.dur ?? 0) > 0)
  const tasks = new Map<string, Ev>()
  for (const d of dispatch) {
    let best: Ev | undefined
    for (const t of runTasks) {
      if (t.pid !== d.pid || t.tid !== d.tid) continue
      if (t.ts > d.ts || t.ts + t.dur! < d.ts + (d.dur ?? 0)) continue
      if (!best || t.dur! < best.dur!) best = t
    }
    if (best) tasks.set(`${best.pid}:${best.tid}:${best.ts}`, best)
  }
  let styleMs = 0
  let styleElements = 0
  let layoutMs = 0
  let taskMs = 0
  for (const t of tasks.values()) {
    taskMs += t.dur! / 1000
    const inside = events
      .filter((e) => e.ph === 'X' && e.pid === t.pid && e.tid === t.tid && (e.name === 'UpdateLayoutTree' || e.name === 'Layout') && e.ts >= t.ts && e.ts + (e.dur ?? 0) <= t.ts + t.dur! && forcedByPageScript(e))
      .sort((a, b) => a.ts - b.ts)
    let coveredTo = -1
    for (const e of inside) {
      if (e.ts < coveredTo) continue // 嵌套在前一条里的不重复算
      coveredTo = e.ts + (e.dur ?? 0)
      if (e.name === 'Layout') layoutMs += (e.dur ?? 0) / 1000
      else {
        styleMs += (e.dur ?? 0) / 1000
        styleElements += Number(e.args?.elementCount ?? 0)
      }
    }
  }
  return { tasks: tasks.size, styleMs, styleElements, layoutMs, taskMs }
}

// `.stack`：样式重算 / 布局由脚本强制时，事件带着触发它的 JS 调用栈；帧末的渲染更新里算的没有栈。
const CATEGORIES = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.stack']

async function traceClick(browser: Browser, page: Page, click: () => Promise<void>): Promise<ClickTaskReading> {
  await browser.startTracing(page, { categories: CATEGORIES })
  let buffer: Buffer
  try {
    await click()
    await page.waitForTimeout(300)
  } finally {
    buffer = await browser.stopTracing()
  }
  const events = (JSON.parse(buffer.toString('utf8')) as { traceEvents: Ev[] }).traceEvents
  return readClickTasks(events)
}

/** 展开集合里一条不是选中项、整条在列表视口里的难度行（点它 = 选中它，不开局）。 */
async function otherRow(page: Page): Promise<{ key: string; x: number; y: number }> {
  const pick = await page.evaluate(() => {
    const list = document.querySelector('[data-testid="beatmap-sets"]') as HTMLElement
    const lr = list.getBoundingClientRect()
    for (const row of document.querySelectorAll<HTMLElement>('.ss-row')) {
      if (row.classList.contains('active') || row.getAttribute('data-keyboard-selected') === 'true') continue
      const r = (row.querySelector('.ss-row-title') ?? row).getBoundingClientRect()
      if (r.top < lr.top + 4 || r.bottom > lr.bottom - 4) continue
      return { key: row.getAttribute('data-diff-key') ?? '', x: r.left + Math.min(r.width, 120) / 2, y: r.top + r.height / 2 }
    }
    return null
  })
  expect(pick, '展开集合里有一条可点的未选中难度行').not.toBeNull()
  return pick!
}

function describe(r: ClickTaskReading): string {
  return `输入任务 ${r.tasks} 个，共 ${r.taskMs.toFixed(1)} ms；其中样式重算 ${r.styleMs.toFixed(2)} ms（${r.styleElements} 个元素）、布局 ${r.layoutMs.toFixed(2)} ms`
}

test('284 点面板：点击任务里不读 scrollTop，强制重算样式的元素数 ≤ 40、样式加布局 ≤ 6 ms', async ({ page, browser }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await importLibrary(page)
  for (let round = 0; round < 3; round++) {
    const row = await otherRow(page)
    const r = await traceClick(browser, page, () => page.mouse.click(row.x, row.y))
    test.info().annotations.push({ type: '284-panel', description: `round ${round}: ${describe(r)}` })
    await expect(page.locator(`.ss-row[data-diff-key="${row.key}"]`)).toHaveAttribute('data-keyboard-selected', 'true')
    expect(r.tasks, '点击涉及的输入任务能在 trace 里找到').toBeGreaterThan(0)
    expect(r.styleElements, `点面板的点击任务里脚本强制重算样式的元素数应 ≤ ${BUDGET_ELEMENTS}（整列面板约 164）：${describe(r)}`).toBeLessThanOrEqual(BUDGET_ELEMENTS)
    expect(r.styleMs + r.layoutMs, `点面板的点击任务里强制样式 + 布局应 ≤ ${BUDGET_MS} ms：${describe(r)}`).toBeLessThanOrEqual(BUDGET_MS)
    await page.waitForTimeout(1200) // 居中动画走完
  }
  expect(errors).toEqual([])
})

test('284 点 Options 动作：点击任务里不聚焦搜索框，强制重算样式的元素数 ≤ 40、样式加布局 ≤ 6 ms；焦点最终落回搜索框', async ({ page, browser }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await importLibrary(page)
  for (let round = 0; round < 3; round++) {
    await page.getByTestId('footer-options').click()
    await expect(page.getByTestId('options-panel')).toHaveAttribute('data-motion', 'open')
    await page.waitForTimeout(300)
    const played = page.getByTestId('options-played')
    await played.hover()
    await page.waitForTimeout(300) // 悬停高光那一笔（指针任务）不算在点击里
    const r = await traceClick(browser, page, () => played.click())
    test.info().annotations.push({ type: '284-options', description: `round ${round}: ${describe(r)}` })
    expect(r.tasks, '点击涉及的输入任务能在 trace 里找到').toBeGreaterThan(0)
    expect(r.styleElements, `点 Options 动作的点击任务里脚本强制重算样式的元素数应 ≤ ${BUDGET_ELEMENTS}（整页约 640）：${describe(r)}`).toBeLessThanOrEqual(BUDGET_ELEMENTS)
    expect(r.styleMs + r.layoutMs, `点 Options 动作的点击任务里强制样式 + 布局应 ≤ ${BUDGET_MS} ms：${describe(r)}`).toBeLessThanOrEqual(BUDGET_MS)
    await expect(page.getByTestId('options-panel')).toHaveCount(0)
    await expect(page.getByTestId('search-input'), '收面板之后焦点落回搜索框（鼠标打开 ⇒ 搜索框）').toBeFocused()
  }
  expect(errors).toEqual([])
})
