// 325：滑条体的蛇形出现与收回（官方 `SnakingSliderBody.UpdateProgress`，pinned-b11b274d 的 `osu.Game.Rulesets.Osu/Skinning/SnakingSliderBody.cs:73-100`），
// 以及命中后体的 40 ms 淡出（`DrawableSlider.cs:359-361`）。期望值按官方式子手算。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { progressAt, sliderBodyHitFadeAlpha, sliderSnakeRangeInto, spanAt, type SliderSnakeRange } from './osuSliderSnake.ts'

// 时间线：开始 1000、结束 2000（一程 1000 ms）；preempt 900，所以蛇形出现的 900 / 3 = 300 ms 从 100 走到 400。
const base = { startTime: 1000, endTime: 2000, preemptMs: 900, spanCount: 1, headHit: true, snakingIn: true, snakingOut: true }

function rangeOf(over: Partial<typeof base> & { timeMs: number }): SliderSnakeRange {
  const out: SliderSnakeRange = { start: -1, end: -1 }
  sliderSnakeRangeInto(out, { ...base, ...over })
  return out
}

/** 去掉浮点噪声（进度由 t 算出来，比如 0.9 × 3 % 1 = 0.7000000000000002），便于逐个比较。 */
const pair = (r: SliderSnakeRange): [number, number] => [Math.round(r.start * 1e9) / 1e9, Math.round(r.end * 1e9) / 1e9]
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9

test('SpanAt 与 ProgressAt（IHasPathWithRepeats.cs:33-48）：ProgressAt 在奇数程里取 1 − p，SpanAt 不夹紧', () => {
  assert.equal(spanAt(0.75, 2), 1)
  assert.ok(near(progressAt(0.75, 2), 0.5), '1.5 → p 0.5，第 1 程（奇数）取 1 − 0.5')
  assert.ok(near(progressAt(0.25, 2), 0.5), '0.5 → p 0.5，第 0 程（偶数）不翻')
  assert.ok(near(progressAt(0.6, 2), 0.8), '1.2 → p 0.2，第 1 程取 0.8')
  assert.equal(spanAt(1, 3), 3, 'progress 1 时 SpanAt 是程数本身，不夹到 SpanCount − 1')
  assert.equal(progressAt(1, 2), 0)
  assert.equal(progressAt(1, 3), 1)
})

test('蛇形出现（UpdateProgress 的 end）：从头往尾生长，时长是 preempt / 3，之前为 0，之后为 1', () => {
  assert.deepEqual(pair(rangeOf({ timeMs: 50, headHit: false })), [0, 0])
  assert.deepEqual(pair(rangeOf({ timeMs: 100, headHit: false })), [0, 0])
  assert.ok(near(rangeOf({ timeMs: 250, headHit: false }).end, 0.5), '250 ms 时 (250 − 100) / 300 = 0.5')
  assert.deepEqual(pair(rangeOf({ timeMs: 400, headHit: false })), [0, 1])
})

test('SnakingIn 关：end 恒为 1（整条体一次画全，`OsuRulesetConfigManager.cs:20` 的开关）', () => {
  assert.deepEqual(pair(rangeOf({ timeMs: 250, headHit: false, snakingIn: false })), [0, 1])
})

test('最后一程是奇数（往回走）：留下 [0, 球的进度]，尾端被吃掉；SnakingOut 关时整条留着', () => {
  // 2 程，t = 1750：完成度 0.75，SpanAt = 1（奇数，最后一程），ProgressAt = 0.5。
  assert.deepEqual(pair(rangeOf({ timeMs: 1750, spanCount: 2 })), [0, 0.5])
  assert.deepEqual(pair(rangeOf({ timeMs: 1750, spanCount: 2, snakingOut: false })), [0, 1])
})

test('最后一程是偶数（往前走）：留下 [球的进度, 1]，头端被吃掉；SnakingOut 关时整条留着', () => {
  // 3 程，t = 1900：完成度 0.9，SpanAt = 2（偶数，最后一程），ProgressAt = 0.7。
  assert.deepEqual(pair(rangeOf({ timeMs: 1900, spanCount: 3 })), [0.7, 1])
  assert.deepEqual(pair(rangeOf({ timeMs: 1900, spanCount: 3, snakingOut: false })), [0, 1])
})

test('完成度恰为 1：1 程 → [1, 1]，2 程 → [0, 0]，3 程 → [1, 1]（都是官方式子直接算出来的，没有特判）', () => {
  assert.deepEqual(pair(rangeOf({ timeMs: 2000, spanCount: 1 })), [1, 1])
  assert.deepEqual(pair(rangeOf({ timeMs: 2000, spanCount: 2 })), [0, 0])
  assert.deepEqual(pair(rangeOf({ timeMs: 2000, spanCount: 3 })), [1, 1])
})

test('头没打中：完成度记 0，不收回，整条都留着（`DrawableSlider.cs:265-268` 的 HeadCircle.IsHit ? completionProgress : 0）', () => {
  assert.deepEqual(pair(rangeOf({ timeMs: 1900, spanCount: 1, headHit: false })), [0, 1])
  assert.deepEqual(pair(rangeOf({ timeMs: 1900, spanCount: 3, headHit: false })), [0, 1])
  assert.deepEqual(pair(rangeOf({ timeMs: 2000, spanCount: 2, headHit: false })), [0, 1])
})

test('命中后体的 40 ms 淡出（`DrawableSlider.cs:359-361` 的 Body.FadeOut(40)）：头打中且开着 SnakingOut 才有，之前为 1，之后线性到 0', () => {
  assert.equal(sliderBodyHitFadeAlpha(1999, 2000, true, true), 1)
  assert.ok(near(sliderBodyHitFadeAlpha(2020, 2000, true, true), 0.5), '判定后 20 ms 是一半')
  assert.equal(sliderBodyHitFadeAlpha(2040, 2000, true, true), 0)
  assert.equal(sliderBodyHitFadeAlpha(2500, 2000, true, true), 0)
  assert.equal(sliderBodyHitFadeAlpha(2020, 2000, false, true), 1, '头没打中：不加这一段')
  assert.equal(sliderBodyHitFadeAlpha(2020, 2000, true, false), 1, 'SnakingOut 关：不加这一段')
})
