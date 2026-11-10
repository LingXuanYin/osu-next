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
import type { SelectedModSettings } from './modSettings.ts'
import { difficultyAdjustSettingsOf } from './modSettingsConsumers.ts'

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
export function catchHardRockOffsetsForMods(mods: readonly string[], settings?: SelectedModSettings): boolean {
  // 22f：DA 的 Spicy Patterns 是同一个开关（`CatchModDifficultyAdjust.cs:85-89`：`catchProcessor.HardRockOffsets = HardRockOffsets.Value`）。
  return mods.includes('HR') || (mods.includes('DA') && difficultyAdjustSettingsOf('catch', settings ?? {}).hardRockOffsets)
}

// 19i 段 A：官方 `float rand`、`float position`、`float amount` 的和、差、比较都是 float 运算（CatchBeatmapProcessor.cs:171-209），
// 逐步 fround；`float rand` 本身是 ≤20 的整数，不需要舍入。
function applyRandomOffset(position: number, maxOffset: number, rng: HardRockRng): number {
  const right = rng.nextBool()
  const rand = Math.min(20, rng.nextRange(0, Math.max(0, maxOffset)))
  if (right) {
    // 官方 :176-179：`if (position + rand <= CatchPlayfield.WIDTH) position += rand; else position -= rand;`
    return Math.fround(position + rand) <= PLAYFIELD_WIDTH ? Math.fround(position + rand) : Math.fround(position - rand)
  }
  // 官方 :184-187：`if (position - rand >= 0) position -= rand; else position += rand;`
  return Math.fround(position - rand) >= 0 ? Math.fround(position - rand) : Math.fround(position + rand)
}

function applyOffset(position: number, amount: number): number {
  // 官方 :198-208：`if (amount > 0) { if (position + amount < WIDTH) position += amount; } else { if (position + amount > 0) position += amount; }`
  if (amount > 0) {
    return Math.fround(position + amount) < PLAYFIELD_WIDTH ? Math.fround(position + amount) : position
  }
  return Math.fround(position + amount) > 0 ? Math.fround(position + amount) : position
}

/**
 * 官方 `hitObject.XOffset = offsetPosition − hitObject.OriginalX`（CatchBeatmapProcessor.cs:148、:156）：XOffset 是 float 字段，
 * 减法结果先舍入；`EffectiveX = Math.Clamp(OriginalX + XOffset, 0, WIDTH)`（CatchHitObject.cs:72）再一次 float 和。
 * 19i 段 A 的搜索（`.tmp/19i/evidence/segA/xoffset-bands.txt`）在 HR 的两条分支（随机、applyOffset）里共约 3.5M 个输入
 * 都没有找到两步结果与 `offsetPosition` 不同的情形（P − O 总是精确），所以这一步在 HR 路径上目前没有可观测的效果；
 * 保留它是为了照官方 float 语义写，不是为了某个用例。
 */
function effectiveXFromOffset(originalX: number, offsetPosition: number): number {
  const xOffset = Math.fround(offsetPosition - originalX)
  return Math.min(PLAYFIELD_WIDTH, Math.max(0, Math.fround(originalX + xOffset)))
}

export interface HardRockOffsetResult {
  /** 这个 Fruit 应该使用的最终 x：官方 `EffectiveX` = clamp(fround(OriginalX + XOffset), 0, 512)（CatchHitObject.cs:72）。所有分支（含早返回）都已夹。 */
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
    // 8c（D387）：早返回也是官方 EffectiveX（XOffset = 0，clamp 到 [0,512]，CatchHitObject.cs:72）；nextState 仍是未夹的 originalX（:127）。
    return { effectiveX: effectiveXFromOffset(originalX, originalX), nextState: { lastPosition: originalX, lastStartTime: startTime } }
  }

  // 官方 :133 `float positionDiff = offsetPosition − lastPosition.Value;`：float 减。
  const positionDiff = Math.fround(originalX - state.lastPosition)
  // 官方 :136 `int timeDiff = (int)(startTime − lastStartTime)`：两个都是 double（:119、:116），先减后截断。
  const timeDiff = Math.trunc(startTime - state.lastStartTime)

  if (timeDiff > 1000) {
    // 8c（D387）：同上，早返回也夹到 EffectiveX（XOffset = 0）；nextState 仍是未夹的 originalX（:140）。
    return { effectiveX: effectiveXFromOffset(originalX, originalX), nextState: { lastPosition: originalX, lastStartTime: startTime } }
  }

  if (positionDiff === 0) {
    const offsetPosition = applyRandomOffset(originalX, timeDiff / 4, rng)
    // 官方在这个分支**不更新** lastPosition/lastStartTime（`applyHardRockOffset` 的 `positionDiff
    // == 0` 分支 `return` 在赋值之前）——照抄这条容易被"看起来该更新"的直觉推翻的细节。
    return { effectiveX: effectiveXFromOffset(originalX, offsetPosition), nextState: state }
  }

  // 官方 `timeDiff / 3` 是 `int / int`（截断除法，`timeDiff` 声明为 `int`），不是 `timeDiff / 4d`
  // 那种显式 double 除法——两处除法精度不同，照抄不要统一成同一种。
  let offsetPosition = originalX
  if (Math.abs(positionDiff) < Math.trunc(timeDiff / 3)) {
    offsetPosition = applyOffset(originalX, positionDiff)
  }

  return { effectiveX: effectiveXFromOffset(originalX, offsetPosition), nextState: { lastPosition: offsetPosition, lastStartTime: startTime } }
}
