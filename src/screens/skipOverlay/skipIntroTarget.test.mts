// 16c 号票 S4a：`skipIntroTarget.ts`（官方 `MasterGameplayClockContainer.Skip`，`:119-131`）的单测。
// 期望值全部手算：`Skip` 的三个比较都是严格的，边界各取「恰好等于」与「差一点」两侧；官方向量取自
// `TestSceneStoryboardWithIntro.cs:60-87`。不 import 被测模块的常量。
//
// 官方向量里 `GameplayStartTime` 的算法（票面「S4 第一阶段设计审查」前提改正第 3 条）：`new Beatmap()` 默认 AR 5，
// osu! 的 preempt = 1800 − 120 × 5 = 1200 ms < 2000，所以 `gst = 首物件 − max(2000, 1200) = 首物件 − 2000`；
// 时钟起播值 = `findEarliestStartTime`（`:79-100`）= min(0, gst, 故事板最早事件)。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { skipIntroTargetMs } from './skipIntroTarget.ts'

// ── 严格不等号的三处边界 ───────────────────────────────────────────────────────────────

test('`:121` 当前时间恰为 gst−1000：不是「晚了」，照样返回 gst−1000（原地 seek）；再晚一点才返回 null', () => {
  // gst = 5000 → 阈值 4000
  assert.equal(skipIntroTargetMs({ currentTimeMs: 4000, gameplayStartTimeMs: 5000, startTimeMs: 0 }), 4000)
  assert.equal(skipIntroTargetMs({ currentTimeMs: 3999.5, gameplayStartTimeMs: 5000, startTimeMs: 0 }), 4000)
  assert.equal(skipIntroTargetMs({ currentTimeMs: 4000.5, gameplayStartTimeMs: 5000, startTimeMs: 0 }), null)
  assert.equal(skipIntroTargetMs({ currentTimeMs: 9000, gameplayStartTimeMs: 5000, startTimeMs: 0 }), null)
})

test('`:126` StartTime 恰为 −10000：不触发双段跳；−10000.5 触发', () => {
  // gst = 9000 → 目标 8000 > 6000；当前 −10000 < 0
  assert.equal(skipIntroTargetMs({ currentTimeMs: -10000, gameplayStartTimeMs: 9000, startTimeMs: -10000 }), 8000)
  assert.equal(skipIntroTargetMs({ currentTimeMs: -10000, gameplayStartTimeMs: 9000, startTimeMs: -10000.5 }), 0)
  assert.equal(skipIntroTargetMs({ currentTimeMs: -10000, gameplayStartTimeMs: 9000, startTimeMs: -20000 }), 0)
})

test('`:126` 目标恰为 6000（gst = 7000）：不触发双段跳；gst = 7001（目标 6001）触发', () => {
  assert.equal(skipIntroTargetMs({ currentTimeMs: -11000, gameplayStartTimeMs: 7000, startTimeMs: -11000 }), 6000)
  assert.equal(skipIntroTargetMs({ currentTimeMs: -11000, gameplayStartTimeMs: 7001, startTimeMs: -11000 }), 0)
})

test('`:126` 当前时间恰为 0：不触发双段跳（`CurrentTime < 0` 是严格的）；−0.5 触发', () => {
  assert.equal(skipIntroTargetMs({ currentTimeMs: 0, gameplayStartTimeMs: 9000, startTimeMs: -11000 }), 8000)
  assert.equal(skipIntroTargetMs({ currentTimeMs: -0.5, gameplayStartTimeMs: 9000, startTimeMs: -11000 }), 0)
})

test('`:126` 三个条件缺一不可：只满足其中两个，都走 gst−1000', () => {
  // 缺「StartTime < −10000」
  assert.equal(skipIntroTargetMs({ currentTimeMs: -5000, gameplayStartTimeMs: 9000, startTimeMs: -5000 }), 8000)
  // 缺「CurrentTime < 0」
  assert.equal(skipIntroTargetMs({ currentTimeMs: 100, gameplayStartTimeMs: 9000, startTimeMs: -11000 }), 8000)
  // 缺「目标 > 6000」
  assert.equal(skipIntroTargetMs({ currentTimeMs: -11000, gameplayStartTimeMs: 3000, startTimeMs: -11000 }), 2000)
})

