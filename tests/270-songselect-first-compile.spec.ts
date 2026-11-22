// 270 / 288 诊断：选歌页两处「第一次」的长帧，是不是首次用到的 GPU 程序编译，冷暖与持久 profile 成对读。
//
// - 270：暂停「退出」回到选歌页（选歌页挂起后重新露面），点「退出」之后 1.5 s 内新编的 Skia 程序（260 时的 F-N3 窗）；
// - 288：选歌页按住 ← 之后的轮播滚动，按下之后 0.8 s 内新编的程序，以及这段里的长动画帧（LoAF）各自盖住了几次编译。
//
// 冷暖（tools/local/README.md「量长帧先分冷暖」）：
//   - 冷：新浏览器里第一次；
//   - 同页暖：同一页面再走一遍（浏览器的程序缓存与页面状态都是热的）；
//   - 新页暖：同一浏览器开一个新上下文再走一遍（程序缓存热、页面状态是新的）。新页暖仍有长帧 ⇒ 不是程序编译，是页面自己的首次成本。
// 持久 profile（e2e 测到的是首访成本，见 README）：同一个 userDataDir 连开三次，各走一遍；真编译看 `cache_miss`，`shader_compile` 命中磁盘缓存也会发。
// Playwright trace 关掉（量长帧要关 tracing）；这里只录 CDP 的少数类别。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, expect, chromium, type Browser, type BrowserContext, type LaunchOptions, type Page, type TestInfo } from '@playwright/test'
import { firstRunDismissedStorage } from './helpers/firstRunStorage41'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { DIFF_TOTAL, SETS, globalSettled, openLibrary, oszOf } from './helpers/songSelect43m'
import { CACHE_CATEGORIES, COMPILE_CATEGORIES, compilesIn, installDrawerGhostMarks, parseTrace, readGpuTrace, summarize, type GpuTrace, type TraceEvent } from './helpers/gpuCompileTrace'

test.use({ trace: 'off', viewport: { width: 1280, height: 720 } })

/** 270 的窗：点「退出」之后多长（260 时的 F-N3 窗）。 */
const QUIT_WINDOW_MS = 1500
/** 288 的窗：按下 ← 之后多长（长帧在按下后约 200 ms，160–265 ms 长）。 */
const LEFT_WINDOW_MS = 800

type Use = { baseURL?: string; channel?: string; headless?: boolean; launchOptions?: LaunchOptions; locale?: string }

interface Loaf {
  start: number
  dur: number
  render: number
  style: number
  scripts: string
}

interface PageData {
  marks: Record<string, number>
  loaf: Loaf[]
  raf: number[]
}

/**
 * 页内探针：← 的 keydown（捕获阶段、非重复）与「退出」的 click 处打标记，从那一刻起记 rAF 时刻；露面（选歌页根节点摘掉 `is-exiting`）打标记；
 * LoAF 全程记。标记名带 `tag`，同一 trace 里的几个页面互不串名。
 */
