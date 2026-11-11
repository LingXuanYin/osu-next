// 39i：旧版 HUD 各件的位置、缩放、边距与文字格式（官方 `LegacyScoreCounter.cs`、`LegacyAccuracyCounter.cs`、`LegacyDefaultComboCounter.cs`、`LegacyKeyCounterDisplay.cs`，
// 默认布局在 `LegacySkin.cs:426-470`、`OsuLegacySkinTransformer.cs:63-118`、`ManiaLegacySkinTransformer.cs:99-129`，`pinned-b11b274d`）。
// 期望值由官方常量独立手算。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  LEGACY_ACCURACY,
  LEGACY_COMBO,
  LEGACY_SCORE,
  comboTextPivots,
  formatLegacyScore,
  keyCounterPlacement,
  legacyAccuracyPlacement,
  maniaComboPlacement,
} from './legacyHudGeometry.ts'

function near(actual: number, expected: number, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `期望 ${expected}，实际 ${actual}`)
}

test('分数文字：补零到 6 位（Standardised，GameplayScoreCounter.cs:30-38），不加千分位；超过 6 位原样', () => {
  assert.equal(formatLegacyScore(0), '000000')
  assert.equal(formatLegacyScore(123), '000123')
  assert.equal(formatLegacyScore(999999), '999999')
  assert.equal(formatLegacyScore(1234567), '1234567')
  assert.equal(formatLegacyScore(42.6), '000043', '取整后显示')
})

test('分数计数器：右上锚点与原点、缩放 0.96、水平边距 10（LegacyScoreCounter.cs:20-24）', () => {
  assert.deepEqual(LEGACY_SCORE.placement, { anchor: { x: 1, y: 0 }, origin: { x: 1, y: 0 }, position: { x: 0, y: 0 }, scale: { x: 0.96, y: 0.96 } })
  assert.deepEqual(LEGACY_SCORE.margin, { top: 0, right: 10, bottom: 0, left: 10 })
})

test('准确率计数器：缩放 0.6 × 0.96，边距竖 9 / 横 17（LegacyAccuracyCounter.cs:17-21）；Y = 分数计数器绘制盒的下沿（LegacySkin.cs:431-434）', () => {
  assert.deepEqual(LEGACY_ACCURACY.margin, { top: 9, right: 17, bottom: 9, left: 17 })
  const placement = legacyAccuracyPlacement(48)
  near(placement.scale.x, 0.576)
  near(placement.scale.y, 0.576)
  assert.deepEqual(placement.anchor, { x: 1, y: 0 })
  assert.deepEqual(placement.origin, { x: 1, y: 0 })
  // 分数一行高 48，缩放 0.96：绘制盒的下沿在 46.08
  near(placement.position.y, 46.08)
  assert.equal(placement.position.x, 0)
})

test('连击计数器（osu / taiko）：左下锚点与原点、缩放 1.28、四边边距 10（LegacyDefaultComboCounter.cs:52-57）', () => {
  assert.deepEqual(LEGACY_COMBO.placement, { anchor: { x: 0, y: 1 }, origin: { x: 0, y: 1 }, position: { x: 0, y: 0 }, scale: { x: 1.28, y: 1.28 } })
  assert.deepEqual(LEGACY_COMBO.margin, { top: 10, right: 10, bottom: 10, left: 10 })
})

test('连击数字的缩放支点：显示值在 (0, 0.625 × 高 + 9)，大弹出副本在 (3, 同) —— 官方为了对齐 stable（LegacyDefaultComboCounter.cs:127-134）', () => {
  const p = comboTextPivots(40)
  assert.deepEqual(p.displayed, { x: 0, y: 0.625 * 40 + 9 })
  assert.deepEqual(p.popOut, { x: 3, y: 0.625 * 40 + 9 })
})

test('mania 连击：顶部居中锚点、中心原点、Y = ComboPosition；上行滚动换成底边锚点、Y 取反（LegacyManiaComboCounter.cs:107-125、ManiaLegacySkinTransformer.cs:105-110）', () => {
  assert.deepEqual(maniaComboPlacement(111, 'down'), { anchor: { x: 0.5, y: 0 }, origin: { x: 0.5, y: 0.5 }, position: { x: 0, y: 111 }, scale: { x: 1, y: 1 } })
  assert.deepEqual(maniaComboPlacement(111, 'up'), { anchor: { x: 0.5, y: 1 }, origin: { x: 0.5, y: 0.5 }, position: { x: 0, y: -111 }, scale: { x: 1, y: 1 } })
  // Y 取绝对值再按方向定号：皮肤里写负数也一样
  assert.equal(maniaComboPlacement(-50, 'down').position.y, 50)
  assert.equal(maniaComboPlacement(-50, 'up').position.y, -50)
})

test('按键计数器（osu / catch）：中右锚点、右上原点、位置 (0, −40 × 1.6)（OsuLegacySkinTransformer.cs:65-73）', () => {
  assert.deepEqual(keyCounterPlacement(), { anchor: { x: 1, y: 0.5 }, origin: { x: 1, y: 0 }, position: { x: 0, y: -64 }, scale: { x: 1, y: 1 } })
})
