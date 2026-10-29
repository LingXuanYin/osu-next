// 18g（D245）：摇铃的扩张环、目标环与判定后本体淡出——纯函数的单测（`swellRings.ts`）。
//
// **预期值纪律**：`OFFICIAL` 里的常数逐字抄自 `pinned-b11b274d` 的源码（出处写在各行注释里），期望值由这些常数与下面手写的官方公式算出，
// 不手抄结果，也不 import 被测模块的常量。阻尼的官方形式是 framework `Interpolation.Damp` / `DampContinuously`（`Interpolation.cs:27-51`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { advanceSwellExpanding, swellBodyJudgementFade, swellExpandingAlphaTarget, swellExpandingTargetScale, swellHitAlphaBump, swellTargetRingScale } from './swellRings.ts'

const OFFICIAL = {
  /** `DefaultSwell.cs:25` `target_ring_scale`。 */
  targetRingScale: 5,
  /** `DefaultSwell.cs:164` `ring_appear_offset`。 */
  ringAppearOffsetMs: 100,
  /** `DefaultSwell.cs:166` `ScaleTo(target_ring_scale, 400, OutQuint)`。 */
  targetRingDurationMs: 400,
  /** `DefaultSwell.cs:148` 与 `:149` 的半衰期。 */
  expandingScaleHalfLifeMs: 35,
  expandingAlphaHalfLifeMs: 250,
  /** `DefaultSwell.cs:171`、`:173-174`。 */
  bodyFadeMs: 300,
  bodyFadeScale: 1.4,
  /** `DefaultSwell.cs:136` `Math.Clamp(completion / 16, 0.1f, 0.6f)`。 */
  alphaBumpDivisor: 16,
  alphaBumpMin: 0.1,
  alphaBumpMax: 0.6,
}

/** framework `Interpolation.Damp`（`Interpolation.cs:27-33`）：`Lerp(start, final, 1 − base^exponent)`。 */
function officialDamp(start: number, final: number, base: number, exponent: number): number {
  return start + (final - start) * (1 - Math.pow(base, exponent))
}
/** framework `Interpolation.DampContinuously`（`Interpolation.cs:47-51`）：`exponent = elapsed / halfTime`，底数 0.5。 */
function officialDampContinuously(current: number, target: number, halfTime: number, elapsed: number): number {
  return officialDamp(current, target, 0.5, elapsed / halfTime)
}
/** framework `Easing.OutQuint`：`(t − 1)^5 + 1`。 */
function outQuint(t: number): number {
  const u = t - 1
  return u * u * u * u * u + 1
}
/** framework `Easing.OutQuad`：`t · (2 − t)`。 */
function outQuad(t: number): number {
  return t * (2 - t)
}

const EPS = 1e-12

// ---------------------------------------------------------------------------------------------------------------------------------
// 扩张环：目标尺度与每次命中加的 alpha（DefaultSwell.cs:131-137,145-148）
// ---------------------------------------------------------------------------------------------------------------------------------

const COMPLETIONS = [0, 1 / 16, 0.5, 1] as const

for (const c of COMPLETIONS) {
  test(`扩张环目标尺度：completion=${c} → 1 + min(4, 4·completion·1.3)（DefaultSwell.cs:148）`, () => {
    const want = 1 + Math.min(OFFICIAL.targetRingScale - 1, (OFFICIAL.targetRingScale - 1) * c * 1.3)
    assert.equal(swellExpandingTargetScale(c), want)
  })

  test(`每次命中加的 alpha：completion=${c} → clamp(completion/16, 0.1, 0.6)（DefaultSwell.cs:136）`, () => {
    const want = Math.min(OFFICIAL.alphaBumpMax, Math.max(OFFICIAL.alphaBumpMin, c / OFFICIAL.alphaBumpDivisor))
    assert.equal(swellHitAlphaBump(c), want)
  })

  test(`扩张环 alpha 的阻尼目标：completion=${c} → completion/16（DefaultSwell.cs:149）`, () => {
    assert.equal(swellExpandingAlphaTarget(c), c / OFFICIAL.alphaBumpDivisor)
  })
}

