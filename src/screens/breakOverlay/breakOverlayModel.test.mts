// 100 号票：`breakOverlayModel.ts`（官方 `BreakOverlay`，`pinned-b11b274d:osu.Game/Screens/Play/BreakOverlay.cs` 与 `Break/*.cs`）的单测。
// 期望值手算，缓动按框架公式在本文件里重写一遍（OutQuint：`DefaultEasingFunction.cs:84-85`），不 import 被测模块的常量。
//
// 夹具：谱面休息段 [1000, 11000]（时长 10000 ≥ 650，有效）。官方 `BreakTracker.Breaks`（`BreakTracker.cs:30-36`）把它收窄成
// Period(1000, 11000 − 325 = 10675)：Start 1000，End 10675，Duration 9675。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BREAK_DAMP_HALF_LIFE_MS,
  breakPeriodsOf,
  displayPeriodAt,
  remainingFractionAt,
  stateAt,
  stepRemainingBar,
  type BreakDisplayPeriod,
} from './breakOverlayModel.ts'

const outQuint = (t: number): number => Math.pow(t - 1, 5) + 1

function near(actual: number, expected: number, message: string, eps = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${message}：期望 ${expected}，实际 ${actual}`)
}

const PERIOD: BreakDisplayPeriod = { start: 1000, end: 10675, duration: 9675 }

test('breakPeriodsOf：只收 HasEffect（≥650 ms）的休息段，收窄成 [Start, End − 325]', () => {
  const periods = breakPeriodsOf([
    { startTime: 100, endTime: 749 }, // 649 ms：没有效果
    { startTime: 1000, endTime: 11000 },
    { startTime: 20000, endTime: 20650 }, // 恰 650 ms：有效，Duration 325
  ])
  assert.deepEqual(periods, [PERIOD, { start: 20000, end: 20325, duration: 325 }])
})

test('breakPeriodsOf：<650 ms 的休息段不产生 period', () => {
  assert.deepEqual(breakPeriodsOf([{ startTime: 0, endTime: 649.9 }]), [])
})

test('displayPeriodAt：取开始时刻不晚于当前时间的最后一个 period；之前没有', () => {
  const periods = breakPeriodsOf([
    { startTime: 1000, endTime: 11000 },
    { startTime: 20000, endTime: 25000 },
  ])
  assert.equal(displayPeriodAt(periods, 999), null)
  assert.equal(displayPeriodAt(periods, 1000)?.start, 1000)
  assert.equal(displayPeriodAt(periods, 11000)?.start, 1000, '淡出还在走（到 11000）')
  assert.equal(displayPeriodAt(periods, 19999)?.start, 1000)
  assert.equal(displayPeriodAt(periods, 20000)?.start, 20000)
})

test('淡入淡出：Start 为 0，Start + 325 为 1，Start + Duration 起 325 ms 线性淡出到 0（`BreakOverlay.cs:152`、`:170`）', () => {
  assert.equal(stateAt(null, 5000).fadeAlpha, 0)
  assert.equal(stateAt(PERIOD, 999).fadeAlpha, 0)
  near(stateAt(PERIOD, 1000).fadeAlpha, 0, 'Start')
  near(stateAt(PERIOD, 1000 + 325 / 2).fadeAlpha, 0.5, '淡入中点（线性）')
  near(stateAt(PERIOD, 1325).fadeAlpha, 1, 'Start + 325')
  near(stateAt(PERIOD, 5000).fadeAlpha, 1, '中间')
  near(stateAt(PERIOD, 10675).fadeAlpha, 1, 'Start + Duration')
  near(stateAt(PERIOD, 10675 + 325 / 4).fadeAlpha, 0.75, '淡出 1/4')
  near(stateAt(PERIOD, 10675 + 325).fadeAlpha, 0, 'Start + Duration + 325')
  near(stateAt(PERIOD, 20000).fadeAlpha, 0, '之后')
})

test('箭头：Start 在屏外（0.6 / 0.7），Start + 325 到终点（0.22 / 0.38），OutQuint；Hide 对称滑回（`BreakArrows.cs:90-106`）', () => {
  const s0 = stateAt(PERIOD, 1000).arrowOffsets
  near(s0.glow, 0.6, 'glow @Start')
  near(s0.blurred, 0.7, 'blurred @Start')
  const mid = stateAt(PERIOD, 1000 + 100).arrowOffsets
  const k = outQuint(100 / 325)
  near(mid.glow, 0.6 + (0.22 - 0.6) * k, 'glow @+100')
  near(mid.blurred, 0.7 + (0.38 - 0.7) * k, 'blurred @+100')
  const s1 = stateAt(PERIOD, 1325).arrowOffsets
  near(s1.glow, 0.22, 'glow @Start+325')
  near(s1.blurred, 0.38, 'blurred @Start+325')
  const held = stateAt(PERIOD, 10675).arrowOffsets
  near(held.glow, 0.22, 'glow @Start+Duration')
  near(held.blurred, 0.38, 'blurred @Start+Duration')
  const hide = stateAt(PERIOD, 10675 + 100).arrowOffsets
  near(hide.glow, 0.22 + (0.6 - 0.22) * k, 'glow Hide @+100')
  near(hide.blurred, 0.38 + (0.7 - 0.38) * k, 'blurred Hide @+100')
  const end = stateAt(PERIOD, 10675 + 325).arrowOffsets
  near(end.glow, 0.6, 'glow Hide 终点')
  near(end.blurred, 0.7, 'blurred Hide 终点')
  // 没有 period：箭头停在屏外
  assert.deepEqual(stateAt(null, 0).arrowOffsets, { glow: 0.6, blurred: 0.7 })
})

test('剩余时间条的外框宽度：0 → 0.3（325 ms OutQuint），持续 Duration 后立刻回 0（`BreakOverlay.cs:155-158`）', () => {
  near(stateAt(PERIOD, 1000).barAdjustWidth, 0, 'Start')
  near(stateAt(PERIOD, 1100).barAdjustWidth, 0.3 * outQuint(100 / 325), '+100')
  near(stateAt(PERIOD, 1325).barAdjustWidth, 0.3, 'Start + 325')
  near(stateAt(PERIOD, 10674).barAdjustWidth, 0.3, 'Duration 之内')
  near(stateAt(PERIOD, 10675).barAdjustWidth, 0, 'Start + Duration')
  near(stateAt(null, 0).barAdjustWidth, 0, '无 period')
})

test('倒计时：Start 为 ceil((Duration + 325) / 1000)，线性数到 0，历时 Duration + 325（`:160`；`RemainingTimeCounter.cs:30`）', () => {
  assert.equal(stateAt(PERIOD, 1000).counterValue, Math.ceil((9675 + 325) / 1000)) // 10
  assert.equal(stateAt(PERIOD, 1000 + 1).counterValue, 10, '0.001 s 之后仍是 10（向上取整）')
  assert.equal(stateAt(PERIOD, 1000 + 1000).counterValue, 9, '剩 9000 ms')
  assert.equal(stateAt(PERIOD, 1000 + 1001).counterValue, 9)
  assert.equal(stateAt(PERIOD, 1000 + 9999).counterValue, 1)
  assert.equal(stateAt(PERIOD, 1000 + 10000).counterValue, 0, 'Start + Duration + 325 = 休息段结束')
  assert.equal(stateAt(PERIOD, 50000).counterValue, 0, '之后停在 0')
})

test('倒计时与信息块的滑入：X 从 −50 / +50 滑到 0（325 ms OutQuint，`:162-166`）；之后停在 0', () => {
  near(stateAt(PERIOD, 1000).counterX, -50, 'counter @Start')
  near(stateAt(PERIOD, 1000).infoX, 50, 'info @Start')
  near(stateAt(PERIOD, 1100).counterX, -50 * (1 - outQuint(100 / 325)), 'counter @+100')
  near(stateAt(PERIOD, 1100).infoX, 50 * (1 - outQuint(100 / 325)), 'info @+100')
  near(stateAt(PERIOD, 1325).counterX, 0, 'counter @+325')
  near(stateAt(PERIOD, 1325).infoX, 0, 'info @+325')
  near(stateAt(PERIOD, 10675 + 200).counterX, 0, '淡出时不再移动')
  near(stateAt(PERIOD, 10675 + 200).infoX, 0, '淡出时不再移动')
})

test('剩余比例：(End − now − 325) / Duration，End 是收窄后的终点（`BreakOverlay.cs:130-131`）；在 period 外为 0', () => {
  near(remainingFractionAt(PERIOD, 1000), (10675 - 1000 - 325) / 9675, 'Start')
  near(remainingFractionAt(PERIOD, 5000), (10675 - 5000 - 325) / 9675, '中间')
  assert.equal(remainingFractionAt(PERIOD, 10675 - 325), 0, '终点前 325 ms 就走空')
  assert.equal(remainingFractionAt(PERIOD, 10675), 0, 'max(0, …)')
  assert.equal(remainingFractionAt(PERIOD, 10676), 0, '过了收窄终点 CurrentPeriod 为 null')
  assert.equal(remainingFractionAt(null, 5000), 0)
})

test('stepRemainingBar：DampContinuously(半衰 40 ms)，帧时间取绝对值，不动时间就不动（暂停）', () => {
  assert.equal(BREAK_DAMP_HALF_LIFE_MS, 40)
  assert.equal(stepRemainingBar(0.2, 1, 0), 0.2, '暂停：elapsed 0')
  near(stepRemainingBar(0, 1, 40), 0.5, '一个半衰期走一半')
  near(stepRemainingBar(0, 1, -40), 0.5, '回退（seek）同样按绝对值')
  near(stepRemainingBar(1, 0.5, 80), 0.5 + 0.5 * 0.25, '两个半衰期')
  assert.ok(Math.abs(stepRemainingBar(0, 1, 2000) - 1) < 1e-12, '大跳变一帧到位')
})
