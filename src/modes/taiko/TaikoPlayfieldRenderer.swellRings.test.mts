// 18g（D245）：摇铃的两环与判定后本体淡出——真实渲染器（`create()` → `render()` → 钩子读数）上的单测。
//
// **测的是哪一层**：渲染器的真实 Pixi 状态经 `window.__owVisibility()` 读出（`taikoSwell` 的尺度 / alpha、物件的 alpha、`bodyScale`）。
// 期望值由 `OFFICIAL` 里逐字抄自 `pinned-b11b274d` 的常数与下面手写的官方公式算出；阻尼按官方 `Interpolation.DampContinuously` 逐帧复算。
// 桩与公式见 `taikoRendererTestKit.mts`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../../scoring/hitResult.ts'
import { createRenderer, installBrowserStubs, readingOf, rulesetOf, swellState } from './taikoRendererTestKit.mts'

const S = 20_000
/** 0.1 = 官方 Multiplier 1（`TAIKO_BASE_SCROLL_PX_PER_MS`，18h）。 */
const SPEED = 0.1
const W = 1280
const H = 720

/** `DefaultSwell.cs` / `DrawableSwell.cs` / framework 的官方常数与公式（手写，`pinned-b11b274d`）。 */
const OFFICIAL = {
  targetRingScale: 5, // DefaultSwell.cs:25
  ringAppearOffsetMs: 100, // :164
  targetRingDurationMs: 400, // :166
  expandingScaleHalfLifeMs: 35, // :148
  expandingAlphaHalfLifeMs: 250, // :149
  bodyFadeMs: 300, // :171,173-174
  bodyFadeScale: 1.4, // :174
  alphaBumpDivisor: 16, // :136
  alphaBumpMin: 0.1,
  alphaBumpMax: 0.6,
  requiredHits: 10, // swellState 夹具
}

function officialDampContinuously(current: number, target: number, halfTime: number, elapsed: number): number {
  return current + (target - current) * (1 - Math.pow(0.5, elapsed / halfTime))
}
function outQuint(t: number): number {
  const u = t - 1
  return u * u * u * u * u + 1
}
function outQuad(t: number): number {
  return t * (2 - t)
}
function officialTargetScale(completion: number): number {
  return 1 + Math.min(OFFICIAL.targetRingScale - 1, (OFFICIAL.targetRingScale - 1) * completion * 1.3)
}
function officialBump(completion: number): number {
  return Math.min(OFFICIAL.alphaBumpMax, Math.max(OFFICIAL.alphaBumpMin, completion / OFFICIAL.alphaBumpDivisor))
}

test('18g（D245）：目标环的时间线：到达判定位置 100 ms 后才放大，500 ms 时尺度为 5，之后恒为 5', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const swell = swellState(S, S + 1000, 0, SPEED)
  const ruleset = rulesetOf([swell])
  const targetScaleAt = (elapsed: number): number => {
    renderer.render(ruleset, S + elapsed)
    const reading = readingOf(readHook(), S)
    assert.ok(reading?.taikoSwell, `S+${elapsed} 时摇铃应当在场并带 taikoSwell 读数`)
    return reading.taikoSwell.targetRingScale
  }
  assert.equal(targetScaleAt(0), 1)
  assert.equal(targetScaleAt(OFFICIAL.ringAppearOffsetMs), 1, '100 ms 时仍为 1')
  assert.ok(targetScaleAt(OFFICIAL.ringAppearOffsetMs + 1) > 1, '101 ms 时已开始放大')
  const mid = 300
  const midWant = 1 + (OFFICIAL.targetRingScale - 1) * outQuint((mid - OFFICIAL.ringAppearOffsetMs) / OFFICIAL.targetRingDurationMs)
  assert.ok(Math.abs(targetScaleAt(mid) - midWant) < 1e-9, `300 ms 时应为官方 OutQuint 的中途值 ${midWant}`)
  assert.ok(Math.abs(targetScaleAt(OFFICIAL.ringAppearOffsetMs + OFFICIAL.targetRingDurationMs) - OFFICIAL.targetRingScale) < 1e-9, '500 ms 时尺度为 5')
  assert.ok(Math.abs(targetScaleAt(900) - OFFICIAL.targetRingScale) < 1e-9, '之后恒为 5')
})

