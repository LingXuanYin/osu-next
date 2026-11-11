// 09b 乙段：偏移控件的显示模型（纯函数）。期望值是官方 `AudioOffsetAdjustControl.updateHintText`（:157-182）的三态与
// `BeatmapOffsetControl.GetOffsetExplanatoryText`（:353-368）的字面规则，不从本仓实现推。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { offsetControlView, offsetExplanation, offsetValueLabel } from './offsetControlView.ts'

test('滑条的值文字：整数毫秒，照官方 LabelFormat「{v:N0} ms」（AudioOffsetAdjustControl.cs:65）', () => {
  assert.equal(offsetValueLabel(0), '0 ms')
  assert.equal(offsetValueLabel(20), '20 ms')
  assert.equal(offsetValueLabel(-35), '-35 ms')
  assert.equal(offsetValueLabel(-500), '-500 ms')
  assert.equal(offsetValueLabel(-0), '0 ms', '-0 不显示成「-0」')
})

test('解释文字（GetOffsetExplanatoryText，BeatmapOffsetControl.cs:353-368）：0 只显示数值；正值物件提前出现，负值物件延后出现', () => {
  assert.equal(offsetExplanation(0), '0 ms')
  assert.equal(offsetExplanation(20), '20 ms（物件提前出现）')
  assert.equal(offsetExplanation(-35), '-35 ms（物件延后出现）')
  assert.equal(offsetExplanation(1), '1 ms（物件提前出现）')
})

test('没有历史点：按钮禁用、刻度隐藏，提示「玩几张图就能得到建议偏移」（:161-163）', () => {
  const v = offsetControlView({ current: 12, suggestion: null, playCount: 0 })
  assert.equal(v.hint.kind, 'none')
  assert.equal(v.applyEnabled, false)
  assert.equal(v.ticksVisible, false)
  assert.equal(v.hint.text, '玩几张图，就能得到建议偏移！')
})

test('建议值与当前值相差不到 1：按钮禁用、刻度显示，提示「根据最近 N 局，你的偏移设置是正确的」（:166-170）', () => {
  const same = offsetControlView({ current: -8, suggestion: -8, playCount: 3 })
  assert.equal(same.hint.kind, 'correct')
  assert.equal(same.applyEnabled, false)
  assert.equal(same.ticksVisible, true)
  assert.equal(same.hint.text, '根据最近 3 局，你的偏移设置是正确的！')
  // 差 0.5 也算「不到 1」；差恰好 1 就是有建议（官方 `Math.Abs(s − c) < 1`）。
  assert.equal(offsetControlView({ current: 0, suggestion: 0.5, playCount: 1 }).hint.kind, 'correct')
  assert.equal(offsetControlView({ current: 0, suggestion: 1, playCount: 1 }).hint.kind, 'suggest')
})

test('有建议：按钮启用、刻度显示，提示里写局数与建议值（:175-178）；建议值按整数显示', () => {
  const v = offsetControlView({ current: 0, suggestion: -23, playCount: 2 })
  assert.equal(v.hint.kind, 'suggest')
  assert.equal(v.applyEnabled, true)
  assert.equal(v.ticksVisible, true)
  assert.equal(v.hint.text, '根据最近 2 局，建议偏移为 -23 ms。')
  assert.equal(offsetControlView({ current: -30, suggestion: 14, playCount: 50 }).hint.text, '根据最近 50 局，建议偏移为 14 ms。')
})

test('「相差不到 1」按当前值比较，当前值变了提示跟着变（:111，current 变化时重算提示）', () => {
  assert.equal(offsetControlView({ current: 0, suggestion: 14, playCount: 1 }).hint.kind, 'suggest')
  assert.equal(offsetControlView({ current: 14, suggestion: 14, playCount: 1 }).hint.kind, 'correct')
})
