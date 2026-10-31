// 28e：打断正在走的 Web Audio 曲线（DEBTS D278）。
//
// 第一阶段只写好、没有运行（浏览器通道待 leader 放行）。第二阶段命令：
//   node tools/local/e2e.mjs 28e 42295 --gpu --trace off tests/28e-*.spec.ts
//
// 主用例走产品路径：进场扫频途中按 Esc。`exitLoaderSweep` → `scheduleExit` → `replaceParamCurve`（src/audio/paramCurve.ts）
// 用共用函数打断正在走的进场曲线。断言：不抛（页面错误为空）；高通从 Esc 那一刻起，30 / 100 / 200 ms 附近的读数单调不增、
// 不高于 Esc 那一刻（容差 5 Hz：采样与渲染线程的写回差几毫秒）。
// 只能走产品路径：共用函数只在构建产物里。spec 直接 import 源文件的话，副本里的变异碰不到它。
// 拔线 · 打断 API（`cancelAndHoldAtTime`）：浏览器用例抓不住它——重放要渲染线程恰好插在主线程的两次调用之间（见 paramCurve.ts 文件头），单次打断几乎不撞上（段 A 实测：副本 ×2 绿 4/4，×10 绿 20/20）。这一根由守卫单测 `src/audio/cancelAndHoldGuard.test.mts` 守住（issue 28e 第 97 行的接受）。
// 拔线 · 共用函数去掉 `cancelScheduledValues`（端到端，判据见 issue 28e 第 100–102 行）：新曲线撞上进场曲线，本文件主用例的「页面错误为空」红（段 A2 实测：副本 ×2 红，4/4，页面错误是 `setValueCurveAtTime … overlaps`）。
//
// 对照用例：同一夹具（真实 AudioContext 上一条下扫的曲线），截断点放在将来，30 ms 后读数回升。它证明夹具测得出 Chromium 的重放。
// 将来浏览器升级、对照不再回升时，用例写标注（annotation），不静默通过。
//
// 机制与证据：src/audio/paramCurve.ts 文件头；门禁记录 .scratch/rebuild/lane-reports-2026-10-01/gate-2026-10-24/README.md。

import { expect, test, type Page } from '@playwright/test'
import {
  DEFAULT_FIXTURE,
  installBiquadProbe,
  installFocusStub,
  loaderOsz,
  loaderRoot,
  openLibraryWith,
  readSweepFilters,
  startFromSelect,
  startSweepSampler,
  stopSweepSampler,
  sweepAttached,
  type SweepSample,
} from './helpers/loader16b'
import { useRealLoaderClock } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'

test.setTimeout(150_000)

/** 读数的容差（Hz）：采样与渲染线程的写回差几毫秒。 */
const HZ_TOLERANCE = 5
/** 「Esc 之后 N ms」的读数允许偏离的时间（ms），与 16b 的 TIME_TOLERANCE_MS 同一量级。 */
const TIME_TOLERANCE_MS = 40

interface Point {
  elapsedMs: number
  hz: number
}

async function openFixture(page: Page): Promise<string[]> {
  useRealLoaderClock(page)
  await installFocusStub(page)
  await page.addInitScript(installBiquadProbe)
  const errors = collectPageErrors(page)
  await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
  return errors
}

/** 高通或低通的读数。时间轴是滤镜自己的 ctx 时间，相对创建那一刻（与 16b 的 elapsedSeries 同一口径）。 */
function series(samples: readonly SweepSample[], kind: 'low' | 'high'): Point[] {
  const out: Point[] = []
  for (const sample of samples) {
    const reading = sample[kind]
    if (reading) out.push({ elapsedMs: (reading.ctxSec - reading.createdSec) * 1000, hz: reading.hz })
  }
  return out
}

/** 离 `atMs` 最近的一个读数；偏离超过 `windowMs` 时返回 undefined。 */
function nearest(points: readonly Point[], atMs: number, windowMs: number): Point | undefined {
  let best: Point | undefined
  for (const p of points) {
    if (best === undefined || Math.abs(p.elapsedMs - atMs) < Math.abs(best.elapsedMs - atMs)) best = p
  }
  return best !== undefined && Math.abs(best.elapsedMs - atMs) <= windowMs ? best : undefined
}