// ── fullLength ───────────────────────────────────────────────────────────────────────

test('`fullLength = true`：三个条件都满足时也不走双段跳；默认值是 false', () => {
  const conditionsMet = { currentTimeMs: -11000, gameplayStartTimeMs: 9000, startTimeMs: -11000 }
  assert.equal(skipIntroTargetMs({ ...conditionsMet, fullLength: true }), 8000)
  assert.equal(skipIntroTargetMs({ ...conditionsMet, fullLength: false }), 0)
  assert.equal(skipIntroTargetMs(conditionsMet), 0)
})

test('`fullLength = true` 不影响 `:121` 的「已经太晚」判定', () => {
  assert.equal(skipIntroTargetMs({ currentTimeMs: 8001, gameplayStartTimeMs: 9000, startTimeMs: -11000, fullLength: true }), null)
})

// ── 官方 `TestSceneStoryboardWithIntro.cs:60-87` 的三组向量 ───────────────────────────────

test('官方向量 (−5000, 0)：故事板 −5000、首物件 0 → gst = −2000，起播 −5000，一跳到 −3000', () => {
  const gst = 0 - 2000
  const startTime = Math.min(0, gst, -5000)
  assert.equal(startTime, -5000)
  // 起播那一刻的当前时间 = 起播值
  assert.equal(skipIntroTargetMs({ currentTimeMs: -5000, gameplayStartTimeMs: gst, startTimeMs: startTime }), -3000)
  // 落地后再按：−3000 恰为阈值，仍返回 −3000（原地）；再晚才是 null
  assert.equal(skipIntroTargetMs({ currentTimeMs: -3000, gameplayStartTimeMs: gst, startTimeMs: startTime }), -3000)
  assert.equal(skipIntroTargetMs({ currentTimeMs: -2999, gameplayStartTimeMs: gst, startTimeMs: startTime }), null)
})

test('官方向量 (−5000, 30000)：gst = 28000，StartTime −5000 不够长，一跳到 27000', () => {
  const gst = 30000 - 2000
  const startTime = Math.min(0, gst, -5000)
  assert.equal(startTime, -5000)
  assert.equal(skipIntroTargetMs({ currentTimeMs: -5000, gameplayStartTimeMs: gst, startTimeMs: startTime }), 27000)
})

test('官方向量 (−11000, 11000)：gst = 9000，StartTime −11000；第一跳到 0，第二跳到 8000', () => {
  const gst = 11000 - 2000
  const startTime = Math.min(0, gst, -11000)
  assert.equal(gst, 9000)
  assert.equal(startTime, -11000)
  // 第一次：当前 −11000 < 0，目标 8000 > 6000 → 0
  assert.equal(skipIntroTargetMs({ currentTimeMs: -11000, gameplayStartTimeMs: gst, startTimeMs: startTime }), 0)
  // 第二次：落地后 CurrentTime = 0，不再 < 0 → 8000（官方断言的 ≥ 9000 只是时钟继续走，不钉落点）
  assert.equal(skipIntroTargetMs({ currentTimeMs: 0, gameplayStartTimeMs: gst, startTimeMs: startTime }), 8000)
  // 第一跳之前走了一小会儿也一样
  assert.equal(skipIntroTargetMs({ currentTimeMs: -10500, gameplayStartTimeMs: gst, startTimeMs: startTime }), 0)
  // 第二跳之后（8000 为阈值，再晚是 null）
  assert.equal(skipIntroTargetMs({ currentTimeMs: 8000, gameplayStartTimeMs: gst, startTimeMs: startTime }), 8000)
  assert.equal(skipIntroTargetMs({ currentTimeMs: 8001, gameplayStartTimeMs: gst, startTimeMs: startTime }), null)
})