test('扩张环目标尺度封顶：completion 到 1/1.3 以上时恒为官方的 5（DefaultSwell.cs:148 的 Math.Min）', () => {
  assert.equal(swellExpandingTargetScale(0.8), OFFICIAL.targetRingScale) // 4·0.8·1.3 = 4.16 > 4，已封顶
  assert.equal(swellExpandingTargetScale(1), OFFICIAL.targetRingScale)
  assert.equal(swellExpandingTargetScale(2), OFFICIAL.targetRingScale)
  // 未封顶的一侧：completion = 0.5 时 1 + 4·0.5·1.3，与封顶值不同。
  const uncapped = 1 + (OFFICIAL.targetRingScale - 1) * 0.5 * 1.3
  assert.ok(uncapped < OFFICIAL.targetRingScale)
  assert.equal(swellExpandingTargetScale(0.5), uncapped)
})

test('每次命中 alpha 的上限 0.6（DefaultSwell.cs:136 的 Math.Clamp 上界）：completion ≥ 9.6 才会碰到，这里只在纯函数上验证', () => {
  assert.equal(swellHitAlphaBump(10), OFFICIAL.alphaBumpMax)
})

test('每次命中 alpha 的下界 0.1 在 completion ∈ [0, 1] 时恒起作用（因为 completion/16 ≤ 1/16 < 0.1）', () => {
  for (const c of [0, 0.25, 0.5, 0.75, 1]) assert.equal(swellHitAlphaBump(c), OFFICIAL.alphaBumpMin)
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 扩张环：阻尼（DefaultSwell.cs:145-149 + framework DampContinuously）
// ---------------------------------------------------------------------------------------------------------------------------------

test('阻尼：暂停（帧间增量为 0）时尺度与 alpha 原样保留', () => {
  const st = { scale: 2.7, alpha: 0.4 }
  const next = advanceSwellExpanding(st, 0.5, 0)
  assert.equal(next.scale, st.scale)
  assert.equal(next.alpha, st.alpha)
})

test('阻尼尺度：经过一个半衰期（35 ms）误差减半（DefaultSwell.cs:148，半衰期 35）', () => {
  const c = 1
  const target = swellExpandingTargetScale(c)
  const start = 1
  const next = advanceSwellExpanding({ scale: start, alpha: 0 }, c, OFFICIAL.expandingScaleHalfLifeMs)
  assert.ok(Math.abs(next.scale - officialDampContinuously(start, target, OFFICIAL.expandingScaleHalfLifeMs, OFFICIAL.expandingScaleHalfLifeMs)) < EPS)
  assert.ok(Math.abs(target - next.scale - (target - start) / 2) < EPS, '误差应当恰好减半')
})

test('阻尼 alpha：经过一个半衰期（250 ms）误差减半（DefaultSwell.cs:149，半衰期 250）', () => {
  const c = 0.5
  const target = swellExpandingAlphaTarget(c)
  const start = 0.6
  const next = advanceSwellExpanding({ scale: 1, alpha: start }, c, OFFICIAL.expandingAlphaHalfLifeMs)
  assert.ok(Math.abs(next.alpha - officialDampContinuously(start, target, OFFICIAL.expandingAlphaHalfLifeMs, OFFICIAL.expandingAlphaHalfLifeMs)) < EPS)
  assert.ok(Math.abs(target - next.alpha - (target - start) / 2) < EPS)
})

test('阻尼与帧率无关：一次推进 100 ms 与分两帧（40 + 60 ms）结果相同（指数的半群性质）', () => {
  const st = { scale: 1, alpha: 0.2 }
  const once = advanceSwellExpanding(st, 1, 100)
  const twice = advanceSwellExpanding(advanceSwellExpanding(st, 1, 40), 1, 60)
  assert.ok(Math.abs(once.scale - twice.scale) < 1e-9)
  assert.ok(Math.abs(once.alpha - twice.alpha) < 1e-9)
})

test('阻尼：回退（帧间增量为负）直接到目标，不做阻尼（seek 到更早的时刻）', () => {
  const next = advanceSwellExpanding({ scale: 1, alpha: 0 }, 0.5, -16)
  assert.equal(next.scale, swellExpandingTargetScale(0.5))
  assert.equal(next.alpha, swellExpandingAlphaTarget(0.5))
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 目标环的时间线（DefaultSwell.cs:159-166，相对 StartTime）
// ---------------------------------------------------------------------------------------------------------------------------------

test('目标环：到达判定位置之后 100 ms 以内不动（DefaultSwell.cs:166 的 Delay）', () => {
  for (const e of [-50, 0, 50, OFFICIAL.ringAppearOffsetMs]) assert.equal(swellTargetRingScale(e), 1)
})

test('目标环：到达判定位置 100 ms 之后开始放大（101 ms 时已经大于 1）', () => {
  assert.ok(swellTargetRingScale(OFFICIAL.ringAppearOffsetMs + 1) > 1)
})

test('目标环：500 ms 时尺度为 5（= 100 + 400），之后恒为 5', () => {
  const at500 = OFFICIAL.ringAppearOffsetMs + OFFICIAL.targetRingDurationMs
  assert.equal(swellTargetRingScale(at500), OFFICIAL.targetRingScale)
  assert.equal(swellTargetRingScale(10_000), OFFICIAL.targetRingScale)
})

test('目标环：中途（300 ms）为 1 + 4·OutQuint(0.5)（官方缓动，不是线性）', () => {
  const p = (300 - OFFICIAL.ringAppearOffsetMs) / OFFICIAL.targetRingDurationMs
  const want = 1 + (OFFICIAL.targetRingScale - 1) * outQuint(p)
  assert.ok(Math.abs(swellTargetRingScale(300) - want) < EPS)
  assert.ok(swellTargetRingScale(300) > 1 + (OFFICIAL.targetRingScale - 1) * p, 'OutQuint 在前半段快于线性')
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 判定后本体（DefaultSwell.cs:169-175，以 HitStateUpdateTime 起算）
// ---------------------------------------------------------------------------------------------------------------------------------

test('判定后本体：判定的那一刻 alpha 为 1、尺度为 1', () => {
  const f = swellBodyJudgementFade(0)
  assert.equal(f.alpha, 1)
  assert.equal(f.scale, 1)
})

test('判定后本体 300 ms 内淡出：300 ms 时 alpha 为 0（FadeOut(300, OutQuad)）', () => {
  assert.equal(swellBodyJudgementFade(OFFICIAL.bodyFadeMs).alpha, 0)
})

test('判定后本体放大到 1.4：300 ms 时尺度为官方的 1.4（ScaleTo(1.4, 300)）', () => {
  assert.equal(swellBodyJudgementFade(OFFICIAL.bodyFadeMs).scale, OFFICIAL.bodyFadeScale)
})

test('判定后本体：中点（150 ms）尺度线性（默认 Easing.None），alpha 按 OutQuad', () => {
  const p = 0.5
  const mid = swellBodyJudgementFade(OFFICIAL.bodyFadeMs * p)
  assert.ok(Math.abs(mid.scale - (1 + (OFFICIAL.bodyFadeScale - 1) * p)) < EPS)
  assert.ok(Math.abs(mid.alpha - (1 - outQuad(p))) < EPS)
})

test('判定后本体：超过 300 ms 之后保持终值（alpha 0、尺度 1.4）', () => {
  const late = swellBodyJudgementFade(5_000)
  assert.equal(late.alpha, 0)
  assert.equal(late.scale, OFFICIAL.bodyFadeScale)
})

test('判定之前（负的经过时间）保持初值：alpha 1、尺度 1', () => {
  const early = swellBodyJudgementFade(-100)
  assert.equal(early.alpha, 1)
  assert.equal(early.scale, 1)
})
