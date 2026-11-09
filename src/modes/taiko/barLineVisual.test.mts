// 18b 块 B4 单测（barLineVisual.ts）：小节线的外观、淡出与回收。
//
// **预期值纪律**：期望值从 DrawableBarLine.cs:24、:45、:66-70，ArgonBarLine.cs:41、:78-79，LegacyBarLine.cs:22-23 手算。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ARGON_MAJOR_ANCHOR_HEIGHT_UNITS,
  BAR_LINE_FADE_MS,
  BAR_LINE_WIDTH_UNITS,
  LEGACY_BAR_LINE_HEIGHT_RATIO,
  argonBarLineAppearance,
  barLineAlive,
  barLineFadeAlpha,
  legacyBarLineSize,
} from './barLineVisual.ts'

const EPS = 1e-6

function near(actual: number, expected: number, msg: string): void {
  assert.ok(Math.abs(actual - expected) < EPS, `${msg}：实际 ${actual}，期望 ${expected}`)
}

test('宽度恒为 2 单位，不随大节变（DrawableBarLine.cs:24 tracker_width = 2f；:45 Width = tracker_width）', () => {
  assert.equal(BAR_LINE_WIDTH_UNITS, 2)
})

test('Argon 大节：主线 alpha 1，上下锚 alpha 1 × 0.3，锚高 10（ArgonBarLine.cs:41、:78-79）', () => {
  const major = argonBarLineAppearance(true)
  near(major.lineAlpha, 1, '大节主线')
  near(major.anchorAlpha, 0.3, '大节锚')
  near(major.anchorHeightUnits, 10, '锚高')
  assert.equal(ARGON_MAJOR_ANCHOR_HEIGHT_UNITS, 10)
})

test('Argon 小节：主线 alpha 0.5，没有锚（ArgonBarLine.cs:78-79 的 major ? … : 0）', () => {
  const minor = argonBarLineAppearance(false)
  near(minor.lineAlpha, 0.5, '小节主线')
  near(minor.anchorAlpha, 0, '小节锚')
})

test('淡出：τ = t − S，alpha = 1 − τ/150；τ ≥ 150 归零并回收（DrawableBarLine.cs:68-69 FadeOutFromOne(150).Expire()）', () => {
  near(barLineFadeAlpha(1000, 1000), 1, 'τ = 0')
  near(barLineFadeAlpha(1075, 1000), 0.5, 'τ = 75')
  near(barLineFadeAlpha(1150, 1000), 0, 'τ = 150')
  near(barLineFadeAlpha(1149, 1000), 1 / 150, 'τ = 149')
  near(barLineFadeAlpha(990, 1000), 1, '早于 S')
  assert.equal(BAR_LINE_FADE_MS, 150)
  assert.equal(barLineAlive(1149, 1000), true)
  assert.equal(barLineAlive(1150, 1000), false)
})

test('旧版小节线：宽 2 单位、高 0.88 × 播放场高（LegacyBarLine.cs:22-23）', () => {
  assert.equal(LEGACY_BAR_LINE_HEIGHT_RATIO, 0.88)
})

// 18b（D334）：旧版小节线精灵是 `FillMode.Fill`（LegacyBarLine.cs:24）。framework `Drawable.ApplyRelativeAxes`（Drawable.cs:920-926）：
// v = (max(盒宽, 盒高 × 宽高比)，…)，高 = 宽 / 宽高比；`Sprite` 的 `FillAspectRatio` = 贴图显示宽 / 显示高（Sprite.cs:179）。
// 盒 = 父级（宽 2 单位）× `Size (1, 0.88)`（高 = 0.88 × 播放场高）。下面的手算取 1 单位 = 1 px，盒 = 2 × 176。
test('旧版小节线 Fill：贴图比盒还细时宽取 2、高放大到 2 / 宽高比；比盒宽时高取 176、宽 = 176 × 宽高比', () => {
  // 宽高比 0.005（1 × 200 的细线）：max(2, 176 × 0.005 = 0.88) = 2；高 = 2 / 0.005 = 400。
  const thin = legacyBarLineSize(0.005, 2, 176)
  near(thin.width, 2, '细线宽')
  near(thin.height, 400, '细线高（比盒高，超出部分官方不裁）')
  // 宽高比 0.1：max(2, 17.6) = 17.6；高 = 17.6 / 0.1 = 176。
  const wide = legacyBarLineSize(0.1, 2, 176)
  near(wide.width, 17.6, '宽线宽')
  near(wide.height, 176, '宽线高')
  // 恰好等于盒的宽高比 2 / 176：两者都等于盒。
  const exact = legacyBarLineSize(2 / 176, 2, 176)
  near(exact.width, 2, '同比宽')
  near(exact.height, 176, '同比高')
})
