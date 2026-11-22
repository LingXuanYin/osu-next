// 260：这个浏览器第一次打开本构建时在启动期预编 GPU 程序（leader 2026-11-19 裁定方案 B），之后靠浏览器的 GPU 程序磁盘缓存。
//
// 改前（集成分支已含 247，远端 RTX 4090 D，新浏览器的 trace，`close-2026-11-14/c-boot/readings/260-compiles.txt`）：
//   - F-N4 主菜单第一次画：29–31 个程序；
//   - A-N1 第一次点 logo 展开：23–28 个程序。
// 每个程序是 GPU 进程主线程上一次同步编译（`shader_compile` → `driver_link_program`，每个 15–115 ms），编译期间合成停住、屏上动画全停。
// 修法照官方 `osu.Game/Screens/Loader.cs:117-144`（`ShaderPrecompiler`）的浏览器等效：第一次打开时启动期用不可见副本把这几处的效果画一遍（`src/boot/`），
// 记一笔（IndexedDB，值是构建标识）；之后的启动跳过，不再付副本的光栅成本（每次约 1.2 s，c-boot 第一版读数）。
//
// 三条：
//   1. 首访（无痕、没有预编记录）：两处「第一次」各自新编的程序不超过上限；预编跑过并记下了本构建的标识。
//   2. 回访（存量 spec 的预置：记录是本构建）：不预编。顺带证明预置的标识与页内算的一致——对不上的话，所有存量 spec 都会走首访预编。
//   3. 普通 profile（`launchPersistentContext`，GPU 程序磁盘缓存跨启动保留）第二次打开：每对（首访预编 − 从来不预编）片头时刻之差的中位数不超过阈值，成对读。
//
// 量法（1）：每条用例自己起一个新浏览器（GPU 程序缓存跟浏览器进程走，见 243 / 253），从导航之前录 trace，数 GPU 进程里的 `shader_compile`
// （`disabled-by-default-skia.shaders`）落在各时间窗里的个数。时间窗的起点是页内 `performance.mark`（主菜单出现由页内 MutationObserver 打点）。
// 这个渲染后端不发 `shader_compile` 事件（SwiftShader 等）时用例跳过并写明。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, expect, chromium, type Browser, type BrowserContext, type LaunchOptions, type Page, type TestInfo } from '@playwright/test'
import { firstRunDismissedStorage, servedBuildKey } from './helpers/firstRunStorage41'
import { collectPageErrors } from './helpers/pageErrors'
import { installFastLoaderClock } from './helpers/navigation'
import { BOOT_PRECOMPILE_MARKS, BOOT_PRECOMPILE_RECORD } from '../src/boot/bootPrecompile.ts'

/**
 * 首访时每处「第一次」之后允许的新编程序数（改前远端 F-N4 28–31、A-N1 23–28）。改后远端（RTX 4090 D，GL）F-N4 2、A-N1 9–10；本机（RTX 4060 Laptop，D3D11）
 * 同一份副本 F-N4 3–4、A-N1 9–12——两个后端的程序变体不同（本机多出的是主菜单出现头 50 ms 的 `CircularRRectOp` / `FillRectOp` / `TextureOp` 与一个 `CircleOp`）。
 * 上限按两个后端的读数各留一两个余量：F-N4 5、A-N1 14。A-N1 剩下的椭圆、路径模板程序副本还没复现出来（报告「260」一节）。
 */
