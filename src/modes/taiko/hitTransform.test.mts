// 18b 块 B1 单测（hitTransform.ts）：判定之后音符的 alpha、缩放、y 与 Argon 白闪。
//
// **预期值纪律**：OFFICIAL 常数逐字抄自 pinned-b11b274d / fetched-fc819e0（出处见注释），期望值由它们手算后写成字面量或公式，
// 不 import 被测模块的常数。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hitTransformAnchorMs, hitTransformAt, type HitTransformInput } from './hitTransform.ts'

const OFFICIAL = {
  /** DrawableHit.cs:170（pinned）、:172（fetched）：漏判 FadeOut(100)，开关关时 60。 */
  missFadeMs: 100,
  missFadeNoAnimationMs: 60,
  /** DrawableHit.cs:189（fetched）gravity_time = 300；:190 gravity_travel_height = 200；:201-203 第二段目标是绝对值 2 × 200。 */
  gravityTimeMs: 300,
  gravityTravelUnits: 200,
  /** DrawableHit.cs:199：ScaleTo(0.8f, …)。 */
  scaleTarget: 0.8,
  /** DrawableHit.cs:205：FadeOut(800)。 */
  hitFadeMs: 800,
  /** ArgonCirclePiece.cs:96：FadeTo(0.9f).FadeOut(500, OutQuint)。 */
  whiteFlashAlpha: 0.9,
  whiteFlashFadeMs: 500,
}

const EPS = 1e-6

function near(actual: number, expected: number, msg: string): void {
  assert.ok(Math.abs(actual - expected) < EPS, `${msg}：实际 ${actual}，期望 ${expected}`)
}

/** 官方 Easing.OutQuad（t(2−t)）与 Easing.OutQuint（1 + (t−1)^5），只为写期望值，不调用被测模块。 */
const outQuad = (p: number): number => p * (2 - p)
const outQuint = (p: number): number => 1 + Math.pow(p - 1, 5)

/** 默认：判定于 1000 ms 的命中，开关开，随倍速，倍速 1。 */
function input(overrides: Partial<HitTransformInput> & Pick<HitTransformInput, 'trackTimeMs'>): HitTransformInput {
  return {
    isHit: true,
    objectTimeMs: 1000,
    judgedAtMs: 1000,
    hitAnimations: true,
    rateAdjusted: true,
    rate: 1,
    ...overrides,
  }
}

test('锚点：命中变换从判定时刻起算（DrawableHitObject.cs:688 HitStateUpdateTime = Result.TimeAbsolute），不从物件时刻 S', () => {
  // S = 1000，判定于 1020：τ 从 1020 起算，t = 1100 时 τ = 80。
  assert.equal(hitTransformAnchorMs({ objectTimeMs: 1000, judgedAtMs: 1020 }), 1020)
  const at = hitTransformAt(input({ objectTimeMs: 1000, judgedAtMs: 1020, trackTimeMs: 1100 }))
  // 手算：τ = 80，alpha = 1 − 80/800 = 0.9。改回从 S 起算（τ = 100）得 0.875，会红。
  near(at.alpha, 1 - 80 / OFFICIAL.hitFadeMs, 'τ = 80 时的 alpha')
})

test('命中（开关开，随倍速开）：τ = 0 时 alpha 1、缩放 1、y 0、白闪 0.9', () => {
  const at = hitTransformAt(input({ trackTimeMs: 1000 }))
  near(at.alpha, 1, 'alpha')
  near(at.scale, 1, 'scale')
  near(at.offsetUnits, 0, 'offset')
  near(at.whiteFlashAlpha, OFFICIAL.whiteFlashAlpha, '白闪起点')
})

test('命中（L = 300）：τ = 50 的手算值', () => {
  // L = gravity_time = 300（rate 1，随倍速开）。
  // alpha = 1 − 50/800 = 0.9375
  // offset = −200 · OutQuad(50/300) = −200 · (1/6)(11/6) = −61.111111
  // scale = 1 − 0.2 · OutQuad(50/600) = 1 − 0.2 · (1/12)(23/12) = 0.968055556
  // 白闪 = 0.9 · (1 − OutQuint(50/500)) = 0.9 · 0.9^5 = 0.531441
  const at = hitTransformAt(input({ trackTimeMs: 1050 }))
  near(at.alpha, 0.9375, 'alpha')
  near(at.offsetUnits, -61.111111, 'offset')
  near(at.offsetUnits, -OFFICIAL.gravityTravelUnits * outQuad(50 / OFFICIAL.gravityTimeMs), 'offset（公式）')
  near(at.scale, 0.968055556, 'scale')
  near(at.scale, 1 + (OFFICIAL.scaleTarget - 1) * outQuad(50 / (2 * OFFICIAL.gravityTimeMs)), 'scale（公式）')
  near(at.whiteFlashAlpha, 0.531441, '白闪')
  near(at.whiteFlashAlpha, OFFICIAL.whiteFlashAlpha * (1 - outQuint(50 / OFFICIAL.whiteFlashFadeMs)), '白闪（公式）')
})