async function installProbe(page: Page, tag: string): Promise<void> {
  await installDrawerGhostMarks(page)
  await page.addInitScript((tag) => {
    const d = { loaf: [] as Loaf[], raf: [] as number[], rafUntil: 0, n: { left: 0, quit: 0, reveal: 0 } }
    ;(window as unknown as { __ow270: typeof d }).__ow270 = d
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as Array<PerformanceEntry & { renderStart: number; styleAndLayoutStart: number; scripts?: Array<{ invoker: string; duration: number }> }>) {
          d.loaf.push({ start: e.startTime, dur: e.duration, render: e.renderStart, style: e.styleAndLayoutStart, scripts: (e.scripts ?? []).map((s) => `${s.invoker}|${Math.round(s.duration)}`).join(';') })
        }
      }).observe({ type: 'long-animation-frame', buffered: true })
    } catch {
      // 不支持 LoAF 的浏览器只读编译
    }
    const record = (ms: number): void => {
      const now = performance.now()
      const running = d.rafUntil > now
      d.rafUntil = Math.max(d.rafUntil, now + ms)
      if (running) return
      const tick = (t: number): void => {
        d.raf.push(t)
        if (performance.now() < d.rafUntil) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    }
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.code !== 'ArrowLeft' || e.repeat) return
        performance.mark(`ow270-${tag}-left-${d.n.left++}`)
        record(1500)
      },
      true,
    )
    document.addEventListener(
      'click',
      (e) => {
        if (!(e.target instanceof Element) || !e.target.closest('[data-testid="pause-quit"]')) return
        performance.mark(`ow270-${tag}-quit-${d.n.quit++}`)
        record(2500)
        const ss = document.querySelector('[data-testid="song-select"]')
        if (!ss) return
        const mo = new MutationObserver(() => {
          if (ss.classList.contains('is-exiting')) return
          performance.mark(`ow270-${tag}-reveal-${d.n.reveal++}`)
          mo.disconnect()
        })
        mo.observe(ss, { attributes: true, attributeFilter: ['class'] })
      },
      true,
    )
  }, tag)
}

function readPage(page: Page): Promise<PageData> {
  return page.evaluate(() => {
    const d = (window as unknown as { __ow270: { loaf: Loaf[]; raf: number[] } }).__ow270
    const marks: Record<string, number> = {}
    for (const e of performance.getEntriesByType('mark')) if (e.name.startsWith('ow270-') && !(e.name in marks)) marks[e.name] = e.startTime
    return { marks, loaf: d.loaf, raf: d.raf }
  })
}

interface WindowReading {
  /** 窗里新编的程序（抽屉副本期间的已扣掉）。 */
  compiles: ReturnType<typeof summarize> & { list: Array<[number, number, boolean]> }
  /** 窗里落在抽屉副本期间、被扣掉的编译个数。 */
  ghost: number
  /** 露面相对窗起点的毫秒（270）。 */
  revealAt: number | null
  /** 窗里 ≥ 50 ms 的动画帧：相对窗起点的起点、时长、渲染段起点、样式布局起点、帧里落了几次编译与合计毫秒、脚本归因。 */
  loaf: Array<{ at: number; dur: number; render: number; style: number; compiles: number; compileMs: number; scripts: string }>
  /** 窗里的 rAF 帧间隔：最大值与超过 50 ms 的（相对窗起点的结束时刻，间隔）。 */
  maxGap: number
  longGaps: Array<[number, number]>
}

/** 读一个窗：页内标记 `mark`（页内时钟）与它在 trace 里的时刻对齐，换算 LoAF 与 rAF。 */
function readWindow(t: GpuTrace, p: PageData, mark: string, ms: number, revealMark?: string): WindowReading | null {
  const ts = t.marks.get(mark)
  const pt = p.marks[mark]
  if (ts === undefined || pt === undefined) return null
  const offset = ts - pt * 1000 // trace µs = 页内 ms × 1000 + offset
  const end = ts + ms * 1000
  const cs = compilesIn(t, ts, end)
  const ghost = compilesIn(t, ts, end, 'only').length
  const r = (x: number): number => Math.round(x)
  const loaf = p.loaf
    .filter((f) => f.start + f.dur > pt && f.start < pt + ms && f.dur >= 50)
    .map((f) => {
      const a = f.start * 1000 + offset
      const inside = t.compiles.filter((c) => c.ts >= a && c.ts < a + f.dur * 1000)
      return { at: r(f.start - pt), dur: r(f.dur), render: r(f.render - pt), style: r(f.style - pt), compiles: inside.length, compileMs: r(inside.reduce((s, c) => s + (c.dur ?? 0), 0) / 1000), scripts: f.scripts }
    })
  const raf = p.raf.filter((x) => x >= pt && x <= pt + ms)
  const gaps = raf.slice(1).map((x, i) => [r(x - pt), Math.round((x - raf[i]!) * 10) / 10] as [number, number])
  const reveal = revealMark ? p.marks[revealMark] : undefined
  return {
    compiles: { ...summarize(cs), list: cs.map((c) => [c.at, c.ms, c.miss]) },
    ghost,
    revealAt: reveal === undefined ? null : r(reveal - pt),
    loaf,
    maxGap: gaps.reduce((m, g) => Math.max(m, g[1]), 0),
    longGaps: gaps.filter((g) => g[1] > 50),
  }
}

