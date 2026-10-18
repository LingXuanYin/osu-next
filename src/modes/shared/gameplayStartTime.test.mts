// 起播时刻纯规则的单测。期望值全部手算成字面数字，不 import 被测模块里的常量。
// 清单对应 `.scratch/rebuild/lane-reports-2026-10-01/16c-evidence/phase1-design.md` ③「单测清单」1–18，外加几条边界。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findEarliestStartTimeMs, gameplayStartTimeMs, type EarliestStartTimeInput } from './gameplayStartTime.ts'

/** 只改关心的字段，其余取「没有故事板、没有 AudioLeadIn、没有首物件」。 */
function at(gameplayStart: number, rest: Partial<Omit<EarliestStartTimeInput, 'gameplayStartTimeMs'>> = {}): number {
  return findEarliestStartTimeMs({ gameplayStartTimeMs: gameplayStart, firstObjectMs: null, audioLeadInMs: 0, storyboardEarliestMs: null, ...rest })
}

// ---------------------------------------------------------------------------
// gameplayStartTimeMs：官方 GameplayStartTime
// ---------------------------------------------------------------------------

test('gameplayStartTimeMs: osu 取 S − max(2000, P)，P 大于 2000 时用 P（清单 1、2）', () => {
  assert.equal(gameplayStartTimeMs('osu', 5000, 1200), 3000) // 5000 − 2000
  assert.equal(gameplayStartTimeMs('osu', 5000, 2400), 2600) // 5000 − 2400
})

test('gameplayStartTimeMs: osu 的 P 小于 2000 时仍取 2000，起播可以为负（清单 3、4，以及 AR0 的 P=1800）', () => {
  assert.equal(gameplayStartTimeMs('osu', 300, 600), -1700) // 300 − 2000
  assert.equal(gameplayStartTimeMs('osu', 1000, 450), -1000) // 1000 − 2000
  assert.equal(gameplayStartTimeMs('osu', 300, 1800), -1700) // AR0：1800 < 2000，仍取 2000
})

test('gameplayStartTimeMs: catch、mania、taiko 固定 S − 2000，P 不起作用（清单 5、6）', () => {
  for (const mode of ['catch', 'mania', 'taiko'] as const) {
    assert.equal(gameplayStartTimeMs(mode, 5000, 2400), 3000, mode) // P=2400 被忽略
    assert.equal(gameplayStartTimeMs(mode, 5000, 450), 3000, mode) // P=450 被忽略
    assert.equal(gameplayStartTimeMs(mode, 1000, 450), -1000, mode)
  }
  assert.equal(gameplayStartTimeMs('catch', 1000, 2400), -1000)
})

test('gameplayStartTimeMs: 首物件在 2000 或之后时起播为 0（S ≥ 2000 的常规谱面不变）', () => {
  assert.equal(gameplayStartTimeMs('osu', 2000, 600), 0) // 2000 − 2000
  assert.equal(gameplayStartTimeMs('catch', 2000, 600), 0)
})

test('gameplayStartTimeMs: 没有物件时为 0，任何模式（清单 7）', () => {
  for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) assert.equal(gameplayStartTimeMs(mode, null, 1200), 0, mode)
})

// ---------------------------------------------------------------------------
// findEarliestStartTimeMs：官方 findEarliestStartTime 三项取最小
// ---------------------------------------------------------------------------

test('findEarliestStartTimeMs: 只有第一项时取 min(0, GameplayStartTime)（清单 8、9）', () => {
  assert.equal(at(3000), 0) // min(0, 3000)
  assert.equal(at(-1700), -1700)
})

test('findEarliestStartTimeMs: 故事板最早事件更早时取它，更晚时不起作用（清单 10、11）', () => {
  assert.equal(at(-1000, { storyboardEarliestMs: -3000 }), -3000)
  assert.equal(at(-1000, { storyboardEarliestMs: -500 }), -1000)
})

test('findEarliestStartTimeMs: AudioLeadIn > 0 时取 第一个物件 − AudioLeadIn（清单 12、13）', () => {
  assert.equal(at(3000, { firstObjectMs: 5000, audioLeadInMs: 2500 }), 0) // min(0, 3000, 2500)
  assert.equal(at(3000, { firstObjectMs: 5000, audioLeadInMs: 6000 }), -1000) // min(0, 3000, −1000)
})

test('findEarliestStartTimeMs: AudioLeadIn 为 0 时第三项不参与，严格要求 > 0（清单 14，外加首物件为负的边界）', () => {
  assert.equal(at(3000, { firstObjectMs: 5000, audioLeadInMs: 0 }), 0)
  // 首物件 −1000、AudioLeadIn 0：若 `>= 0` 参与，`−1000 − 0` 会把结果拉成 −1000。官方结果是 0。
  assert.equal(at(0, { firstObjectMs: -1000, audioLeadInMs: 0 }), 0)
})

test('findEarliestStartTimeMs: AudioLeadIn 为负时不参与，不是 S − AudioLeadIn（清单 15）', () => {
  assert.equal(at(3000, { firstObjectMs: 5000, audioLeadInMs: -4000 }), 0)
  // 首物件取负值，才能测出负的 AudioLeadIn 被误用：−5000 − (−4000) = −1000 会把结果拉成 −1000；官方结果是 0。
  assert.equal(at(3000, { firstObjectMs: -5000, audioLeadInMs: -4000 }), 0)
})

test('findEarliestStartTimeMs: 三项同时存在时取最小（清单 16）', () => {
  // gst = −1700；故事板 −2500；第一个物件 1000 − AudioLeadIn 3000 = −2000。最小是 −2500。
  assert.equal(at(-1700, { storyboardEarliestMs: -2500, firstObjectMs: 1000, audioLeadInMs: 3000 }), -2500)
})

test('findEarliestStartTimeMs: 故事板为 null 且 AudioLeadIn 为 0 时只剩第一项（清单 17）', () => {
  assert.equal(at(-1700, { storyboardEarliestMs: null, audioLeadInMs: 0, firstObjectMs: 1000 }), -1700)
})

test('findEarliestStartTimeMs: 空谱面（首物件为 null）时第三项不参与，且不抛错（清单 18）', () => {
  assert.equal(at(0, { firstObjectMs: null, audioLeadInMs: 3000 }), 0)
})
