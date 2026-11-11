// 07b：Argon 计数器的滚动（官方 `RollingCounter.cs`，`pinned-b11b274d`）：数值变化时，从此刻显示的值起，在 `RollingDuration`（分数、连击、准确率都是 250 ms，
// `ArgonScoreCounter.cs:21`、`ArgonComboCounter.cs:24`、`ArgonAccuracyCounter.cs:20`）内按 `RollingEasing`（默认 OutQuad，`RollingCounter.cs:48`）滚到新值。
// OutQuad(t) = t × (2 − t)：t = 0.5 → 0.75。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { COUNTER_ROLLING_MS, rollOutQuad } from './counterRolling.ts'

test('滚动：起点、终点、中点（OutQuad）', () => {
  assert.equal(COUNTER_ROLLING_MS, 250)
  assert.equal(rollOutQuad(100, 200, 0), 100)
  assert.equal(rollOutQuad(100, 200, 250), 200)
  assert.equal(rollOutQuad(100, 200, 400), 200)
  assert.equal(rollOutQuad(100, 200, 125), 175)
  assert.equal(rollOutQuad(200, 100, 125), 125) // 向下滚同样（连击断了、分数不会降，但连击会）
  assert.equal(rollOutQuad(100, 200, -5), 100)
})