function launchOptions(testInfo: TestInfo): { use: Use; lo: LaunchOptions } {
  const use = testInfo.project.use as Use
  return { use, lo: use.launchOptions ?? {} }
}

async function newProbedPage(browser: Browser, testInfo: TestInfo, tag: string): Promise<{ context: BrowserContext; page: Page; errors: string[] }> {
  const { use } = launchOptions(testInfo)
  const context = await browser.newContext({ baseURL: use.baseURL, viewport: { width: 1280, height: 720 }, locale: use.locale, storageState: firstRunDismissedStorage(new URL(use.baseURL!).origin) })
  const page = await context.newPage()
  const errors = collectPageErrors(page)
  await installProbe(page, tag)
  return { context, page, errors }
}

async function withNewBrowser(testInfo: TestInfo, body: (browser: Browser) => Promise<void>): Promise<void> {
  const { use, lo } = launchOptions(testInfo)
  const browser = await chromium.launch({ channel: use.channel, headless: use.headless ?? true, args: lo.args, env: lo.env, ignoreDefaultArgs: lo.ignoreDefaultArgs })
  try {
    await body(browser)
  } finally {
    await browser.close()
  }
}

// ---- 270：暂停「退出」 ------------------------------------------------------------------------------------------

const PLAY = { setId: 2700101, title: 'c270 Play', version: 'C270' }

