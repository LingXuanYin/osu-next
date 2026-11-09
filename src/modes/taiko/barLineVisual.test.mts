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
