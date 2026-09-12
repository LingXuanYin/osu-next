// 黄金用例逐字搬自官方单元测试
// `git show pinned-b11b274d:osu.Game.Tests/Rulesets/Mods/ModTimeRampTest.cs`——不是手推的近似值，
// 是 ppy 自己的测试向量，满足 CLAUDE.md"数值 parity 由 ppy 自己的测试向量验证"这条要求。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FINAL_RATE_PROGRESS, applyTimeRampRate, applyTimeRampRateForDifficulty, computeTimeRampBounds } from './timeRamp.ts'

// 官方 `ModTimeRampTest` 的 `start_time`/`duration` 常量，`createSingleSpinnerBeatmap()`：
// 一个 Spinner，StartTime = start_time，Duration = duration ⇒ GetEndTime() = start_time + duration。
const START_TIME = 1000
const DURATION = 9000
const SPINNER_BOUNDS = computeTimeRampBounds(START_TIME, START_TIME + DURATION)

test('computeTimeRampBounds：单 Spinner 谱面的两个锚点', () => {
  assert.equal(SPINNER_BOUNDS.beginRampTimeMs, 1000)
  // firstObjectStart + 0.75 * (lastObjectEnd - firstObjectStart) = 1000 + 0.75*9000 = 7750
  assert.equal(SPINNER_BOUNDS.finalRateTimeMs, 1000 + FINAL_RATE_PROGRESS * DURATION)
})

// TestModWindUp：ModWindUp 默认 InitialRate=1, FinalRate=1.5
const WIND_UP_CASES: readonly [number, number][] = [
  [0, 1],
  [START_TIME, 1],
  [START_TIME + (DURATION * FINAL_RATE_PROGRESS) / 2, 1.25],
  [START_TIME + DURATION * FINAL_RATE_PROGRESS, 1.5],
  [START_TIME + DURATION, 1.5],
  [15000, 1.5],
]

for (const [timeMs, expectedRate] of WIND_UP_CASES) {
  test(`applyTimeRampRate（Wind Up，1→1.5）：t=${timeMs} → ${expectedRate}`, () => {
    assert.equal(applyTimeRampRate(timeMs, 1, 1.5, SPINNER_BOUNDS), expectedRate)
  })
}

// TestModWindDown：ModWindDown 默认 InitialRate=1，测试用例显式把 FinalRate 设成 0.5
const WIND_DOWN_CASES: readonly [number, number][] = [
  [0, 1],
  [START_TIME, 1],
  [START_TIME + (DURATION * FINAL_RATE_PROGRESS) / 2, 0.75],
  [START_TIME + DURATION * FINAL_RATE_PROGRESS, 0.5],
  [START_TIME + DURATION, 0.5],
  [15000, 0.5],
]

for (const [timeMs, expectedRate] of WIND_DOWN_CASES) {
  test(`applyTimeRampRate（Wind Down，1→0.5）：t=${timeMs} → ${expectedRate}`, () => {
    assert.equal(applyTimeRampRate(timeMs, 1, 0.5, SPINNER_BOUNDS), expectedRate)
  })
}

// TestZeroDurationMap：createSingleObjectBeatmap() 只有一个 HitCircle（无时长），
// firstObjectStart = lastObjectEnd = start_time ⇒ finalRateTime - beginRampTime = 0，
// 触发 Math.Max(1, ...) 的除零保护分支。ModWindUp 默认 1→1.5。
const ZERO_DURATION_BOUNDS = computeTimeRampBounds(START_TIME, START_TIME)
const ZERO_DURATION_CASES: readonly [number, number][] = [
  [0, 1],
  [START_TIME, 1],
  [2 * START_TIME, 1.5],
]

for (const [timeMs, expectedRate] of ZERO_DURATION_CASES) {
  test(`applyTimeRampRate（零谱面时长，除零保护）：t=${timeMs} → ${expectedRate}`, () => {
    assert.equal(applyTimeRampRate(timeMs, 1, 1.5, ZERO_DURATION_BOUNDS), expectedRate)
  })
}

test('applyTimeRampRate 的 rate 参数是乘数（复合 DT 之类的外层速率）', () => {
  // t=15000 时 Wind Up 稳定在 1.5——乘上外层 rate=2 应该是 3。
  assert.equal(applyTimeRampRate(15000, 1, 1.5, SPINNER_BOUNDS, 2), 3)
})

test('applyTimeRampRateForDifficulty：难度计算的静态近似 = InitialRate（ApplyToRate(0, rate) 的化简）', () => {
  // 直接验证化简结果与逐字跑 ApplyToRate(0, rate) 一致：t=0 早于 beginRampTime=1000，amount 钳到 0。
  assert.equal(applyTimeRampRateForDifficulty(1), applyTimeRampRate(0, 1, 1.5, SPINNER_BOUNDS))
  assert.equal(applyTimeRampRateForDifficulty(1, 1), 1)
  // Wind Down 的 InitialRate 同样可以不是 1（用户改过设置的场景）。
  assert.equal(applyTimeRampRateForDifficulty(0.8), applyTimeRampRate(0, 0.8, 0.5, SPINNER_BOUNDS))
})