test('18g（D245）：连打过程中扩张环尺度随完成度单调增、不超过 5，逐帧与官方 DampContinuously 复算一致', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const swell = swellState(S, S + 2000, 0, SPEED)
  const ruleset = rulesetOf([swell])
  // 每 16 ms 一帧；按帧号给出 hitsSoFar（第 10、12、15、20、25 帧各有一次命中，最后一次命中后 hitsSoFar 停在 6）。
  const hitsAtFrame = (k: number): number => (k >= 25 ? 6 : k >= 20 ? 5 : k >= 15 ? 4 : k >= 12 ? 3 : k >= 10 ? 2 : 0)
  // 官方模型的逐帧复算：`DefaultSwell.cs:136`（命中加 alpha）先于 `:145-149`（Update 阻尼）。
  let wantScale = 1
  let wantAlpha = 0
  let hitsSeen = 0
  let prevScale = 1
  const FRAMES = 40
  for (let k = 0; k <= FRAMES; k++) {
    swell.hitsSoFar = hitsAtFrame(k)
    const delta = k === 0 ? 0 : 16
    if (k === 0) {
      wantScale = officialTargetScale(0)
      wantAlpha = 0
    } else {
      while (hitsSeen < swell.hitsSoFar) {
        hitsSeen++
        wantAlpha += officialBump(hitsSeen / OFFICIAL.requiredHits)
      }
      const completion = swell.hitsSoFar / OFFICIAL.requiredHits
      wantScale = officialDampContinuously(wantScale, officialTargetScale(completion), OFFICIAL.expandingScaleHalfLifeMs, delta)
      wantAlpha = officialDampContinuously(wantAlpha, completion / OFFICIAL.alphaBumpDivisor, OFFICIAL.expandingAlphaHalfLifeMs, delta)
    }
    renderer.render(ruleset, S + 16 * k)
    const reading = readingOf(readHook(), S)!.taikoSwell!
    assert.ok(Math.abs(reading.expandingRingScale - wantScale) < 1e-9, `第 ${k} 帧扩张环尺度 ${reading.expandingRingScale}，官方复算 ${wantScale}`)
    assert.ok(Math.abs(reading.expandingRingAlpha - Math.min(1, wantAlpha)) < 1e-9, `第 ${k} 帧扩张环 alpha ${reading.expandingRingAlpha}，官方复算 ${wantAlpha}`)
    assert.ok(reading.expandingRingScale >= prevScale - 1e-12, `第 ${k} 帧扩张环尺度不应下降`)
    assert.ok(reading.expandingRingScale <= OFFICIAL.targetRingScale + 1e-12, '扩张环尺度不超过 5')
    prevScale = reading.expandingRingScale
  }
  // 暂停：同一个游玩时刻再渲染一次，阻尼不走（帧间增量为 0）。
  const before = readingOf(readHook(), S)!.taikoSwell!
  renderer.render(ruleset, S + 16 * FRAMES)
  const after = readingOf(readHook(), S)!.taikoSwell!
  assert.equal(after.expandingRingScale, before.expandingRingScale, '暂停时扩张环尺度不变')
  assert.equal(after.expandingRingAlpha, before.expandingRingAlpha, '暂停时扩张环 alpha 不变')
})

test('18g（D245）：判定后本体 300 ms 内淡出、放大到 1.4，以完成摇铃的那一次按键为判定时刻', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const judgedAt = S + 600
  const swell = swellState(S, S + 1000, 0, SPEED)
  swell.hitsSoFar = OFFICIAL.requiredHits
  // 判定前（还没完成）：本体满透明度、尺度 1。
  renderer.render(rulesetOf([swell]), judgedAt - 10)
  let reading = readingOf(readHook(), S)!
  assert.equal(reading.alpha, 1)
  assert.equal(reading.taikoSwell!.bodyScale, 1)
  // 完成：`handleSwellPress` 先写 pressLog、再 finalize，末尾的 timeMs 就是判定时刻。
  swell.judged = true
  swell.result = HitResult.LargeBonus
  swell.pressLog = [{ timeMs: judgedAt, deliveredAtMs: judgedAt, isCentre: true }]
  renderer.render(rulesetOf([swell]), judgedAt + 150)
  reading = readingOf(readHook(), S)!
  assert.ok(Math.abs(reading.alpha - (1 - outQuad(0.5))) < 1e-9, `判定后 150 ms 本体 alpha 应为 1 − OutQuad(0.5) = ${1 - outQuad(0.5)}，实际 ${reading.alpha}`)
  assert.ok(Math.abs(reading.taikoSwell!.bodyScale - (1 + (OFFICIAL.bodyFadeScale - 1) * 0.5)) < 1e-9, '判定后 150 ms 尺度为线性中点 1.2')
  renderer.render(rulesetOf([swell]), judgedAt + OFFICIAL.bodyFadeMs)
  reading = readingOf(readHook(), S)!
  assert.ok(Math.abs(reading.alpha) < 1e-9, '判定后 300 ms 本体 alpha 为 0')
  assert.ok(Math.abs(reading.taikoSwell!.bodyScale - OFFICIAL.bodyFadeScale) < 1e-9, '判定后 300 ms 本体尺度为 1.4')
})

test('18g（D245）：判定失败时以 endTime 为判定时刻（官方在 endTime 之后的第一帧判定，至多差一帧）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const swell = swellState(S, S + 1000, 0, SPEED)
  swell.judged = true
  swell.result = HitResult.IgnoreMiss
  renderer.render(rulesetOf([swell]), S + 1000 + 150)
  const reading = readingOf(readHook(), S)!
  assert.ok(Math.abs(reading.alpha - (1 - outQuad(0.5))) < 1e-9, '失败：endTime 后 150 ms 本体 alpha 为 0.25')
  assert.ok(Math.abs(reading.taikoSwell!.bodyScale - 1.2) < 1e-9, '失败：endTime 后 150 ms 尺度为 1.2')
})

test('18g（D245）：环半径的读数不因两环和本体淡出而改变（ringRadius 读中心圆底盘 `centreBase` 的局部包围盒）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const swell = swellState(S, S + 1000, 0, SPEED)
  swell.hitsSoFar = 4
  renderer.render(rulesetOf([swell]), S + 400)
  const r1 = readingOf(readHook(), S)!.taikoSwell!.ringRadius
  swell.judged = true
  swell.result = HitResult.LargeBonus
  swell.pressLog = [{ timeMs: S + 400, deliveredAtMs: S + 400, isCentre: true }]
  renderer.render(rulesetOf([swell]), S + 400 + 200)
  const r2 = readingOf(readHook(), S)!.taikoSwell!.ringRadius
  assert.ok(Math.abs(r1 - r2) < 1e-9, `判定前后环半径不应变：${r1} → ${r2}`)
})