test('命中（L = 300）：τ = 300 是顶点，τ = 600 与 800 处第二段的值', () => {
  // τ = 300：offset = −200 · OutQuad(1) = −200；alpha = 1 − 300/800 = 0.625；scale = 1 − 0.2 · OutQuad(0.5) = 0.85；
  //          白闪 = 0.9 · (1 − OutQuint(0.6)) = 0.9 · 0.01024 = 0.009216。
  const apex = hitTransformAt(input({ trackTimeMs: 1300 }))
  near(apex.offsetUnits, -200, '顶点 offset')
  near(apex.alpha, 0.625, '顶点 alpha')
  near(apex.scale, 0.85, '顶点 scale')
  near(apex.whiteFlashAlpha, 0.009216, '顶点白闪')

  // τ = 600：第二段 p = (600 − 300)/600 = 0.5，offset = −200 + 600 · In(0.5) = −200 + 600 · 0.25 = −50；
  //          alpha = 1 − 600/800 = 0.25；scale = 0.8（OutQuad(1)）；白闪 0（τ > 500）。
  const later = hitTransformAt(input({ trackTimeMs: 1600 }))
  near(later.offsetUnits, -50, 'τ = 600 的 offset')
  near(later.alpha, 0.25, 'τ = 600 的 alpha')
  near(later.scale, OFFICIAL.scaleTarget, 'τ = 600 的 scale')
  near(later.whiteFlashAlpha, 0, 'τ > 500 的白闪')

  // τ = 800：第二段 p = 500/600 = 5/6，offset = −200 + 600 · (5/6)² = −200 + 416.666667 = 216.666667；alpha 0。
  const end = hitTransformAt(input({ trackTimeMs: 1800 }))
  near(end.offsetUnits, -200 + 600 * (5 / 6) * (5 / 6), 'τ = 800 的 offset')
  near(end.alpha, 0, 'τ = 800 的 alpha')
})

test('命中（DT，倍速 1.5）：随倍速关（rateAdjusted 关）时 L = 450，τ = 300 的 offset 为 −177.78', () => {
  // L = 300 × 1.5 = 450；τ = 300：offset = −200 · OutQuad(300/450) = −200 · (2/3)(4/3) = −177.777778。
  const scaled = hitTransformAt(input({ trackTimeMs: 1300, rateAdjusted: false, rate: 1.5 }))
  near(scaled.offsetUnits, -177.777778, 'DT 下（随倍速关）τ = 300 的 offset')
  // 顶点在 τ = 450（即 1450）。
  near(hitTransformAt(input({ trackTimeMs: 1450, rateAdjusted: false, rate: 1.5 })).offsetUnits, -200, 'DT 下（随倍速关）顶点')
  // 随倍速开（rateAdjusted 开）时 L 仍是 300，τ = 300 已是顶点。
  near(hitTransformAt(input({ trackTimeMs: 1300, rateAdjusted: true, rate: 1.5 })).offsetUnits, -200, 'DT 下（随倍速开）τ = 300 的顶点')
})

test('漏判（开关开）：alpha = 1 − τ/100，缩放与 y 不变，没有白闪', () => {
  // DrawableHit.cs:170 FadeOut(100)，线性；ArgonCirclePiece 的白闪只在 ArmedState.Hit。
  const half = hitTransformAt(input({ isHit: false, trackTimeMs: 1050 }))
  near(half.alpha, 1 - 50 / OFFICIAL.missFadeMs, '漏判 τ = 50 的 alpha')
  near(half.scale, 1, '漏判缩放')
  near(half.offsetUnits, 0, '漏判 y')
  near(half.whiteFlashAlpha, 0, '漏判无白闪')
  near(hitTransformAt(input({ isHit: false, trackTimeMs: 1100 })).alpha, 0, '漏判 τ = 100 的 alpha')
})

test('漏判（开关关）：淡出 60 ms（fetched DrawableHit.cs:172）', () => {
  near(hitTransformAt(input({ isHit: false, hitAnimations: false, trackTimeMs: 1030 })).alpha, 1 - 30 / OFFICIAL.missFadeNoAnimationMs, '开关关的漏判 τ = 30')
  near(hitTransformAt(input({ isHit: false, hitAnimations: false, trackTimeMs: 1060 })).alpha, 0, '开关关的漏判 τ = 60')
})

test('命中（开关关）：alpha 即时为 0，不缩放、不弹跳、没有白闪（fetched DrawableHit.cs:176-184）', () => {
  for (const t of [1000, 1010, 1029]) {
    const at = hitTransformAt(input({ hitAnimations: false, trackTimeMs: t }))
    near(at.alpha, 0, `τ = ${t - 1000} 的 alpha`)
    near(at.scale, 1, 'scale')
    near(at.offsetUnits, 0, 'offset')
    near(at.whiteFlashAlpha, 0, '白闪')
  }
})

test('τ < 0（尚未判定）返回中性值', () => {
  const at = hitTransformAt(input({ judgedAtMs: 1020, trackTimeMs: 1000 }))
  assert.deepEqual(at, { alpha: 1, scale: 1, offsetUnits: 0, whiteFlashAlpha: 0 })
})

test('助手自检：OutQuint(1) = 1，OutQuad(1) = 1（期望值公式依赖它们）', () => {
  near(outQuint(1), 1, 'OutQuint(1)')
  near(outQuad(1), 1, 'OutQuad(1)')
})
