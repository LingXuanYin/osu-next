// catch 的 HR 位置扰动（`CatchBeatmapProcessor.ApplyPositionOffsets`/`applyHardRockOffset`）——
// 纯算法移植。**22b 号票更正**：`src/modes/catch/convert.ts` 已经消费本文件的
// `applyHardRockOffset`（与 tinyDroplet/banana 共用同一个 `LegacyRandom` 实例、按声明顺序交织
// 消费随机数，见该文件 `CatchConvertOptions.hardRockOffsets` 文档），22b 号票之前唯一缺的是
// `CatchRuleset.loadBeatmap` 调用 `convertBeatmapToCatchObjects` 时没有传
// `{ hardRockOffsets: mods.includes('HR') }`，本票已把这一处接上——本文件与 `convert.ts` 的算法
// 分层现状：①本文件只提供不依赖具体 rng 实现的纯函数（接受满足 `HardRockRng` 的对象）；
// ②`convert.ts` 用真实 `LegacyRandom` 调用它。
//
// 出处：`osu.Game.Rulesets.Catch/Beatmaps/CatchBeatmapProcessor.cs`
// `ApplyPositionOffsets`/`applyHardRockOffset`/`applyRandomOffset`/`applyOffset`
// （`git show pinned-b11b274d:<path>` 逐字核对）。

import { PLAYFIELD_WIDTH } from '../modes/catch/geometry.ts'

/** `applyHardRockOffset`/`applyRandomOffset` 消费的两个官方 RNG 方法。真实实现见
 *  `src/modes/catch/legacyRandom.ts`——该文件目前**没有** `nextBool()`（官方 `LegacyRandom.
 *  NextBool()` 是一个 32 次调用缓存一次 `NextUInt()` 的位缓冲区，与 `nextRange` 依赖的
 *  `NextDouble()` 是两条独立状态；见报告里给 `legacyRandom.ts` 的确切追加代码）。 */
export interface HardRockRng {
  nextBool(): boolean
  /** 官方 `Next(double lowerBound, double upperBound)`，等价本仓库已有的 `LegacyRandom.
   *  nextRange`——两者公式完全相同（`trunc(lower + NextDouble()*(upper-lower))`），
   *  直接复用即可，不需要在 `HardRockRng` 里重新定义语义。 */
  nextRange(lowerBound: number, upperBound: number): number
}

export interface HardRockOffsetState {
  readonly lastPosition: number | null
  readonly lastStartTime: number
}

export const INITIAL_HARD_ROCK_OFFSET_STATE: HardRockOffsetState = { lastPosition: null, lastStartTime: 0 }

/**
 * 22c 号票：`CatchModHardRock` 是 `IApplicableToBeatmapProcessor`，唯一的效果是把
 * `CatchBeatmapProcessor.HardRockOffsets` 置 true（`osu.Game.Rulesets.Catch/Mods/CatchModHardRock.cs:13-16`；
 * 官方在 `WorkingBeatmap.cs:321-324` 的 processor 那一步施加，偏移本身在 `PostProcess` 里算，
 * `CatchBeatmapProcessor.cs:41-45,62-77`）。游玩（`CatchRuleset.loadBeatmap`）与难度计算
 * （`src/difficulty/catch/calculator.ts`）共用这一处判定。
 */
export function catchHardRockOffsetsForMods(mods: readonly string[]): boolean {
  return mods.includes('HR')
}

function applyRandomOffset(position: number, maxOffset: number, rng: HardRockRng): number {
  const right = rng.nextBool()
  const rand = Math.min(20, rng.nextRange(0, Math.max(0, maxOffset)))
  if (right) {
    return position + rand <= PLAYFIELD_WIDTH ? position + rand : position - rand
  }
  return position - rand >= 0 ? position - rand : position + rand
}

function applyOffset(position: number, amount: number): number {
  if (amount > 0) {
    return position + amount < PLAYFIELD_WIDTH ? position + amount : position
  }
  return position + amount > 0 ? position + amount : position
}

export interface HardRockOffsetResult {
  /** 这个 Fruit 应该使用的最终 x（`EffectiveX`，即 `OriginalX + XOffset`）。 */
  readonly effectiveX: number
  readonly nextState: HardRockOffsetState
}

/**
 * `CatchBeatmapProcessor.applyHardRockOffset` 逐字移植。只处理 Fruit（`circle`-kind 物件）；
 * JuiceStream/BananaShower 对 `lastPosition`/`lastStartTime` 的更新规则不同（JuiceStream 用
 * "最后一个原始控制点"而不是 `applyHardRockOffset`，BananaShower 完全不touch），调用方（未来
 * 接进 `convert.ts` 的那一层）负责在正确的物件类型上调用正确的状态更新，本函数只覆盖 Fruit 分支。
 */
export function applyHardRockOffset(originalX: number, startTime: number, state: HardRockOffsetState, rng: HardRockRng): HardRockOffsetResult {
  if (state.lastPosition === null || state.lastPosition === 0) {
    return { effectiveX: originalX, nextState: { lastPosition: originalX, lastStartTime: startTime } }
  }

  const positionDiff = originalX - state.lastPosition
  const timeDiff = Math.trunc(startTime) - Math.trunc(state.lastStartTime)

  if (timeDiff > 1000) {
    return { effectiveX: originalX, nextState: { lastPosition: originalX, lastStartTime: startTime } }
  }

  if (positionDiff === 0) {
    const offsetPosition = applyRandomOffset(originalX, timeDiff / 4, rng)
    // 官方在这个分支**不更新** lastPosition/lastStartTime（`applyHardRockOffset` 的 `positionDiff
    // == 0` 分支 `return` 在赋值之前）——照抄这条容易被"看起来该更新"的直觉推翻的细节。
    return { effectiveX: offsetPosition, nextState: state }
  }

  // 官方 `timeDiff / 3` 是 `int / int`（截断除法，`timeDiff` 声明为 `int`），不是 `timeDiff / 4d`
  // 那种显式 double 除法——两处除法精度不同，照抄不要统一成同一种。
  let offsetPosition = originalX
  if (Math.abs(positionDiff) < Math.trunc(timeDiff / 3)) {
    offsetPosition = applyOffset(originalX, positionDiff)
  }

  return { effectiveX: offsetPosition, nextState: { lastPosition: offsetPosition, lastStartTime: startTime } }
}
