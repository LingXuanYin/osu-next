// 243：起播后头 500 ms 不再有长帧。
//
// 改前（远端 RTX 4090 D，新浏览器第一次起播，`close-2026-11-14/c-start.md`）起播后头 450 ms 里有两个长帧：
//   ① 起播第一帧 133–200 ms：游戏循环第一次写 `scoreState`，HUD（`ArgonHud` + 排行榜）、休息段覆盖层、低血红边在这一帧的 Svelte 刷新里才挂载
//      （挂载、首次排版、休息段阴影位图的生成），全在主线程；
//   ② 紧接着一帧 216–267 ms：GPU 进程主线程在编 Skia 程序（`driver_link_program`），是第一次光栅刚挂上的 HUD 时用到的绘制程序。
// 修法是把「第一次」的成本挪到加载期（过渡屏还在的时候）：装配时挂一份 HUD 预热副本（透明度 0.001，不为 0 才会光栅），光栅过几帧后卸掉；
// 休息段阴影位图也在装配时先生成。真 HUD 仍在起播第一帧挂（它的计时以挂载为起点，对应官方 `LoadComplete`）。
//
// 量法：每条用例自己起一个新浏览器（与 Playwright 的 worker、用例顺序无关，读到的总是「这个浏览器第一次」——冷启动才是玩家第一次开局的样子，
// 编过的 GPU 程序在同一个浏览器里会复用，暖的读数量不到 ②），页内逐帧记 rAF，起播时刻取 `data-play-state` 变成 `playing` 的那一刻，
// 判据是跨过起播后 500 ms 内的帧间隔的最大值。
import { test, expect, chromium, type LaunchOptions, type Page } from '@playwright/test'
import { buildFixtureOsz, grayPng, installSlowTrackDecode, setSlowDecodeMs, parkPointerOffLoaderColumn } from './helpers/framebuffer36c'
import { installTrackTimeCapture } from './helpers/trackTime'
import { gotoSongSelect } from './helpers/navigation'
import { firstRunDismissedStorage } from './helpers/firstRunStorage41'

/** 起播后量多长（ms）。 */
const WINDOW_MS = 500
/**
 * 最长帧的上限（ms）。依据（远端 RTX 4090 D、60 Hz，两种场景，报告 `close-2026-11-14/c-start.md` 243 节）：改前最长帧 150–267 ms（20 次全红）；
 * 改后 50–83 ms（定稿的预热副本方案，×5 两种场景共 10 次）。取 120：两边各留约两帧（16.7 ms）的余量。
 * 与帧率挂钩的下限：至少是开局前选歌页静止时帧间隔中位数的 4 倍（本机远程桌面下 rAF 约 31 ms，远端 16.7 ms）。
 * 基准不取起播前的加载期：照常加载时起播前那 1 s 正是装配期，帧本来就稀（远端改前中位数 83–133 ms），拿它当基准会把上限抬到 300–500 ms。
 */
const LIMIT_MS = 120

