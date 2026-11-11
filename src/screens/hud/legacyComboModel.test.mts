// 39i：旧版连击数（官方 `LegacyDefaultComboCounter.cs`：osu / taiko；`LegacyManiaComboCounter.cs`：mania，`pinned-b11b274d`）的显示状态机。
// 期望值由官方常量独立手算：大弹出 300 ms 缩放 1.56 → 1、透明度 0.6 → 0（`LegacyDefaultComboCounter.cs:165-174`）、160 ms 后显示值加一并小弹出（`:219-221`、`:185-194`）、
// 断连时显示值按每个 20 ms 倒数（`:32`、`:267-276`）；mania 的纵向 1.4 → 1 弹跳（`LegacyManiaComboCounter.cs:141-150`）与断连放大 4 倍（`:174-186`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { comboModelSet, createComboModel, sampleComboModel } from './legacyComboModel.ts'

function near(actual: number, expected: number, tolerance = 1e-6): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `期望 ${expected}，实际 ${actual}`)
}

test('osu / taiko：连击为 0 时数字不显示，文字是 0x（LoadComplete 里先写了文字，:117-118；断连后 0 淡出）', () => {
  const m = createComboModel('default', 0, 0)
  const v = sampleComboModel(m, 100)
  assert.equal(v.displayedText, '0x')
  assert.equal(v.displayedAlpha, 0)
  assert.equal(v.popAlpha, 0)
})

test('osu：+1 时大弹出立刻写新值（缩放 1.56 → 1、透明度 0.6 → 0，300 ms 线性），显示值 160 ms 后才加一', () => {
  const m = createComboModel('default', 0, 0)
  comboModelSet(m, 1000, 1)
  let v = sampleComboModel(m, 1000)
  assert.equal(v.popText, '1x')
  near(v.popScale, 1.56)
  near(v.popAlpha, 0.6)
  assert.equal(v.displayedAlpha, 1, '`Show()`：显示值那一块立刻可见')
  assert.equal(v.displayedText, '0x', '显示值此刻还是旧的')
  v = sampleComboModel(m, 1150)
  near(v.popScale, 1.56 - 0.56 * 0.5)
  near(v.popAlpha, 0.3)
  v = sampleComboModel(m, 1300)
  near(v.popScale, 1)
  near(v.popAlpha, 0)
  // 160 ms（300 − 140）：显示值加一，小弹出 1 → 1.1（50 ms，InQuad）→ 1（50 ms，OutQuad）
  v = sampleComboModel(m, 1160)
  assert.equal(v.displayedText, '1x')
  near(v.displayedScale.x, 1)
  near(sampleComboModel(m, 1185).displayedScale.x, 1 + 0.1 * 0.25)
  near(sampleComboModel(m, 1210).displayedScale.x, 1.1)
  near(sampleComboModel(m, 1235).displayedScale.x, 1.1 - 0.1 * 0.75)
  near(sampleComboModel(m, 1260).displayedScale.x, 1)
})

test('osu：小弹出之前又涨一次：旧的预约作废（scheduledPopOutCurrentId），显示值先补上前一个再等新的 160 ms', () => {
  const m = createComboModel('default', 0, 0)
  comboModelSet(m, 1000, 1)
  sampleComboModel(m, 1160) // 显示 1
  comboModelSet(m, 2000, 2)
  sampleComboModel(m, 2160) // 显示 2
  comboModelSet(m, 3000, 3)
  comboModelSet(m, 3050, 4) // 3 的小弹出（3160）还没到
  let v = sampleComboModel(m, 3050)
  assert.equal(v.displayedText, '3x', '`DisplayedCount = prev`：先把显示值补到 3')
  assert.equal(v.popText, '4x')
  v = sampleComboModel(m, 3159)
  assert.equal(v.displayedText, '3x')
  v = sampleComboModel(m, 3209)
  assert.equal(v.displayedText, '3x', '4 的预约在 3050 + 160 = 3210')
  v = sampleComboModel(m, 3210)
  assert.equal(v.displayedText, '4x')
})