/**
 * 读数窗口从本次运行实测的帧间隔推出（D389-c）：采样器每个 rAF 取一次，Esc 前后、[Esc, Esc+260] 之内相邻两个读数之间的最大间隔是这次运行里最长的一段空档。
 * 目标时刻若落在空档里，离它最近的读数最远是整段空档（取一半不够：目标靠近空档的一端时，另一端的读数离它可能有整段那么远）。
 * 所以窗口取整段最大空档，不小于 TIME_TOLERANCE_MS。采样器停摆会让空档变大、窗口跟着变大，这一点由 `coverageMinCount` 的覆盖度判据抓住。
 */
function readingWindowMs(points: readonly Point[], escElapsed: number): number {
  const before = points.filter((p) => p.elapsedMs < escElapsed).at(-1)
  const seq: Point[] = []
  if (before !== undefined) seq.push(before)
  for (const p of points) if (p.elapsedMs >= escElapsed + 10 && p.elapsedMs <= escElapsed + 260) seq.push(p)
  let maxGap = 0
  for (let i = 1; i < seq.length; i++) maxGap = Math.max(maxGap, seq[i]!.elapsedMs - seq[i - 1]!.elapsedMs)
  return Math.max(TIME_TOLERANCE_MS, maxGap)
}

/**
 * 覆盖度判据（D389-c）：Esc 之后 10–260 ms 内的读数数量，不少于「本次运行平均帧间隔」推出的门槛（窗口内帧数的一半，同 16b 的采样门槛）。
 * 窗口放宽之后，采样器停摆只能靠这一条抓住。
 */
function coverageMinCount(points: readonly Point[]): { min: number; meanGapMs: number } {
  const meanGapMs = points.length < 2 ? Number.NaN : (points.at(-1)!.elapsedMs - points[0]!.elapsedMs) / (points.length - 1)
  return { min: Math.floor(250 / meanGapMs / 2), meanGapMs }
}