const LIMIT = { 'F-N4': 5, 'A-N1': 14 } as const
/** 每处动作之后数多长（ms）。改前的编译都落在动作后 1.1 s 之内（254 `AN1-FN3-FN4.txt`）。 */
const WINDOW_MS = 1500
/**
 * 普通 profile 第二次打开：每次运行的 PAIRS 对（首访预编的 profile − 从来不预编的 profile）片头时刻之差的中位数，允许的上限（ms）。
 * 依据（远端 RTX 4090 D；推导与两个时段的数据在 `close-2026-11-14/c-flaky304.md`，原始读数在 `close-2026-11-14/c-flaky304/runs/`）：
 * - 噪声：无回归时统计量的 σ。PAIRS=5 实测（同一时段，10 次运行）sd ≈ 98 ms，重采样也是 ≈ 98 ms（重采样时剔除一对片头 18.9 s 的离群读数）；阈值 ≥ 3σ ≈ 294 ms；
 * - 位移：回归（记录写不下，第二次打开每次都预编）时统计量的中位数 D ≈ 711 ms（10 次，范围 576–836）；阈值 ≤ D/2 ≈ 356 ms；
 * - 取 330 ms，在两者之间。PAIRS=3 时的两个时段（安静 σ≈73、较吵 σ≈119，D≈787）见报告。
 */
const PAIRED_TOLERANCE_MS = 330
const PAIRS = 5

const CATEGORIES = ['blink.user_timing', 'disabled-by-default-skia.shaders']

interface TraceEvent {
  name: string
  ph: string
  ts: number
  dur?: number
  pid: number
  cat?: string
  args?: { name?: string }
}

type Use = { baseURL?: string; channel?: string; headless?: boolean; launchOptions?: LaunchOptions; locale?: string }

/**
 * 页内打点：片头、主菜单第一次挂上（MutationObserver，不经 Playwright 轮询）；253 设置抽屉的空闲期光栅预编副本的起止
 * （`drawerAnimator.ts` 的 `prewarmDrawerRaster`：抽屉挪进视口、行内写 `opacity: 0.001`，走完撤掉）。那段副本是 253 有意摊在主菜单空闲期的编译
 * （抽屉里的文字图集、开关、圆角框），不属于「主菜单第一次画」「logo 展开」；它落进哪个窗看空闲回调的时机（远端约十分之一落进 F-N4 窗），所以从两个窗里扣掉、单独记数。
 */
async function installMarks(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen = new Set<string>()
    new MutationObserver(() => {
      for (const [id, name] of [
        ['intro-screen', 'ow260-intro'],
        ['main-menu', 'ow260-menu'],
      ] as const) {
        if (!seen.has(id) && document.querySelector(`[data-testid="${id}"]`)) {
          seen.add(id)
          performance.mark(name)
        }
      }
    }).observe(document, { subtree: true, childList: true })
    let ghost: 'none' | 'on' | 'off' = 'none'
    new MutationObserver(() => {
      const drawer = document.querySelector<HTMLElement>('.settings-overlay')
      const on = !!drawer && drawer.style.opacity === '0.001'
      if (ghost === 'none' && on) {
        ghost = 'on'
        performance.mark('ow260-drawer-ghost-start')
      } else if (ghost === 'on' && !on) {
        ghost = 'off'
        performance.mark('ow260-drawer-ghost-end')
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['style'] })
  })
}

function mark(page: Page, name: string): Promise<void> {
  return page.evaluate((n) => void performance.mark(n), name)
}

interface BootReading {
  intro: number | null
  menu: number | null
  precompileStart: number | null
  precompileDone: string | null
}

/** 页内时钟（相对导航）：片头、主菜单、预编起点；预编结果取 `done` 标记的 detail。 */
function readBoot(page: Page): Promise<BootReading> {
  return page.evaluate((marks) => {
    const at = (n: string): number | null => {
      const e = performance.getEntriesByName(n)[0]
      return e ? Math.round(e.startTime) : null
    }
    const done = performance.getEntriesByName(marks.done)[0] as PerformanceMark | undefined
    return { intro: at('ow260-intro'), menu: at('ow260-menu'), precompileStart: at(marks.start), precompileDone: done ? String(done.detail) : null }
  }, BOOT_PRECOMPILE_MARKS)
}

