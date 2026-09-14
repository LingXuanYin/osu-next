// 24b 号票：Muted（MU）节拍器——纯计算部分。逐字对照
// `osu.Game/Rulesets/Mods/MetronomeBeat.cs` + 其基类 `osu.Game/Graphics/Containers/
// BeatSyncedContainer.cs`（`pinned-b11b274d`，已 `git show` 核对）：
//   - `Divisor = 1`（`BeatSyncedContainer` 字段——每个节拍触发一次，不细分；`MinimumBeatLength`
//     未被 `MetronomeBeat` 设置，恒为 0，`while (beatLength < MinimumBeatLength) beatLength *= 2`
//     这段翻倍逻辑因此恒不生效，不需要移植）。
//   - `beatIndex = (int)((currentTrackTime - TimingPoint.Time) / beatLength) - (OmitFirstBarLine ? 1 : 0)`，
//     `currentTrackTime < TimingPoint.Time` 时再 `beatIndex--`（`BeatSyncedContainer.cs:130-134`）——
//     `(int)` 是向零截断，不是向下取整，与负数时间下的取整方向有关，故本模块用 `Math.trunc`
//     不用 `Math.floor`。
//   - `TimeSinceLastBeat = beatLength - ((TimingPoint.Time - currentTrackTime) % beatLength 归一化到正)`
//     （`:135-139`）；`MetronomeBeat` 的 `AllowMistimedEventFiring = false`，只有
//     `Math.Abs(TimeSinceLastBeat) < MISTIMED_ALLOWANCE`（`:49` 恒为 16ms）时才真正触发
//     `OnNewBeat`——这条门槛的实际作用是"seek 跳变导致 beatIndex 跨越一大截"时不补放一串节拍音，
//     只有真正贴着拍点边界的那一帧才响。
//   - `OnNewBeat`："play metronome from one measure before the first object"：
//     `if (BeatSyncSource.Clock.CurrentTime < firstHitTime - timingPoint.BeatLength * timeSignature) return;`
//   - `sample.Frequency.Value = beatIndex % timeSignature == 0 ? 1 : 0.5f;`——小节第一拍（downbeat）
//     原音高，其余拍半音高（低八度）。
//
// 官方 `sample` 是 `PausableSkinnableSound(new SampleInfo("Gameplay/catch-banana"))`——
// **这个采样名指向 `ppy.osu.Game.Resources`，永不可抄**（CLAUDE.md 素材版权判据）；本票的点击音
// 由 `mutedMetronomeClick.ts` 自绘合成，与官方是完全不同的音色，只共享"什么时候响、响多响"两条
// 纯计算规则。
//
// 本模块只算"这一帧是否应该触发一次节拍、触发的是不是 downbeat"，不持有任何定时器/音频状态——
// 调用方（`Gameplay.svelte`）每帧用当前谱面时间调用一次 `advanceMetronome`，`state` 就地更新。

import type { TimingControlPoint } from '../beatmap/controlPoints.ts'

/** `BeatSyncedContainer.MISTIMED_ALLOWANCE`（`:49`）。 */
const MISTIMED_ALLOWANCE_MS = 16

export interface MetronomeState {
  /** 上一次已经触发过节拍的 `(timingPoint.time, beatIndex)` 复合键——只用来判断"这一帧的
   *  beatIndex 是不是一个新拍"，避免同一拍内多帧重复触发。`null` 表示本局还没响过任何一拍。 */
  lastFiredKey: string | null
}

export function createMetronomeState(): MetronomeState {
  return { lastFiredKey: null }
}

export interface MetronomeBeatEvent {
  /** 官方 `sample.Frequency.Value`——1 = downbeat（小节第一拍，原音高），0.5 = 其余拍（低八度）。 */
  pitchMultiplier: 1 | 0.5
}

/** 逐字对应 `BeatSyncedContainer.Update()` 里的 `beatIndex` 计算（见文件头注释出处）。
 *  `timingPoint.beatLength <= 0`（病态谱面数据）时没有意义的节拍可数，返回 0。 */
export function beatIndexAt(timingPoint: TimingControlPoint, timeMs: number): number {
  if (!(timingPoint.beatLength > 0)) return 0
  let beatIndex = Math.trunc((timeMs - timingPoint.time) / timingPoint.beatLength)
  if (timingPoint.omitFirstBarLine) beatIndex -= 1
  if (timeMs < timingPoint.time) beatIndex -= 1
  return beatIndex
}

/** 逐字对应 `TimeSinceLastBeat` 的计算（`BeatSyncedContainer.cs:135-139`）。 */
function timeSinceLastBeatMs(timingPoint: TimingControlPoint, timeMs: number): number {
  const beatLength = timingPoint.beatLength
  let timeUntilNextBeat = (timingPoint.time - timeMs) % beatLength
  if (timeUntilNextBeat <= 0) timeUntilNextBeat += beatLength
  return beatLength - timeUntilNextBeat
}

/**
 * 每帧调用一次。`timingPoint` 是 `timeMs` 生效的那个 `TimingControlPoint`
 * （调用方传 `beatmap.controlPoints.timingPointAt(timeMs)`）；`firstHitTimeMs` 是
 * `beatmap.hitObjects[0].time`（官方 `MetronomeBeat` 构造参数）。
 *
 * 返回这一帧应该触发的节拍事件；同一拍多次调用只触发一次，seek 造成的 beatIndex 大幅跳变
 * （不贴着拍点边界）不触发（`MISTIMED_ALLOWANCE` 门槛，见文件头注释），`state` 就地更新以记住
 * "已经处理过这个 beatIndex"，避免下一帧因 `timeSinceLastBeatMs` 仍然很小而重复触发。
 */
export function advanceMetronome(state: MetronomeState, timingPoint: TimingControlPoint, firstHitTimeMs: number, timeMs: number): MetronomeBeatEvent | null {
  if (!(timingPoint.beatLength > 0)) return null
  const timeSignature = timingPoint.timeSignature > 0 ? timingPoint.timeSignature : 4

  // "从第一个物件前一整小节开始播"——早于这个时刻的任何拍都不触发。
  if (timeMs < firstHitTimeMs - timingPoint.beatLength * timeSignature) return null

  const beatIndex = beatIndexAt(timingPoint, timeMs)
  const key = `${timingPoint.time}:${beatIndex}`
  if (state.lastFiredKey === key) return null
  // seek 之后 beatIndex 可能一次跨越很多拍——只在真正贴着拍点边界（16ms 门槛）的这一帧触发，
  // 但仍然记录这个 key，避免之后每一帧都重新判定同一个"迟到"的 beatIndex。
  state.lastFiredKey = key
  if (Math.abs(timeSinceLastBeatMs(timingPoint, timeMs)) >= MISTIMED_ALLOWANCE_MS) return null

  return { pitchMultiplier: beatIndex % timeSignature === 0 ? 1 : 0.5 }
}