function playOsz(): { name: string; mimeType: string; buffer: Buffer } {
  const osu = buildMenuTestOsu({ setId: PLAY.setId, version: PLAY.version, title: PLAY.title, previewTimeMs: 1000, lastObjectTimeMs: 15000 })
  return { name: `${PLAY.setId}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ [`${PLAY.version}.osu`]: osu }, toneWav(20)) }
}

/** 进选歌页、导入一份可玩的谱面（导入后自动选中），等选歌页静下来。 */
async function enterWithPlayable(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles([playOsz()])
  await expect(page.getByTestId('beatmap-set').or(page.getByTestId('beatmap-row')).first()).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(2500)
}

/** 开局 → 玩 1.5 s → 暂停 → 1.2 s 后点「退出」→ 等露面、窗走完、再静 1.5 s。 */
async function pauseQuitRound(page: Page): Promise<void> {
  await page.keyboard.press('Enter')
  await parkPointerOffLoaderColumn(page)
  await waitForGameplayPlaying(page, 30_000)
  await page.waitForTimeout(1500)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.waitForTimeout(1200)
  await page.getByTestId('pause-quit').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
  await expect(page.getByTestId('song-select')).not.toHaveClass(/is-exiting/, { timeout: 10_000 })
  await page.waitForTimeout(QUIT_WINDOW_MS + 1500)
}

test('270 冷暖：暂停「退出」回选歌页，点「退出」后 1.5 s 内新编的程序（冷 / 同页暖 ×2 / 新页暖）', async ({}, testInfo) => {
  test.setTimeout(300_000)
  await withNewBrowser(testInfo, async (browser) => {
    const a = await newProbedPage(browser, testInfo, 'a')
    await browser.startTracing(a.page, { categories: [...COMPILE_CATEGORIES] })
    await enterWithPlayable(a.page)
    for (let r = 0; r < 3; r++) await pauseQuitRound(a.page)
    const b = await newProbedPage(browser, testInfo, 'b')
    await enterWithPlayable(b.page)
    await pauseQuitRound(b.page)
    const pa = await readPage(a.page)
    const pb = await readPage(b.page)
    const t = readGpuTrace(parseTrace(await browser.stopTracing()))
    const rows = {
      cold: readWindow(t, pa, 'ow270-a-quit-0', QUIT_WINDOW_MS, 'ow270-a-reveal-0'),
      samePage1: readWindow(t, pa, 'ow270-a-quit-1', QUIT_WINDOW_MS, 'ow270-a-reveal-1'),
      samePage2: readWindow(t, pa, 'ow270-a-quit-2', QUIT_WINDOW_MS, 'ow270-a-reveal-2'),
      newPage: readWindow(t, pb, 'ow270-b-quit-0', QUIT_WINDOW_MS, 'ow270-b-reveal-0'),
    }
    testInfo.annotations.push({ type: '270-cold-warm', description: JSON.stringify({ rows, totals: t.totals, ghost: t.ghost[0] !== Infinity }) })
    test.skip(t.compiles.length === 0, '这个渲染后端没有发 shader_compile 事件（SwiftShader 等）')
    expect([...a.errors, ...b.errors]).toEqual([])
    for (const [k, v] of Object.entries(rows)) expect(v, `${k} 的窗读到了`).not.toBeNull()
    await a.context.close()
    await b.context.close()
  })
})

// ---- 288：按住 ← ------------------------------------------------------------------------------------------------

/** 按住 ← 1.2 s 再松开（同 43m-c E8 的第一下），再静 1.5 s。 */
async function holdLeft(page: Page): Promise<void> {
  await page.keyboard.down('ArrowLeft')
  await page.waitForTimeout(1200)
  await page.keyboard.up('ArrowLeft')
  await page.waitForTimeout(1500)
}

/** 43m-c E8 的起点：16 个集合的库，选中第一个导入的集合，全局选中落定，静 1.5 s。 */
async function enterLibrary43m(page: Page): Promise<void> {
  await openLibrary(page)
  await globalSettled(page)
  await page.waitForTimeout(1500)
}

test('288 冷暖：选歌页按住 ←，按下后 0.8 s 内的长帧与新编的程序（冷 / 同页暖 / 新页暖）', async ({}, testInfo) => {
  test.setTimeout(300_000)
  await withNewBrowser(testInfo, async (browser) => {
    const a = await newProbedPage(browser, testInfo, 'a')
    await browser.startTracing(a.page, { categories: [...COMPILE_CATEGORIES] })
    await enterLibrary43m(a.page)
    await holdLeft(a.page)
    await page2Wait(a.page)
    await holdLeft(a.page)
    const b = await newProbedPage(browser, testInfo, 'b')
    await enterLibrary43m(b.page)
    await holdLeft(b.page)
    const pa = await readPage(a.page)
    const pb = await readPage(b.page)
    const t = readGpuTrace(parseTrace(await browser.stopTracing()))
    const rows = {
      cold: readWindow(t, pa, 'ow270-a-left-0', LEFT_WINDOW_MS),
      samePage: readWindow(t, pa, 'ow270-a-left-1', LEFT_WINDOW_MS),
      newPage: readWindow(t, pb, 'ow270-b-left-0', LEFT_WINDOW_MS),
    }
    testInfo.annotations.push({ type: '288-cold-warm', description: JSON.stringify({ rows, totals: t.totals }) })
    test.skip(t.compiles.length === 0, '这个渲染后端没有发 shader_compile 事件（SwiftShader 等）')
    expect([...a.errors, ...b.errors]).toEqual([])
    for (const [k, v] of Object.entries(rows)) expect(v, `${k} 的窗读到了`).not.toBeNull()
    await a.context.close()
    await b.context.close()
  })
})

/** 同页第二下之前多静一会儿：让第一下的提交、点唱机换曲与背景淡入都走完。 */
async function page2Wait(page: Page): Promise<void> {
  await globalSettled(page)
  await page.waitForTimeout(1500)
}

// ---- 持久 profile：同一 userDataDir 连开三次 ---------------------------------------------------------------------

const SESSIONS = 3

// 两档：`cache` 多录 GPU 缓存类别，数 `cache_miss`；`light` 只录数编译的两个类别（`gpu` 类别量大，会拖慢帧），读帧时长，未命中按编译耗时认
// （命中磁盘缓存的 0.4–3 ms，未命中的 10 ms 以上，见 cache 档读数）。
for (const mode of ['cache', 'light'] as const) test(`270 / 288 持久 profile（${mode}）：同一 profile 连开三次，暂停「退出」与按住 ← 的窗里的编译与长帧`, async ({}, testInfo) => {
  test.setTimeout(420_000)
  const { use, lo } = launchOptions(testInfo)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ow270-profile-'))
  const sessions: unknown[] = []
  try {
    for (let s = 0; s < SESSIONS; s++) {
      const ctx = await chromium.launchPersistentContext(dir, { channel: use.channel, headless: use.headless ?? true, args: lo.args, env: lo.env, ignoreDefaultArgs: lo.ignoreDefaultArgs, baseURL: use.baseURL, viewport: { width: 1280, height: 720 }, locale: use.locale })
      try {
        if (s === 0) await ctx.setStorageState(firstRunDismissedStorage(new URL(use.baseURL!).origin) as never)
        const page = ctx.pages()[0] ?? (await ctx.newPage())
        const errors = collectPageErrors(page)
        const tag = `s${s}`
        await installProbe(page, tag)
        await page.goto('about:blank')
        const cdp = await ctx.newCDPSession(page)
        const events: TraceEvent[] = []
        cdp.on('Tracing.dataCollected', (e) => void events.push(...(e.value as unknown as TraceEvent[])))
        const done = new Promise<void>((resolve) => cdp.once('Tracing.tracingComplete', () => resolve()))
        await cdp.send('Tracing.start', { traceConfig: { includedCategories: [...(mode === 'cache' ? CACHE_CATEGORIES : COMPILE_CATEGORIES)] }, transferMode: 'ReportEvents' } as never)
        await gotoSongSelect(page)
        // 第一次：可玩的谱面先导入（导入后自动选中它），再导入 43m 的 16 个集合；之后的会话库已经在 IndexedDB 里。
        if (s === 0) await page.getByTestId('osz-file-input').setInputFiles([playOsz(), ...SETS.map((x) => oszOf(x))])
        await expect(page.getByTestId('search-match-count')).toHaveText(`${DIFF_TOTAL + 1} 个匹配`, { timeout: 120_000 })
        await page.waitForTimeout(2500)
        await pauseQuitRound(page)
        await globalSettled(page)
        await page.waitForTimeout(1500)
        await holdLeft(page)
        // 程序写盘是延后的（`DoDelayedStoreToDisk`）：关浏览器之前空闲一会儿，免得下一次会话的未命中只是这一次没来得及写盘。
        await page.waitForTimeout(6000)
        const p = await readPage(page)
        await cdp.send('Tracing.end')
        await done
        const t = readGpuTrace(events)
        sessions.push({
          session: s,
          quit: readWindow(t, p, `ow270-${tag}-quit-0`, QUIT_WINDOW_MS, `ow270-${tag}-reveal-0`),
          left: readWindow(t, p, `ow270-${tag}-left-0`, LEFT_WINDOW_MS),
          all: summarize(compilesIn(t, -Infinity, Infinity)),
          totals: t.totals,
          errors,
        })
      } finally {
        await ctx.close()
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
  testInfo.annotations.push({ type: '270-288-persistent', description: JSON.stringify({ mode, sessions }) })
  test.skip(sessions.every((x) => (x as { all: { n: number } }).all.n === 0), '这个渲染后端没有发 shader_compile 事件（SwiftShader 等）')
  expect(sessions.length).toBe(SESSIONS)
})
