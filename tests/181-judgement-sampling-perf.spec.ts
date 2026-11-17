// 181：滑条判定按 1 ms 网格补采样之后，游玩帧耗时不回退——读数仪器，成对比较改前改后两个提交（同一负载下跑）。
//
// 谱面：48 s 的重叠滑条（每 300 ms 一条、折返两次、每条约 1.4 s，同时 4–5 条在判定），autoplay（选歌页 AT 芯片，与 22g 同一入口）。
// 每一局在 5–20 s（谱面时间）这 15 s 里量：rAF 帧间隔（p50 / p95 / 最大 / > 25 ms 帧数），以及 CDP `Performance.getMetrics` 的
// ScriptDuration / TaskDuration 增量摊到每帧（主线程脚本与全部任务的耗时，帧间隔在 vsync 限帧下看不出亚毫秒的差别）。
// 冷档：这个浏览器第一次进游玩；暖档：Esc 回选歌页再开一局，量第二局（`tools/local/README.md`「量长帧先分冷暖」）。
// 断言只守仪器本身（量到了足够的帧、没有页面错误）；改前改后的比较在报告里做。读数写进 `OW_ARTIFACT_DIR/181/perf-<档>.json`。
//
// 运行：node tools/local/e2e.mjs c-judge2 42900 --gpu tests/181-judgement-sampling-perf.spec.ts

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type Page, type CDPSession } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { importMap25e, mapOsz25e } from './helpers/input25e'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'

test.setTimeout(240_000)

const ART_DIR = join(process.env.OW_ARTIFACT_DIR ?? '.tmp/c-judge2-art', '181')
function artifact(name: string, data: unknown): void {
  mkdirSync(ART_DIR, { recursive: true })
  writeFileSync(join(ART_DIR, name), JSON.stringify(data, null, 1))
}

/** 每 300 ms 一条 200 px 直线滑条、折返两次（球速 0.28 px/ms，一段约 714 ms，tick 每 140 px），位置轮转。 */
function sliderObjects(): string[] {
  const out: string[] = []
  let k = 0
  for (let t = 2000; t < 50_000; t += 300, k++) {
    const x = 40 + ((k * 89) % 220)
    const y = 40 + ((k * 61) % 300)
    out.push(`${x},${y},${t},2,0,L|${x + 200}:${y},2,200`)
  }
  return out
}

const OSZ = mapOsz25e({ mode: 0, setId: 918101, objects: sliderObjects(), audioMs: 55_000 })
const WINDOW_FROM_MS = 5000
const WINDOW_TO_MS = 20_000

async function trackTimeMs(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __owCurrentTrackTimeMs?: () => number | null }).__owCurrentTrackTimeMs?.() ?? Number.NaN)
}

async function waitTrack(page: Page, ms: number): Promise<void> {
  await expect.poll(() => trackTimeMs(page), { timeout: 60_000, intervals: [50] }).toBeGreaterThanOrEqual(ms)
}

async function metrics(cdp: CDPSession): Promise<Record<string, number>> {
  const { metrics } = await cdp.send('Performance.getMetrics')
  return Object.fromEntries(metrics.map((m) => [m.name, m.value]))
}

interface PerfReading {
  frames: number
  p50: number
  p95: number
  max: number
  over25: number
  scriptMsPerFrame: number
  taskMsPerFrame: number
  trackSpanMs: number
}

async function measurePlay(page: Page, cdp: CDPSession): Promise<PerfReading> {
  // 跨局边界：上一局的主音轨已经停了，新一局开局前解除捕获闩锁（`tests/helpers/gameplayReady.ts` 头注释）。
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await expect(page.getByTestId('watch-overlay'), '前提：autoplay 局').toHaveCount(1)
  await waitTrack(page, WINDOW_FROM_MS)
  const t0 = await trackTimeMs(page)
  const m0 = await metrics(cdp)
  await page.evaluate(() => {
    const w = window as unknown as { __perf181: { ts: number[]; stop: boolean } }
    const st: { ts: number[]; stop: boolean } = (w.__perf181 = { ts: [], stop: false })
    const loop = (t: number): void => {
      st.ts.push(t)
      if (!st.stop) requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  })
  await waitTrack(page, WINDOW_TO_MS)
  const ts = await page.evaluate(() => {
    const w = window as unknown as { __perf181: { ts: number[]; stop: boolean } }
    w.__perf181.stop = true
    return w.__perf181.ts
  })
  const m1 = await metrics(cdp)
  const t1 = await trackTimeMs(page)
  const d = ts.slice(1).map((t, i) => t - ts[i]!).sort((a, b) => a - b)
  const q = (p: number): number => d[Math.min(d.length - 1, Math.floor(p * d.length))] ?? Number.NaN
  const frames = ts.length
  const delta = (k: string): number => ((m1[k] ?? 0) - (m0[k] ?? 0)) * 1000
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 15_000 })
  return {
    frames,
    p50: q(0.5),
    p95: q(0.95),
    max: d.at(-1) ?? Number.NaN,
    over25: d.filter((x) => x > 25).length,
    scriptMsPerFrame: delta('ScriptDuration') / frames,
    taskMsPerFrame: delta('TaskDuration') / frames,
    trackSpanMs: t1 - t0,
  }
}

test('181 游玩帧耗时读数：重叠滑条 autoplay，冷档（第一局）与暖档（同一浏览器第二局）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importMap25e(page, OSZ)
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-at').click()
  await closeSongSelectMods(page)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')

  const cold = await measurePlay(page, cdp)
  artifact('perf-cold.json', cold)
  const warm = await measurePlay(page, cdp)
  artifact('perf-warm.json', warm)
  console.log(`181 perf cold ${JSON.stringify(cold)}`)
  console.log(`181 perf warm ${JSON.stringify(warm)}`)

  for (const r of [cold, warm]) {
    expect(r.trackSpanMs, '量的是 15 s 谱面时间').toBeGreaterThanOrEqual(WINDOW_TO_MS - WINDOW_FROM_MS - 100)
    expect(r.frames, '量到了足够的帧').toBeGreaterThan(200)
  }
  expect(errors).toEqual([])
})