test.describe('28e 进场扫频途中按 Esc：共用函数打断正在走的曲线', () => {
  for (const delayMs of [120, 240]) {
    test(`进场 ${delayMs} ms 时按 Esc：不抛；高通在 Esc 之后 30/100/200 ms 的读数单调不增、不高于 Esc 那一刻`, async ({ page }) => {
      const errors = await openFixture(page)
      // 采样器在进入装配之前就开：Esc 之前必须已经有读数（进场 120 ms 时，装配之后几帧内就到 Esc，晚开的采样器会一个都没采到）。
      await startSweepSampler(page)
      await startFromSelect(page)
      await expect(loaderRoot(page)).toBeVisible({ timeout: 15_000 })
      await expect.poll(async () => (await readSweepFilters(page)).low !== null, { timeout: 5_000 }).toBe(true)

      // 等到进场后 delayMs（滤镜自己的 ctx 时间），然后在同一帧里发 Esc（与 16b 的 Esc 用例同一做法）。
      const escElapsed = await page.evaluate(
        (delay) =>
          new Promise<number>((resolve) => {
            const read = (window as unknown as { __owReadSweep: () => { low: { ctxSec: number; createdSec: number } | null } }).__owReadSweep
            const tick = (): void => {
              const low = read().low
              if (low && (low.ctxSec - low.createdSec) * 1000 >= delay) {
                const elapsed = (low.ctxSec - low.createdSec) * 1000
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
                resolve(elapsed)
              } else requestAnimationFrame(tick)
            }
            tick()
          }),
        delayMs,
      )
      expect(escElapsed, 'Esc 落在进场途中（进场曲线还没走完）').toBeLessThan(650)

      await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
      await expect.poll(() => sweepAttached(page), { timeout: 5_000, message: '退场走完后滤镜被摘掉' }).toBe(false)
      const samples = await stopSweepSampler(page)

      const highs = series(samples, 'high')
      const escHz = highs.filter((p) => p.elapsedMs < escElapsed).at(-1)?.hz
      expect(escHz, 'Esc 之前有高通读数').toBeDefined()
      const after = highs.filter((p) => p.elapsedMs >= escElapsed + 10)
      const win = readingWindowMs(highs, escElapsed)
      const cov = coverageMinCount(highs)
      const inSpan = after.filter((p) => p.elapsedMs <= escElapsed + 260).length
      expect(inSpan, `Esc 之后 10–260 ms 的读数数量（门槛 ≥ ${cov.min}，本次平均帧间隔 ${cov.meanGapMs.toFixed(1)} ms）：采样器不能停摆`).toBeGreaterThanOrEqual(cov.min)
      for (const ms of [30, 100, 200]) {
        expect(nearest(after, escElapsed + ms, win), `Esc 之后 ${ms} ms 附近有读数（窗口 ±${win.toFixed(0)} ms）`).toBeDefined()
      }
      for (let i = 1; i < after.length; i++) {
        expect(after[i]!.hz, `高通在 Esc 之后不应回升（@${after[i]!.elapsedMs.toFixed(0)} ms）`).toBeLessThanOrEqual(after[i - 1]!.hz + HZ_TOLERANCE)
      }
      for (const p of after) {
        expect(p.hz, `高通读数不应高于 Esc 那一刻（@${p.elapsedMs.toFixed(0)} ms）`).toBeLessThanOrEqual(escHz! + HZ_TOLERANCE)
      }
      // 从首点走向末值：退场是 300 ms 线性到 0，所以 Esc 后 200 ms 的读数应明显低于 Esc 那一刻。
      const at200 = nearest(after, escElapsed + 200, win)
      expect(at200!.hz, 'Esc 后 200 ms 高通已经在往 0 走').toBeLessThan(escHz! - HZ_TOLERANCE)
      // 读数取离目标时刻最近的一帧（窗口 ±win ms，见 readingWindowMs）。annotation 里写出实际取到的偏移，读数才能对上时间。
      const readings = [30, 100, 200]
        .map((ms) => {
          const p = nearest(after, escElapsed + ms, win)
          return `${ms} ms 实取 ${p ? (p.elapsedMs - escElapsed).toFixed(0) : '无'} ms 后 ${p?.hz.toFixed(1) ?? '无'} Hz`
        })
        .join('，')
      test.info().annotations.push({ type: 'esc-interrupt', description: `Esc @${escElapsed.toFixed(0)} ms，Esc 那一刻高通 ${escHz!.toFixed(1)} Hz；读数窗口 ±${win.toFixed(0)} ms；${readings}` })
      expect(errors, '页面错误为空（不抛 NotSupportedError）').toEqual([])
    })
  }
})

test('28e 对照：同一夹具，截断点放在将来的打断 API 之后读数回升（夹具测得出 Chromium 的重放）', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
    const ctx = new AudioContext({ sampleRate: 44100 })
    await ctx.resume()
    const osc = ctx.createOscillator()
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 22049
    osc.connect(filter).connect(ctx.destination)
    osc.start()
    await sleep(100)
    const curve = new Float32Array(64)
    for (let i = 0; i < 64; i++) curve[i] = 22049 + (1000 - 22049) * (i / 63)
    filter.frequency.setValueCurveAtTime(curve, ctx.currentTime, 0.65)
    await sleep(160)
    const before = filter.frequency.value
    filter.frequency.cancelAndHoldAtTime(ctx.currentTime + 0.12)
    await sleep(30)
    const after = filter.frequency.value
    await ctx.close()
    return { before, after }
  })
  if (result.after > result.before + 1) {
    test.info().annotations.push({ type: 'control', description: `对照回升：${result.before.toFixed(1)} → ${result.after.toFixed(1)} Hz（夹具测得出重放）` })
  } else {
    test.info().annotations.push({
      type: 'control-stale',
      description: `对照没有回升（${result.before.toFixed(1)} → ${result.after.toFixed(1)} Hz）：这个夹具现在测不出截断点在将来时的重放，主用例的「不回升」失去对照，需要重新查浏览器行为`,
    })
  }
})
