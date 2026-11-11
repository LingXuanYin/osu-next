// 16b S2：Player 入场的合成值（整屏 × 游玩内容的 alpha；背景 250 ms 线性回白）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { playerEntryBackgroundBrightness, playerEntryFrameAt, PLAYER_ENTRY_BACKGROUND_MS, PLAYER_ENTRY_TOTAL_MS } from './playerEntry.ts'
import { playerEntryVisualAt } from './loaderTimeline.ts'

const near = (actual: number, expected: number, message: string): void => assert.ok(Math.abs(actual - expected) < 1e-9, `${message}：${actual} ≠ ${expected}`)

test('背景亮度：放行前与放行那一刻是 0.8，250 ms 线性回到 1，之后恒为 1', () => {
  assert.equal(playerEntryBackgroundBrightness(-100), 0.8)
  assert.equal(playerEntryBackgroundBrightness(0), 0.8)
  near(playerEntryBackgroundBrightness(PLAYER_ENTRY_BACKGROUND_MS / 2), 0.9, '中点')
  assert.equal(playerEntryBackgroundBrightness(PLAYER_ENTRY_BACKGROUND_MS), 1)
  assert.equal(playerEntryBackgroundBrightness(5000), 1)
})

test('背景亮度回升从放行那一刻的值起（16e：悬停预览时放行，亮度已经是 1，不能先掉回 0.8）', () => {
  assert.equal(playerEntryBackgroundBrightness(0, 1), 1)
  assert.equal(playerEntryBackgroundBrightness(100, 1), 1)
  assert.equal(playerEntryBackgroundBrightness(-5, 0.9), 0.9)
  near(playerEntryBackgroundBrightness(PLAYER_ENTRY_BACKGROUND_MS / 2, 0.9), 0.95, '从 0.9 起的中点')
  assert.equal(playerEntryBackgroundBrightness(PLAYER_ENTRY_BACKGROUND_MS, 0.9), 1)
})

test('入场前（t < 0）：整屏不可见、缩放 0.7、背景压暗；入场未完成', () => {
  const frame = playerEntryFrameAt(-1)
  assert.equal(frame.alpha, 0)
  assert.equal(frame.scale, 0.7)
  assert.equal(frame.backgroundBrightness, 0.8)
  assert.equal(frame.done, false)
})

test('有效 alpha = 整屏 alpha × 游玩内容 alpha：250 ms 之前恒为 0，之后两者相乘', () => {
  assert.equal(playerEntryFrameAt(250).alpha, 0)
  for (const t of [300, 400, 500, 600]) {
    const visual = playerEntryVisualAt(t)
    near(playerEntryFrameAt(t).alpha, visual.alpha * visual.contentAlpha, `t=${t}`)
  }
  // 单看整屏淡入（250→500）此时还没到 1：500 ms 处整屏 alpha 已到 1，但游玩内容（750 ms OutQuint）还没到，所以乘积 < 1。
  assert.ok(playerEntryFrameAt(500).alpha < 1)
  assert.ok(playerEntryFrameAt(500).alpha > 0.9)
})

test('入场走完：t = 750 ms 起 alpha 1、缩放 1、done；t = 749 ms 还没完', () => {
  const last = playerEntryFrameAt(PLAYER_ENTRY_TOTAL_MS)
  assert.equal(last.alpha, 1)
  assert.equal(last.scale, 1)
  assert.equal(last.done, true)
  assert.equal(playerEntryFrameAt(PLAYER_ENTRY_TOTAL_MS - 1).done, false)
})