/** 读页内预编记录此刻落盘的值（`undefined` = 没写过）。 */
function readRecord(page: Page): Promise<unknown> {
  return page.evaluate(
    (r) =>
      new Promise<unknown>((resolve, reject) => {
        const open = indexedDB.open(r.db)
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          if (!db.objectStoreNames.contains(r.store)) {
            db.close()
            resolve(undefined)
            return
          }
          const get = db.transaction(r.store, 'readonly').objectStore(r.store).get(r.key)
          get.onerror = () => reject(get.error)
          get.onsuccess = () => {
            db.close()
            resolve(get.result)
          }
        }
      }),
    BOOT_PRECOMPILE_RECORD,
  )
}

async function withColdBrowser(testInfo: TestInfo, precompiled: boolean, body: (page: Page, browser: Browser, errors: string[]) => Promise<void>): Promise<void> {
  const use = testInfo.project.use as Use
  const lo: LaunchOptions = use.launchOptions ?? {}
  const browser = await chromium.launch({ channel: use.channel, headless: use.headless ?? true, args: lo.args, env: lo.env, ignoreDefaultArgs: lo.ignoreDefaultArgs })
  try {
    const context = await browser.newContext({ baseURL: use.baseURL, viewport: { width: 1280, height: 720 }, locale: use.locale, storageState: firstRunDismissedStorage(new URL(use.baseURL!).origin, {}, { precompiled }) })
    const page = await context.newPage()
    const errors = collectPageErrors(page)
    await installMarks(page)
    await body(page, browser, errors)
    await context.close()
  } finally {
    await browser.close()
  }
}

/**
 * 解析 trace：GPU 进程的 `shader_compile`，按 `[起点标记, 起点 + 毫秒)` 或 `[起点标记, 终点标记)` 分窗。
 * 落在 253 抽屉预编副本期间（`ow260-drawer-ghost-*`，见 `installMarks`；没等到收尾就算到结尾）的编译从各窗扣掉，另记在 `drawerGhost` 窗里。
 */
function readCompiles(buffer: Buffer, spans: Record<string, [string, string | number]>): Record<string, Array<[number, number]>> {
  const parsed = JSON.parse(buffer.toString('utf8')) as { traceEvents?: TraceEvent[] } | TraceEvent[]
  const events = Array.isArray(parsed) ? parsed : (parsed.traceEvents ?? [])
  const gpuPids = new Set(events.filter((e) => e.ph === 'M' && e.name === 'process_name' && /GPU/i.test(e.args?.name ?? '')).map((e) => e.pid))
  const compiles = events.filter((e) => gpuPids.has(e.pid) && e.name === 'shader_compile' && e.ph === 'X')
  const markTs = new Map<string, number>()
  for (const e of events) if ((e.cat ?? '').includes('blink.user_timing') && !markTs.has(e.name)) markTs.set(e.name, e.ts)
  const ghostFrom = markTs.get('ow260-drawer-ghost-start') ?? Infinity
  const ghostTo = markTs.get('ow260-drawer-ghost-end') ?? Infinity
  const inGhost = (c: TraceEvent): boolean => c.ts >= ghostFrom && c.ts < ghostTo
  const out: Record<string, Array<[number, number]>> = {}
  const pick = (a: number, b: number, ghost: boolean): Array<[number, number]> =>
    compiles.filter((c) => c.ts >= a && c.ts < b && inGhost(c) === ghost).map((c) => [Math.round((c.ts - a) / 1000), Math.round((c.dur ?? 0) / 100) / 10])
  for (const [name, [from, to]] of Object.entries(spans)) {
    const a = markTs.get(from)
    const b = typeof to === 'number' ? (a === undefined ? undefined : a + to * 1000) : markTs.get(to)
    out[name] = a === undefined || b === undefined ? [] : pick(a, b, false)
  }
  out.drawerGhost = Number.isFinite(ghostFrom) ? pick(ghostFrom, ghostTo, true) : []
  return out
}