test('osu：断连（连击 → 0）：显示值按每个 20 ms 线性倒数，数到 0 时 100 ms 淡出', () => {
  const m = createComboModel('default', 0, 0)
  comboModelSet(m, 100, 1)
  sampleComboModel(m, 300)
  // 直接设到 100（不是 +1：走「变化」分支，立即显示）
  comboModelSet(m, 400, 100)
  assert.equal(sampleComboModel(m, 400).displayedText, '100x')
  comboModelSet(m, 5000, 0)
  assert.equal(sampleComboModel(m, 5000).displayedText, '100x')
  assert.equal(sampleComboModel(m, 6000).displayedText, '50x', '100 × 20 = 2000 ms，过半时 50')
  assert.equal(sampleComboModel(m, 6000).displayedAlpha, 1)
  const end = sampleComboModel(m, 7000)
  assert.equal(end.displayedText, '0x')
  // 数到 0 的那一帧起 FadeOut(100)
  near(sampleComboModel(m, 7050).displayedAlpha, 0.5)
  near(sampleComboModel(m, 7100).displayedAlpha, 0)
})

test('osu：非 +1 的变化（回退、seek）不弹出：直接显示新值，缩放 1；变成 0 时立即隐藏', () => {
  const m = createComboModel('default', 0, 0)
  comboModelSet(m, 100, 5)
  const v = sampleComboModel(m, 100)
  assert.equal(v.displayedText, '5x')
  assert.equal(v.displayedAlpha, 1)
  near(v.displayedScale.x, 1)
  assert.equal(v.popAlpha, 0)
  comboModelSet(m, 8000, 9)
  assert.equal(sampleComboModel(m, 8000).displayedText, '9x')
  assert.equal(sampleComboModel(m, 8000).popAlpha, 0)
})

test('mania：+1 时显示值立刻换、纵向缩放 1.4 → 1（300 ms，OutQuad），文字没有 x', () => {
  const m = createComboModel('mania', 0, 0)
  comboModelSet(m, 1000, 1)
  const start = sampleComboModel(m, 1000)
  assert.equal(start.displayedText, '1')
  assert.equal(start.displayedAlpha, 1)
  near(start.displayedScale.x, 1)
  near(start.displayedScale.y, 1.4)
  assert.equal(start.popAlpha, 0)
  // 150 ms：OutQuad(0.5) = 0.75，1.4 − 0.4 × 0.75 = 1.1
  near(sampleComboModel(m, 1150).displayedScale.y, 1.1)
  near(sampleComboModel(m, 1300).displayedScale.y, 1)
})

test('mania：断连：放大的副本 4 倍、透明度 0.8 → 0（200 ms 线性）；显示值每 20 ms 倒数 1，每次变化都把透明度设回 1（setter 里的 FadeTo，:30-39）', () => {
  const m = createComboModel('mania', 0, 0)
  comboModelSet(m, 100, 20)
  sampleComboModel(m, 100)
  comboModelSet(m, 5000, 0)
  const start = sampleComboModel(m, 5000)
  assert.equal(start.popText, '20')
  near(start.popAlpha, 0.8)
  near(start.popScale, 1)
  near(sampleComboModel(m, 5100).popAlpha, 0.4)
  near(sampleComboModel(m, 5100).popScale, 2.5)
  near(sampleComboModel(m, 5200).popScale, 4)
  // 20 × 20 = 400 ms 倒数：200 ms 时 10
  const mid = sampleComboModel(m, 5200)
  assert.equal(mid.displayedText, '10')
  assert.equal(mid.displayedAlpha, 1)
  const end = sampleComboModel(m, 5400)
  assert.equal(end.displayedText, '0')
  assert.equal(end.displayedAlpha, 0)
})
