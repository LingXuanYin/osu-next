// 36b 号票：`gameplayStoryboardAudio.ts` 单测——覆盖"正常正向推进逐帧触发一次"、"seek 前后不重复
// 触发"（票面验收第 3 条）两条分支。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createStoryboardAudioCursor, advanceStoryboardAudioCursor, resetStoryboardAudioCursor } from './gameplayStoryboardAudio.ts'
import type { StoryboardSampleTrigger } from '../storyboard/audio.ts'

function trigger(time: number, path = 'sample'): StoryboardSampleTrigger {
  return { time, path, volume: 100 }
}

test('advanceStoryboardAudioCursor：正向逐帧推进,每个采样只触发一次', () => {
  const samples = [trigger(100, 'a'), trigger(200, 'b'), trigger(300, 'c')]
  const state = createStoryboardAudioCursor(0)

  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, 150).map((t) => t.path), ['a'])
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, 150).map((t) => t.path), []) // 时间没有前进——不重复
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, 350).map((t) => t.path), ['b', 'c'])
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, 400).map((t) => t.path), [])
})

test('resetStoryboardAudioCursor：向后 seek 不重放已经触发过的采样,重新前进到同一时刻也不补放跳过的采样', () => {
  const samples = [trigger(100, 'a'), trigger(200, 'b'), trigger(300, 'c')]
  const state = createStoryboardAudioCursor(0)

  // 正常推进到 350——三个采样都已经放过一遍。
  advanceStoryboardAudioCursor(state, samples, 350)

  // 用户 seek 回 50（比第一个采样还早）。
  resetStoryboardAudioCursor(state, 50)
  // seek 本身不触发任何东西（不是"一帧内跨越了一段区间"）。
  assert.equal(state.cursorMs, 50)

  // 再 seek 一次到 250（这次落在第一、二个采样之后，第三个之前）——同样不应该把 (50,250] 这段
  // 一次性当成"这一帧新触发"补放出来，因为这是 seek 落点变化,不是真实的帧间流逝。
  resetStoryboardAudioCursor(state, 250)
  assert.equal(state.cursorMs, 250)

  // seek 落定之后,正常帧推进重新经过 300——这一次是真实的时间流逝,c 应该正常触发一次。
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, 320).map((t) => t.path), ['c'])
  // 再次推进到同一时刻不重复。
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, 320).map((t) => t.path), [])
})

test('advanceStoryboardAudioCursor：游标恰好停在采样时刻上,同一帧重复推进到同一 nowMs 不重放（边界情形）', () => {
  // 修复轮：核实方证伪 #7——`getStoryboardSamplesInRange` 是半开区间 `(fromMs, toMs]`,
  // `advanceStoryboardAudioCursor` 每次调用后把 `cursorMs` 推到 `nowMs` 本身。如果调用点误把
  // `fromMs` 传成 `cursorMs - 1`（例如把"游标之前"错写成"游标减一"），当采样恰好落在游标值上时，
  // 会被判定成"落在 (cursorMs-1, nowMs] 区间内"而重放——这条测试专门覆盖"采样时刻与游标推进落点
  // 精确重合"这个既有三条用例都没碰过的形状（既有用例的采样时刻 100/200/300/500 与游标落点
  // 150/350/400/250/320/600/0 从未重合过）。
  const samples = [trigger(100, 'a')]
  const state = createStoryboardAudioCursor(0)

  // 第一次推进恰好落在采样时刻 100 上——应该触发一次。
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, 100).map((t) => t.path), ['a'])
  assert.equal(state.cursorMs, 100)

  // 时间没有真的向前走（两次 rAF 落在同一整数毫秒,或调用方重复调用）——nowMs 与 cursorMs 相等，
  // 不应该重放刚触发过、恰好在游标值上的采样。
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, 100).map((t) => t.path), [])
  assert.equal(state.cursorMs, 100)
})

test('resetStoryboardAudioCursor：反复 seek 回同一个落点不会累积触发', () => {
  const samples = [trigger(500, 'x')]
  const state = createStoryboardAudioCursor(0)

  advanceStoryboardAudioCursor(state, samples, 600) // x 触发一次
  resetStoryboardAudioCursor(state, 0)
  resetStoryboardAudioCursor(state, 0) // 连续两次 seek 回同一落点——不应该是"advance"
  assert.equal(state.cursorMs, 0)
  // 直到真正再次正向推进越过 500,x 才应该再触发一次（这是"倒回去重放"的合法场景,不是重复触发同一帧）。
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, 600).map((t) => t.path), ['x'])
})
