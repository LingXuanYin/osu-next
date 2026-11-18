// 247：过渡屏期间（点「开始」到起播）不再有几百毫秒的长帧。
//
// 改前（远端 RTX 4090 D，新浏览器第一次进过渡屏，`close-2026-11-14/c-loader.md` 247 节）过渡屏期间的最长帧 350–550 ms，
// 加载圈、logo、元数据面板在这几段里停住。逐线程归因（trace + CPU profile）：几乎全是 WebGL 的「第一次」成本落在过渡屏里——
//   ① 这个浏览器的第一个 WebGL 上下文（Pixi 自动探测的试探上下文）约 170–260 ms，GPU 进程主线程同时停住；
//   ② 正式上下文与扩展清单、精度试探上下文，与过渡屏刚出现时的光栅排在同一个 GPU 主线程上，合计 440–560 ms 的一个任务；
//   ③ 游玩用的 WebGL 程序逐个同步链接（`shaderWarmup.ts` 每条一个任务、背景模糊滤镜在场景第一帧），每个 60–510 ms。
// 官方在启动时的 Loader 里建渲染器、预编译着色器（`osu.Game/Screens/Loader.cs:117-144` 的 `ShaderPrecompiler`），过渡屏期间 UI 线程不做这些。
//
// 量法与 243 相同：每条用例自己起一个新浏览器（读到的总是「这个浏览器第一次」，冷启动才是玩家第一次开局的样子），页内逐帧记 rAF，
// 过渡屏期间 = 点「开始」那一刻到 `data-play-state` 变成 `playing`，判据是这段里帧间隔的最大值。
import { test, expect, chromium, type LaunchOptions, type Page } from '@playwright/test'
import { buildFixtureOsz, grayPng, installSlowTrackDecode, setSlowDecodeMs, parkPointerOffLoaderColumn } from './helpers/framebuffer36c'
import { installTrackTimeCapture } from './helpers/trackTime'
import { gotoSongSelect } from './helpers/navigation'
import { firstRunDismissedStorage } from './helpers/firstRunStorage41'

/**
 * 过渡屏期间最长帧的上限（ms）。依据见报告 `close-2026-11-14/c-loader.md` 247 节（远端 RTX 4090 D、60 Hz，两种场景）。
 * 与帧率挂钩的下限：至少是点「开始」之前选歌页静止时帧间隔中位数的 6 倍（本机远程桌面下 rAF 约 31 ms，远端 16.7 ms）。
 */
const LIMIT_MS = 200

/** 页内逐帧记 rAF 时刻，并记下 `data-play-state` 变成 `playing` 的时刻。要在导航之前装。 */
async function installFrameLog(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const d = { raf: [] as number[], playAt: -1, clickAt: -1, last: '' }
    ;(window as unknown as { __ow247: typeof d }).__ow247 = d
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

interface LoaderFrames {
  /** 点「开始」到起播之间的各帧间隔（ms）。 */
  readonly gaps: number[]
  /** 点「开始」之前 1 s（选歌页静止）的帧间隔中位数。 */
  readonly calmMedianMs: number
  /** 点「开始」到起播的时长。 */
  readonly loaderMs: number
}

async function readLoaderFrames(page: Page): Promise<LoaderFrames> {
  return page.evaluate(() => {
    const d = (window as unknown as { __ow247: { raf: number[]; playAt: number; clickAt: number } }).__ow247
    const c = d.clickAt
    const p = d.playAt
    const gaps: number[] = []
    for (let i = 1; i < d.raf.length; i++) {
      const a = d.raf[i - 1]!
      const b = d.raf[i]!
      if (b > c && a < p) gaps.push(Math.round((b - a) * 10) / 10)
    }
    const before = d.raf.filter((t) => t >= c - 1000 && t < c)
    const calm = before.slice(1).map((t, i) => t - before[i]!).sort((x, y) => x - y)
    return { gaps, calmMedianMs: Math.round((calm[Math.floor(calm.length / 2)] ?? NaN) * 10) / 10, loaderMs: Math.round(p - c) }
  })
}

/** 新起一个浏览器，导入 36c 用例 8b 的谱面（灰背景、600 s 处一个圆），开局（`decodeDelayMs` > 0 时主音轨解码拖这么久，过渡屏停得更久），读过渡屏期间的帧。 */
async function measureColdLoader(testInfo: import('@playwright/test').TestInfo, decodeDelayMs: number): Promise<LoaderFrames> {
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
    const osz = buildFixtureOsz({ title: '247 loader frames', background: grayPng(120), hitObjects: ['256,192,600000,5,0,0:0:0:0:'] })
    await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-247.osz', mimeType: 'application/octet-stream', buffer: osz })
    const startButton = page.getByTestId('start-difficulty').first()
    await expect(startButton).toBeVisible({ timeout: 20000 })
    await setSlowDecodeMs(page, decodeDelayMs)
    await page.waitForTimeout(1200)
    await page.evaluate(() => {
      ;(window as unknown as { __ow247: { clickAt: number } }).__ow247.clickAt = performance.now()
    })
    await startButton.click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 30000 })
    const frames = await readLoaderFrames(page)
    await context.close()
    return frames
  } finally {
    await browser.close()
  }
}

function judge(frames: LoaderFrames, what: string): void {
  const longest = Math.max(...frames.gaps)
  const limit = Math.max(LIMIT_MS, 6 * frames.calmMedianMs)
  const long = frames.gaps.filter((g) => g >= 50)
  test.info().annotations.push({ type: '247', description: JSON.stringify({ what, longest, limit, calmMedianMs: frames.calmMedianMs, loaderMs: frames.loaderMs, long }) })
  expect(Number.isFinite(frames.calmMedianMs), `${what}：点「开始」之前要读到帧间隔`).toBe(true)
  expect(frames.gaps.length, `${what}：过渡屏期间要有帧`).toBeGreaterThan(0)
  expect(longest, `${what}：过渡屏期间的最长帧不超过 ${limit} ms（选歌页静止时帧间隔中位数 ${frames.calmMedianMs} ms；≥ 50 ms 的帧 ${long.join(' / ')}）`).toBeLessThanOrEqual(limit)
}

test('247-1：新浏览器第一次进过渡屏（照常加载），过渡屏期间没有长帧', async ({}, testInfo) => {
  test.setTimeout(120_000)
  judge(await measureColdLoader(testInfo, 0), '照常加载')
})

test('247-2：同上，主音轨解码拖 2.5 s（过渡屏停得更久），过渡屏期间没有长帧', async ({}, testInfo) => {
  test.setTimeout(120_000)
  judge(await measureColdLoader(testInfo, 2500), '加载拖长')
})