/** 页内逐帧记 rAF 时刻，并记下 `data-play-state` 变成 `playing` 的时刻。要在导航之前装。 */
async function installFrameLog(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const d = { raf: [] as number[], playAt: -1, calmUntil: -1, last: '' }
    ;(window as unknown as { __ow243: typeof d }).__ow243 = d
    const tick = (t: number): void => {
      d.raf.push(t)
      if (d.raf.length > 20000) d.raf.splice(0, 10000)
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    new MutationObserver((records) => {
      for (const r of records) {
        const v = (r.target as Element).getAttribute('data-play-state') ?? ''
        if (v === 'playing' && d.last !== 'playing' && d.playAt < 0) d.playAt = performance.now()
        d.last = v
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-play-state'] })
  })
}

interface StartFrames {
  /** 跨过起播后 `WINDOW_MS` 内的各帧间隔（ms）。 */
  readonly gaps: number[]
  /** 点「开始」之前 1 s（选歌页静止）的帧间隔中位数。 */
  readonly calmMedianMs: number
  /** 点「开始」到起播之间（过渡屏）的最长帧（只记不判）。 */
  readonly loaderMaxMs: number
}

async function readStartFrames(page: Page): Promise<StartFrames> {
  return page.evaluate((windowMs) => {
    const d = (window as unknown as { __ow243: { raf: number[]; playAt: number; calmUntil: number } }).__ow243
    const p = d.playAt
    const gaps: number[] = []
    for (let i = 1; i < d.raf.length; i++) {
      const a = d.raf[i - 1]!
      const b = d.raf[i]!
      if (b > p && a < p + windowMs) gaps.push(Math.round((b - a) * 10) / 10)
    }
    const c = d.calmUntil
    const before = d.raf.filter((t) => t >= c - 1000 && t < c)
    const calm = before.slice(1).map((t, i) => t - before[i]!).sort((x, y) => x - y)
    // 只记不判：点「开始」到起播之间（过渡屏）的最长帧——243 把成本挪到这一段，报告里对照改前改后。
    let loaderMaxMs = 0
    for (let i = 1; i < d.raf.length; i++) if (d.raf[i - 1]! >= c && d.raf[i]! <= p) loaderMaxMs = Math.max(loaderMaxMs, d.raf[i]! - d.raf[i - 1]!)
    return { gaps, calmMedianMs: Math.round((calm[Math.floor(calm.length / 2)] ?? NaN) * 10) / 10, loaderMaxMs: Math.round(loaderMaxMs * 10) / 10 }
  }, WINDOW_MS)
}

/** 在一个新起的浏览器里导入 36c 用例 8b 的谱面（灰背景、600 s 处一个圆），开局（`decodeDelayMs` > 0 时主音轨解码拖这么久，过渡屏停得更久），读起播前后的帧。 */
async function measureColdStart(testInfo: import('@playwright/test').TestInfo, decodeDelayMs: number): Promise<StartFrames> {
  const use = testInfo.project.use as { baseURL?: string; channel?: string; headless?: boolean; launchOptions?: LaunchOptions; viewport?: { width: number; height: number } | null; locale?: string }
  const lo: LaunchOptions = use.launchOptions ?? {}
  const browser = await chromium.launch({ channel: use.channel, headless: use.headless ?? true, args: lo.args, env: lo.env, ignoreDefaultArgs: lo.ignoreDefaultArgs })
  try {
    const context = await browser.newContext({
      baseURL: use.baseURL,
      viewport: use.viewport ?? { width: 1280, height: 720 },
      locale: use.locale,
      storageState: firstRunDismissedStorage(new URL(use.baseURL!).origin),
    })
    const page = await context.newPage()
    await installFrameLog(page)
    await installSlowTrackDecode(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    const osz = buildFixtureOsz({ title: '243 start frames', background: grayPng(120), hitObjects: ['256,192,600000,5,0,0:0:0:0:'] })
    await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-243.osz', mimeType: 'application/octet-stream', buffer: osz })
    const startButton = page.getByTestId('start-difficulty').first()
    await expect(startButton).toBeVisible({ timeout: 20000 })
    await setSlowDecodeMs(page, decodeDelayMs)
    await page.waitForTimeout(1200)
    await page.evaluate(() => {
      ;(window as unknown as { __ow243: { calmUntil: number } }).__ow243.calmUntil = performance.now()
    })
    await startButton.click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 30000 })
    await page.waitForTimeout(WINDOW_MS + 300)
    const frames = await readStartFrames(page)
    await context.close()
    return frames
  } finally {
    await browser.close()
  }
}

function judge(frames: StartFrames, what: string): void {
  const longest = Math.max(...frames.gaps)
  const limit = Math.max(LIMIT_MS, 4 * frames.calmMedianMs)
  test.info().annotations.push({ type: '243', description: JSON.stringify({ what, longest, limit, calmMedianMs: frames.calmMedianMs, loaderMaxMs: frames.loaderMaxMs, gaps: frames.gaps }) })
  expect(Number.isFinite(frames.calmMedianMs), `${what}：开局前要读到帧间隔`).toBe(true)
  expect(frames.gaps.length, `${what}：起播后 ${WINDOW_MS} ms 内要有帧`).toBeGreaterThan(0)
  expect(longest, `${what}：起播后 ${WINDOW_MS} ms 内的最长帧不超过 ${limit} ms（开局前帧间隔中位数 ${frames.calmMedianMs} ms；各帧 ${frames.gaps.join(' / ')}）`).toBeLessThanOrEqual(limit)
}

test('243-1：新浏览器第一次起播（过渡屏照常停留），起播后 500 ms 内没有长帧', async ({}, testInfo) => {
  test.setTimeout(120_000)
  judge(await measureColdStart(testInfo, 0), '照常加载')
})

test('243-2：同上，主音轨解码拖 2.5 s（36c 用例 8b 的场景），起播后 500 ms 内没有长帧', async ({}, testInfo) => {
  test.setTimeout(120_000)
  judge(await measureColdStart(testInfo, 2500), '加载拖长')
})
