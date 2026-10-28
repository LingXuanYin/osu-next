// 18g（D246）：鼓卷 tick 的尺寸与命中变换——纯函数的单测（`drumRollTick.ts`）。
//
// **预期值纪律**：`OFFICIAL` 的常数逐字抄自 `pinned-b11b274d`（出处见注释），期望值由它们与手写的官方公式算出，不 import 被测模块的常量。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { argonTickPieceDiameter, tickHitTransform } from './drumRollTick.ts'

const OFFICIAL = {
  /** `ArgonCirclePiece.cs:20` `ICON_SIZE = 20 / 70f`。 */
  iconSize: 20 / 70,
  /** `TaikoHitObject.cs:17` `DEFAULT_SIZE = 0.475f`。 */
  defaultSize: 0.475,
  /** `TaikoStrongableHitObject.cs:20` `STRONG_SCALE = 1 / 0.65f`。 */
  strongScale: 1 / 0.65,
  /** `DrawableDrumRollTick.cs:82-83`：`ScaleTo(1.4f, 200, Easing.OutQuint)`、`FadeOut(200, Easing.OutQuint)`。 */
  hitScale: 1.4,
  hitDurationMs: 200,
}

function outQuint(t: number): number {
  const u = t - 1
  return u * u * u * u * u + 1
}

const EPS = 1e-12

test('命中变换：判定时刻为初值（尺度 1、alpha 1）', () => {
  const t = tickHitTransform(0)
  assert.equal(t.scale, 1)
  assert.equal(t.alpha, 1)
})

test('命中变换：200 ms 时放大到 1.4 并淡出到 0（DrawableDrumRollTick.cs:82-83）', () => {
  const t = tickHitTransform(OFFICIAL.hitDurationMs)
  assert.equal(t.scale, OFFICIAL.hitScale)
  assert.equal(t.alpha, 0)
})

test('命中变换：中途（100 ms）为 OutQuint，不是线性', () => {
  const p = 100 / OFFICIAL.hitDurationMs
  const t = tickHitTransform(100)
  assert.ok(Math.abs(t.scale - (1 + (OFFICIAL.hitScale - 1) * outQuint(p))) < EPS)
  assert.ok(Math.abs(t.alpha - (1 - outQuint(p))) < EPS)
  assert.ok(t.scale > 1 + (OFFICIAL.hitScale - 1) * p, 'OutQuint 在前半段快于线性')
})

test('命中变换：超过 200 ms 之后保持终值', () => {
  const t = tickHitTransform(10_000)
  assert.equal(t.scale, OFFICIAL.hitScale)
  assert.equal(t.alpha, 0)
})

test('Argon tick 图形直径：普通鼓卷 = 直径 × ICON_SIZE / DEFAULT_SIZE（ArgonTickPiece.cs:23,28-30）', () => {
  const H = 200
  const tickDiameter = H * OFFICIAL.defaultSize // DrawableDrumRollTick.cs:51 的 DEFAULT_SIZE × playfield 高
  const want = tickDiameter * ((1 / OFFICIAL.defaultSize) * OFFICIAL.iconSize) // ArgonTickPiece.cs:23 的相对比例
  assert.ok(Math.abs(argonTickPieceDiameter(tickDiameter, OFFICIAL.defaultSize) - want) < EPS)
  assert.ok(Math.abs(want - H * OFFICIAL.iconSize) < 1e-9, '普通鼓卷的图形直径 = playfield 高 × ICON_SIZE')
})

test('Argon tick 图形直径：强鼓卷按 DEFAULT_STRONG_SIZE 放大（DrawableDrumRollTick.cs:51、TaikoStrongableHitObject.cs:25）', () => {
  const H = 200
  const strongTickDiameter = H * (OFFICIAL.defaultSize * OFFICIAL.strongScale)
  const want = H * OFFICIAL.iconSize * OFFICIAL.strongScale
  assert.ok(Math.abs(argonTickPieceDiameter(strongTickDiameter, OFFICIAL.defaultSize) - want) < 1e-9)
})
