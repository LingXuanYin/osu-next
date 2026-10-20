// 36b 号票：`gameplayStoryboardAudio.ts` 单测——覆盖"正常正向推进逐帧触发一次"、"seek 前后不重复
// 触发"（票面验收第 3 条）两条分支。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createStoryboardAudioCursor,
  advanceStoryboardAudioCursor,
  resetStoryboardAudioCursor,
  startStoryboardAudioCursor,
} from './gameplayStoryboardAudio.ts'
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

// ---- 16c 号票：起播时刻的采样要响 ----
// 官方起播时刻取故事板最早事件时，起播值恰好等于这条采样的时刻（`MasterGameplayClockContainer.cs:89-91`）。
// 起播走 `startStoryboardAudioCursor`（包含起点），seek 仍走 `resetStoryboardAudioCursor`（不补放落点上的采样）。

test('startStoryboardAudioCursor：恰好落在起播时刻的采样响一次（起播值 = 故事板最早事件，起播值为负）', () => {
  const samples = [trigger(-2500, 'first'), trigger(-1000, 'second')]
  const state = createStoryboardAudioCursor(0)
  startStoryboardAudioCursor(state, -2500)

  // 起播后的第一帧：时钟读数恰好等于起播值（游标严格小于起播值，所以这一帧不是 `nowMs <= cursor` 的退化）。
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, -2500).map((t) => t.path), ['first'])
  // 之后的帧：不重复，后面的采样照常按半开区间触发。
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, -2490).map((t) => t.path), [])
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, -990).map((t) => t.path), ['second'])
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, -980).map((t) => t.path), [])
})

test('startStoryboardAudioCursor：起播值为 0 且采样在 0 上也响一次（正零、负零都一样）', () => {
  for (const startMs of [0, -0]) {
    const samples = [trigger(0, 'zero')]
    const state = createStoryboardAudioCursor(0)
    startStoryboardAudioCursor(state, startMs)
    assert.deepEqual(advanceStoryboardAudioCursor(state, samples, 0).map((t) => t.path), ['zero'])
    assert.deepEqual(advanceStoryboardAudioCursor(state, samples, 16).map((t) => t.path), [])
  }
})

test('startStoryboardAudioCursor：起播后第一帧的时钟读数略大于起播值，起播时刻的采样同样只响一次', () => {
  const samples = [trigger(-1700, 'x')]
  const state = createStoryboardAudioCursor(0)
  startStoryboardAudioCursor(state, -1700)
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, -1683).map((t) => t.path), ['x'])
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, -1666).map((t) => t.path), [])
})

test('startStoryboardAudioCursor：早于起播时刻的采样不补放（起播不是回放整段历史），晚于起播的照常触发', () => {
  const samples = [trigger(-5000, 'before'), trigger(-1000, 'at'), trigger(-900, 'after')]
  const state = createStoryboardAudioCursor(0)
  startStoryboardAudioCursor(state, -1000)
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, -1000).map((t) => t.path), ['at'])
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, -900).map((t) => t.path), ['after'])
})

test('startStoryboardAudioCursor：游标严格小于起播值，且是紧挨着它的那个双精度数（小数毫秒也不多放）', () => {
  for (const startMs of [-1700, 0, 1234.5, -0.25]) {
    const state = createStoryboardAudioCursor(0)
    startStoryboardAudioCursor(state, startMs)
    assert.ok(state.cursorMs < startMs, `${startMs}：游标应严格小于起播值`)
    // 起播值与游标之间不存在别的双精度数：取中点只会落回两端之一。
    const mid = (state.cursorMs + startMs) / 2
    assert.ok(mid === state.cursorMs || mid === startMs, `${startMs}：游标应紧挨着起播值`)
  }
  // 一个比起播值早 0.5 ms 的采样不属于"起播时刻的采样"，不响。
  const samples = [trigger(-1700.5, 'earlier')]
  const state = createStoryboardAudioCursor(0)
  startStoryboardAudioCursor(state, -1700)
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, -1700).map((t) => t.path), [])
})

test('重开路径：重开再次起播时，起播时刻的采样再响一次（重开是一局新的开始）', () => {
  const samples = [trigger(-800, 'a')]
  const state = createStoryboardAudioCursor(0)
  startStoryboardAudioCursor(state, -800)
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, -800).map((t) => t.path), ['a'])
  advanceStoryboardAudioCursor(state, samples, 3000) // 打了一段，游标走远
  startStoryboardAudioCursor(state, -800) // 重开
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, -790).map((t) => t.path), ['a'])
})

test('resetStoryboardAudioCursor 的语义不变：seek 落点上的采样不补放（与起播相反，对照用）', () => {
  const samples = [trigger(500, 'on-target'), trigger(600, 'later')]
  const state = createStoryboardAudioCursor(0)
  // seek 落在 500 上：500 这条采样不补放。
  resetStoryboardAudioCursor(state, 500)
  assert.equal(state.cursorMs, 500)
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, 500).map((t) => t.path), [])
  assert.deepEqual(advanceStoryboardAudioCursor(state, samples, 610).map((t) => t.path), ['later'])
  // 同一个落点，起播则响：两条路径在同一个 500 上结论相反，这是刻意的。
  const started = createStoryboardAudioCursor(0)
  startStoryboardAudioCursor(started, 500)
  assert.deepEqual(advanceStoryboardAudioCursor(started, samples, 500).map((t) => t.path), ['on-target'])
})
