// 结算页数字滚动（#17 PR-1）：时刻表与取值的纯函数。期望值取官方常量：
//   TotalScoreCounter.cs:25-27（3000 ms、OutPow10）、StatisticCounter.cs:15-17（同）、AccuracyStatistic.cs:47-48（1500 ms、OutQuad）、
//   ExpandedPanelMiddleContent.cs:246-263（分数 450 起；第 i 项统计 450 + 200 i 起，`FinishTransforms` 在不播时直接到终值）、
//   框架 `Interpolation.ValueAt` 对整数取 `Math.Round`（`Interpolation.cs:316-323`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Easing, applyEasing } from '../../storyboard/easing.ts'
import {
  ACCURACY_ROLL_DURATION,
  ROLL_DURATION,
  SCORE_ROLL_START,
  STAT_ROLL_INTERVAL,
  rollingCountAt,
  rollingEndMs,
  rollingValueAt,
  statRollStart,
} from './resultsRolling.ts'

test('常量：分数与统计 3000 ms、准确率 1500 ms；分数 450 起、第 i 项统计 450 + 200 i 起', () => {
  assert.equal(ROLL_DURATION, 3000)
  assert.equal(ACCURACY_ROLL_DURATION, 1500)
  assert.equal(SCORE_ROLL_START, 450)
  assert.equal(STAT_ROLL_INTERVAL, 200)
  assert.equal(statRollStart(0), 450)
  assert.equal(statRollStart(3), 1050)
})

test('rollingValueAt：起点之前是 0，之后按缓动，终点与之后恰好等于目标，Infinity 即终值', () => {
  const spec = { target: 1000, startMs: 450, durationMs: 3000, easing: Easing.OutPow10 }
  assert.equal(rollingValueAt(0, spec), 0)
  assert.equal(rollingValueAt(449, spec), 0)
  assert.equal(rollingValueAt(450, spec), 0)
  const mid = rollingValueAt(450 + 750, spec)
  assert.equal(mid, 1000 * applyEasing(Easing.OutPow10, 0.25))
  assert.ok(mid > 0 && mid < 1000)
  assert.equal(rollingValueAt(450 + 3000, spec), 1000)
  assert.equal(rollingValueAt(1e9, spec), 1000)
  assert.equal(rollingValueAt(Number.POSITIVE_INFINITY, spec), 1000)
})

test('rollingValueAt：字面值钉死（不拿同一个缓动函数对着自己）：OutPow10(0.25) = 1 - 0.75^11 ≈ 0.9578；负时间与 NaN 都是 0', () => {
  const spec = { target: 1000, startMs: 450, durationMs: 3000, easing: Easing.OutPow10 }
  assert.ok(Math.abs(rollingValueAt(450 + 750, spec) - 957.7649) < 1e-3, `读到 ${rollingValueAt(450 + 750, spec)}`)
  assert.equal(rollingValueAt(-100, spec), 0)
  assert.equal(rollingValueAt(Number.NEGATIVE_INFINITY, spec), 0)
  assert.equal(rollingValueAt(Number.NaN, spec), 0)
  assert.equal(rollingCountAt(Number.NaN, spec), 0)
})

test('rollingValueAt：OutPow10 前半段已经走完大半（分数 1.5 s 时 > 99%），OutQuad 在 1500 ms 的中点是 75%', () => {
  const score = { target: 1_000_000, startMs: 450, durationMs: ROLL_DURATION, easing: Easing.OutPow10 }
  assert.ok(rollingValueAt(450 + 1500, score) > 990_000)
  const acc = { target: 0.8, startMs: 450, durationMs: ACCURACY_ROLL_DURATION, easing: Easing.OutQuad }
  assert.ok(Math.abs(rollingValueAt(450 + 750, acc) - 0.6) < 1e-12)
})

test('rollingCountAt：整数取 Math.round（框架 Interpolation），始终单调不减、不超过目标、终点精确', () => {
  const spec = { target: 123_456, startMs: 450, durationMs: 3000, easing: Easing.OutPow10 }
  let last = -1
  for (let t = 0; t <= 4000; t += 7) {
    const v = rollingCountAt(t, spec)
    assert.ok(Number.isInteger(v))
    assert.ok(v >= last && v <= 123_456)
    last = v
  }
  assert.equal(rollingCountAt(450 + 3000, spec), 123_456)
  assert.equal(rollingCountAt(Number.POSITIVE_INFINITY, spec), 123_456)
  assert.equal(rollingCountAt(0, spec), 0)
})

test('rollingEndMs：最晚一项滚完的时刻；统计很多时晚于准确率圈时间线（4950 ms）', () => {
  // 分数 450 + 3000；第 i 项统计 450 + 200 i + 3000；统计项数 n 时最后一项是 n - 1
  assert.equal(rollingEndMs(0), 450 + 3000)
  assert.equal(rollingEndMs(1), 450 + 3000)
  assert.equal(rollingEndMs(10), 450 + 200 * 9 + 3000)
  assert.ok(rollingEndMs(10) > 4950)
})