test('260 首访：新浏览器第一次打开本构建，主菜单第一次画（F-N4）与第一次点 logo 展开（A-N1）新编的 Skia 程序不超过上限，预编跑过并记下本构建', async ({}, testInfo) => {
  test.setTimeout(120_000)
  await withColdBrowser(testInfo, false, async (page, browser, errors) => {
    await installFastLoaderClock(page)
    await page.goto('about:blank')
    await browser.startTracing(page, { categories: CATEGORIES })
    await mark(page, 'ow260-nav')
    await page.goto('/')
    const menu = page.getByTestId('main-menu')
    await expect(menu).toHaveAttribute('data-stage', 'initial', { timeout: 30_000 })
    await page.waitForTimeout(WINDOW_MS + 1500)
    await mark(page, 'ow260-expand')
    await page.getByTestId('menu-logo').click()
    await expect(menu).toHaveAttribute('data-stage', 'topLevel')
    await page.waitForTimeout(WINDOW_MS + 200)
    await mark(page, 'ow260-end')
    const boot = await readBoot(page)
    const record = await readRecord(page)
    const buffer = await browser.stopTracing()
    const windows = readCompiles(buffer, { boot: ['ow260-nav', 'ow260-intro'], intro: ['ow260-intro', 'ow260-menu'], 'F-N4': ['ow260-menu', WINDOW_MS], 'A-N1': ['ow260-expand', WINDOW_MS] })
    const counts = Object.fromEntries(Object.entries(windows).map(([k, v]) => [k, { n: v.length, ms: Math.round(v.reduce((s, c) => s + c[1], 0)) }]))
    const ghost = await page.evaluate(() => ['ow260-menu', 'ow260-drawer-ghost-start', 'ow260-drawer-ghost-end'].map((n) => Math.round(performance.getEntriesByName(n)[0]?.startTime ?? NaN)))
    testInfo.annotations.push({ type: '260-first-visit', description: JSON.stringify({ boot, counts, drawerGhostAt: { menu: ghost[0], start: ghost[1], end: ghost[2] }, recordMatches: record === servedBuildKey() }) })
    const seen = Object.values(windows).reduce((s, w) => s + w.length, 0)
    test.skip(seen === 0, '这个渲染后端没有发 shader_compile 事件，读不到首编（SwiftShader / 已缓存）')
    expect(errors).toEqual([])
    expect(windows['F-N4']!.length, `F-N4 主菜单第一次画之后 ${WINDOW_MS} ms 内新编的程序（${JSON.stringify(windows['F-N4'])}）`).toBeLessThanOrEqual(LIMIT['F-N4'])
    expect(windows['A-N1']!.length, `A-N1 第一次点 logo 展开之后 ${WINDOW_MS} ms 内新编的程序（${JSON.stringify(windows['A-N1'])}）`).toBeLessThanOrEqual(LIMIT['A-N1'])
    expect(boot.precompileDone, '首访跑了启动期预编，并且走完（不是超时 / 失败）').toBe('done')
    expect(record, '记下了本构建的标识（与构建产物 index.html 算出的一致）').toBe(servedBuildKey())
  })
})

test('260 回访：浏览器里已有本构建的预编记录（存量 spec 的预置）时不预编', async ({ page }) => {
  await installMarks(page)
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeAttached({ timeout: 30_000 })
  await page.waitForTimeout(500)
  const boot = await readBoot(page)
  expect(errors).toEqual([])
  expect(boot.intro, '片头挂上过').not.toBeNull()
  expect(boot.precompileStart, '回访不挂预编副本（预置的标识与页内算的一致）').toBeNull()
})

