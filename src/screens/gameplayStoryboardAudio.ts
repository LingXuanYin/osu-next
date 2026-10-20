// 36b 号票：故事板采样的"帧游标"编排——从 `getStoryboardSamplesInRange`（`storyboard/audio.ts`，
// 纯函数、无状态）里再抽一层薄状态，专门处理 seek 前后不重复触发这件事，单独抽文件是为了能在不起
// Gameplay.svelte 整个组件的情况下单测（`gameplayStoryboardAudio.test.mts`）。
//
// 设计：`cursorMs` 是"上一次已经检查过、以及之前的采样都已经处理完"的时间点。正常帧推进用
// `advanceStoryboardAudioCursor(state, samples, nowMs)`——半开区间 `(cursor, now]`，处理完把
// `cursor` 推到 `now`；这与官方"游戏时间连续流逝、故事板 sample drawable 随之依次触发"的效果一致。
//
// seek（`requestSeek`，26b/27 号票）必须改走 `resetStoryboardAudioCursor(state, targetMs)`，不能让
// `advanceStoryboardAudioCursor` 自己处理时间跳变：
//   - 向后 seek：`getStoryboardSamplesInRange` 自身对 `toMs<=fromMs` 已经返回空数组（音频侧"往回倒
//     不重放"的既定语义，见该文件头注释），但如果不同步重置 `cursorMs`，游标会停留在 seek 前的高位，
//     后续正向推进重新越过这段区间时，`(cursor, now]` 会把 seek 跳过的一整段（包括 seek 落点之前就
//     已经放过的采样）当成"这一帧新触发"一次性全部放出来——这正是"seek 前后重复触发"的具体 bug 形状。
//   - 向前 seek（跳过一大段）：同理不应该把跳过区间里的采样当成这一帧的新触发一次性放出来
//     （seek 是"跳到一个新时刻"，不是"以极快速度播放过这段区间"）。
//   `resetStoryboardAudioCursor` 把 `cursorMs` 直接对齐到 seek 落点，两种情形都不补放任何采样。
//
// 起播（`clock.play(startTimeMs, …)`：首次起播与重开）必须改走 `startStoryboardAudioCursor(state, startTimeMs)`（16c 号票）：
// 起播时刻是这一局时间轴的起点，**包含**起点本身。官方起播时刻取故事板最早事件时，起播值就等于这条采样的时刻
// （`MasterGameplayClockContainer.cs:89-91`），这是常态，这条采样必须响。`resetStoryboardAudioCursor` 把游标放在
// `startTimeMs` 上，半开区间 `(cursor, now]` 会把恰好落在起播时刻的采样丢掉。
// 与上面"seek 落点上的采样不补放"不矛盾：seek 是"跳到一个新时刻"，起播是"从这一刻开始"。

import { getStoryboardSamplesInRange, type StoryboardSampleTrigger } from '../storyboard/audio.ts'

export interface StoryboardAudioCursorState {
  cursorMs: number
}

export function createStoryboardAudioCursor(initialMs = 0): StoryboardAudioCursorState {
  return { cursorMs: initialMs }
}

/** 一帧内该触发哪些故事板采样——半开区间 `(state.cursorMs, nowMs]`，调用后把游标推进到 `nowMs`。
 *  `nowMs <= state.cursorMs`（时间没有真的向前走，或者调用方忘了先走 `resetStoryboardAudioCursor`
 *  就把回退后的时间喂进来）时 `getStoryboardSamplesInRange` 自身返回空数组，这里仍然把游标同步到
 *  `nowMs`——避免游标卡在旧值、下一次正向推进时把这段"没有真正流逝"的时间也算进新触发区间。 */
export function advanceStoryboardAudioCursor(
  state: StoryboardAudioCursorState,
  samples: readonly StoryboardSampleTrigger[],
  nowMs: number,
): StoryboardSampleTrigger[] {
  const triggers = getStoryboardSamplesInRange(samples, state.cursorMs, nowMs)
  state.cursorMs = nowMs
  return triggers
}

/** seek 落点——见文件头注释，seek 必须调用这个而不是指望 `advanceStoryboardAudioCursor` 自己处理
 *  时间跳变。不触发任何采样。 */
export function resetStoryboardAudioCursor(state: StoryboardAudioCursorState, targetMs: number): void {
  state.cursorMs = targetMs
}

/** 比 `x` 小的最大双精度数（JS 没有 `Math.nextDown`）。`x` 为 `-Infinity` 或 NaN 时原样返回。 */
function previousDouble(x: number): number {
  if (Number.isNaN(x) || x === -Infinity) return x
  if (x === 0) return -Number.MIN_VALUE
  const f64 = new Float64Array([x])
  const i64 = new BigInt64Array(f64.buffer)
  // IEEE 754：同号时，位模式整数加一 = 绝对值变大；所以正数减一、负数加一得到"更小的那个数"。
  i64[0] += x > 0 ? -1n : 1n
  return f64[0]!
}

/** 起播时刻——见文件头注释。游标放在严格早于 `startTimeMs` 的最大双精度数上，下一次 `advanceStoryboardAudioCursor`
 *  的 `(cursor, now]` 因此包含 `startTimeMs` 本身：恰好落在起播时刻的采样响一次（之后游标越过它，不再重复）；
 *  早于起播时刻的采样不补放。 */
export function startStoryboardAudioCursor(state: StoryboardAudioCursorState, startTimeMs: number): void {
  state.cursorMs = previousDouble(startTimeMs)
}