/** 普通 profile 打开一次：起浏览器、导航、等主菜单与预编收尾、关掉。返回这次的启动读数。 */
async function openProfile(testInfo: TestInfo, dir: string, seed: 'none' | 'precompiled' | null): Promise<BootReading> {
  const use = testInfo.project.use as Use
  const lo: LaunchOptions = use.launchOptions ?? {}
  const ctx: BrowserContext = await chromium.launchPersistentContext(dir, { channel: use.channel, headless: use.headless ?? true, args: lo.args, env: lo.env, ignoreDefaultArgs: lo.ignoreDefaultArgs, baseURL: use.baseURL, viewport: { width: 1280, height: 720 }, locale: use.locale })
  try {
    if (seed) await ctx.setStorageState(firstRunDismissedStorage(new URL(use.baseURL!).origin, {}, { precompiled: seed === 'precompiled' }) as never)
    const page = ctx.pages()[0] ?? (await ctx.newPage())
    await installMarks(page)
    await page.goto('/')
    await expect(page.getByTestId('main-menu')).toBeAttached({ timeout: 30_000 })
    // 预编在应用挂上 4 帧之后收尾、写记录：等它（首访）或确认没有它（回访）。
    await page.waitForFunction((m) => !performance.getEntriesByName(m.start).length || performance.getEntriesByName(m.done).length > 0, BOOT_PRECOMPILE_MARKS, { timeout: 15_000 })
    await page.waitForTimeout(1000)
    return await readBoot(page)
  } finally {
    await ctx.close()
  }
}

test('260 普通 profile 第二次打开：片头时刻不晚于从来不预编的浏览器（成对读）', async ({}, testInfo) => {
  test.setTimeout(360_000)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ow260-profiles-'))
  const rows: Array<{ pre: [BootReading, BootReading]; never: [BootReading, BootReading] }> = []
  try {
    for (let i = 0; i < PAIRS; i++) {
      // 「首访预编」的 profile：第一次打开没有记录（预编、写记录），第二次打开读到记录（跳过）。
      const a = path.join(root, `pre-${i}`)
      const pre: [BootReading, BootReading] = [await openProfile(testInfo, a, 'none'), await openProfile(testInfo, a, null)]
      // 「从来不预编」的 profile：第一次打开之前就预置了本构建的记录。两边第一次打开都把 GPU 程序磁盘缓存灌过一遍（各自看到的画面）。
      const b = path.join(root, `never-${i}`)
      const never: [BootReading, BootReading] = [await openProfile(testInfo, b, 'precompiled'), await openProfile(testInfo, b, null)]
      rows.push({ pre, never })
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
  testInfo.annotations.push({ type: '260-paired', description: JSON.stringify(rows.map((r) => ({ pre: r.pre.map((b) => [b.intro, b.precompileDone]), never: r.never.map((b) => [b.intro, b.precompileDone]) }))) })
  const median = (xs: number[]): number => [...xs].sort((p, q) => p - q)[Math.floor(xs.length / 2)]!
  for (const r of rows) {
    expect(r.pre[0].precompileDone, '「首访预编」的 profile 第一次打开跑了预编').toBe('done')
    expect(r.pre[1].precompileStart, '同一个 profile 第二次打开跳过预编').toBeNull()
    expect(r.never[0].precompileStart, '预置了记录的 profile 第一次打开不预编').toBeNull()
    expect(r.never[1].precompileStart).toBeNull()
  }
  // 计时：每对之差（各取第二次打开的片头时刻，首访预编 − 从来不预编）的中位数，与阈值比。读数缺失的一对记为 +∞，不会被当成 0 放过。
  const diffs = rows.map((r) => (typeof r.pre[1].intro === 'number' && typeof r.never[1].intro === 'number' ? r.pre[1].intro - r.never[1].intro : Infinity))
  const shift = median(diffs)
  expect(shift, `第二次打开的片头时刻：每对之差（首访预编 − 从来不预编）的中位数 ${shift} ms，阈值 ${PAIRED_TOLERANCE_MS} ms（每对 ${diffs.join(', ')}）`).toBeLessThanOrEqual(PAIRED_TOLERANCE_MS)
})
