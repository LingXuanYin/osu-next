// 把 `Beatmap`（08 号票的解析结果）转换成 taiko 难度计算需要的最小物件模型：Hit（含 centre/rim）、
// DrumRoll、Swell。逐字对照 ppy/osu 的
// `osu.Game.Rulesets.Taiko.Beatmaps.TaikoBeatmapConverter`、`osu.Game.Rulesets.Taiko.Objects.
// {Hit,DrumRoll,Swell}`（`git show pinned-b11b274d:<path>` 只读核对）。
//
// **范围边界**：只做原生 taiko 谱面的转换路径（`isForCurrentRuleset == true`）——跨模式转谱
// （osu!/catch/mania → taiko）不做，官方三个 golden 用例（nomod + DT，均为原生 taiko 谱面）不需要它。
// 原生路径下 `shouldConvertSliderToHits` 恒早退 `return false`（滑条恒转成 DrumRoll，从不拆成
// Hit 流），这一步不依赖 1.4 倍率的距离阈值判断，是硬编码分支——见下方 `convertSlider` 注释。
//
// **DrumRoll/Swell 的 Duration 在当前官方算法下不影响星级或 maxCombo**（本票在 taiko/calculator.ts
// 头注释与最终报告里都记录了这条：`grep EndTime`/`grep Duration` 遍历过 Difficulty/Evaluators、
// Preprocessing、Skills 三层，只有 `TaikoLegacyScoreSimulator`——pp 模拟专用、19 号票已裁定不建——
// 引用过 `DrumRoll.EndTime`；`RhythmEvaluator`/`StaminaEvaluator`/`Reading` 对非 Hit 物件只做
// `is not Hit` 的二元判断，从不读它们的时长）。即便如此，这里仍然照官方公式实现 1.4 倍率与
// tick 间隔计算，不是省略——ticket 要求这块"在原生路径上生效"，本文件满足这一点；
// 它对 golden 值不可观测这一发现记在 calculator.ts 与最终报告里，不代表可以不做。

import type { Beatmap, HitObject } from '../../beatmap/types.ts'
import { computeSliderGeometry } from '../../beatmap/sliderPath.ts'
import { DotNetRandom } from '../../mods/dotnetRandom.ts'

/** `TaikoBeatmapConverter.VELOCITY_MULTIPLIER`：官方是 `const float 1.4f`（`TaikoBeatmapConverter.cs:30`），
 *  参与 double 运算时提升成 1.39999997615814…（22c 号票 / D113，与 `src/modes/taiko/convert.ts` 同名常量
 *  同一个修正；本文件的鼓卷时长由 `difficulty/oracle.test.mts` 对照官方 oracle 逐个核对）。 */
export const VELOCITY_MULTIPLIER = Math.fround(1.4)

export interface TaikoHit {
  readonly kind: 'hit'
  readonly hitType: 'centre' | 'rim'
  readonly startTime: number
  readonly endTime: number
}

/** DrumRoll 与 Swell 在难度计算里只需要被识别成"不是 Hit"——见头注释，两者不再进一步区分。 */
export interface TaikoOther {
  readonly kind: 'other'
  readonly startTime: number
  readonly endTime: number
}

export type TaikoObject = TaikoHit | TaikoOther

export interface TaikoBeatmapModel {
  readonly objects: readonly TaikoObject[]
  readonly maxCombo: number
}

/** `Hit.getRimSamples().Any()`：whistle 或 clap 音效判定为 Rim（Kat），否则 Centre（Don）。 */
function resolveHitType(object: Extract<HitObject, { kind: 'circle' }>): 'centre' | 'rim' {
  const isRim = object.samples.some((s) => s.name === 'hitwhistle' || s.name === 'hitclap')
  return isRim ? 'rim' : 'centre'
}

/**
 * `LegacyRulesetExtensions.GetPrecisionAdjustedBeatLength` 的 `"taiko"`/`"mania"` 分支
 * （clamp [10,10000]）——与 osu!/catch 的 [10,1000] 是不同分支，taiko 专属实现，不与
 * `catch/objectModel.ts` 那份共用。
 */
function precisionAdjustedBeatLengthTaiko(sliderVelocityMultiplier: number, beatLength: number): number {
  const sliderVelocityAsBeatLength = -100 / sliderVelocityMultiplier
  const bpmMultiplier = sliderVelocityAsBeatLength < 0 ? Math.min(10000, Math.max(10, Math.fround(-sliderVelocityAsBeatLength))) / 100.0 : 1
  return beatLength * bpmMultiplier
}

/**
 * `TaikoBeatmapConverter.shouldConvertSliderToHits` 里"算出 taikoDuration"的那部分——本仓库原生
 * 路径恒早退 `return false`（见头注释），所以这里只需要产出 Duration，不需要复刻 tickSpacing/
 * osuVelocity 那些只服务于"是否拆成 Hit 流"判断的量。
 */
function drumRollDuration(beatmap: Beatmap, sliderObj: Extract<HitObject, { kind: 'slider' }>): number {
  // 距离取 `.osu` 里写的原始长度（官方 TaikoBeatmapConverter.cs:186，`ExpectedDistance.Value ?? 0`），与
  // src/modes/taiko/convert.ts 的 computeDrumRollTiming 同款；缺省、0、负数在解析层都成了 null，这里取 0。
  const geometry = computeSliderGeometry(sliderObj.controlPoints, sliderObj.expectedDistance)
  const pathDistance = geometry.distance

  // 零长度判断仍按路径长度（调整之后的 Distance），与官方解析层 `createSlider` 的归零一致（ConvertHitObjectParser.cs:491-495）。
  const isZeroLength = Math.abs(pathDistance) < 1e-7
  const repeatCount = isZeroLength ? 0 : Math.max(0, sliderObj.slides - 1)
  const spanCount = repeatCount + 1

  let distance = (sliderObj.expectedDistance ?? 0) * VELOCITY_MULTIPLIER
  distance *= spanCount

  const timingPoint = beatmap.controlPoints.timingPointAt(sliderObj.time)
  const difficultyPoint = beatmap.controlPoints.difficultyPointAt(sliderObj.time)
  const beatLength = precisionAdjustedBeatLengthTaiko(difficultyPoint.sliderVelocity, timingPoint.beatLength)

  const sliderScoringPointDistance = (100 * (beatmap.difficulty.sliderMultiplier * VELOCITY_MULTIPLIER)) / beatmap.difficulty.sliderTickRate
  const taikoVelocity = sliderScoringPointDistance * beatmap.difficulty.sliderTickRate

  return Math.trunc((distance / taikoVelocity) * beatLength)
}

/** 22c 号票：这一步对应官方的**转谱**（`TaikoBeatmapConverter`），必须喂**原谱**（未施加 HR/EZ）——
 *  鼓卷时长读的 `SliderMultiplier` 在官方是转谱时的原值，见 `calculator.ts` 的调用点。 */
export function buildTaikoBeatmapModel(beatmap: Beatmap, randomSeed: number | null = null): TaikoBeatmapModel {
  const objects: TaikoObject[] = []
  let maxCombo = 0
  // 22f：RD（`TaikoModRandom.cs:27-31`，转谱之后的 IApplicableToBeatmap）：对每个顶层 Hit 各抽一次 `Next(2)`，0 咚、1 咔；鼓卷、摇铃不抽。
  // 难度计算只读类型，不读采样，所以不经 `setTaikoHitType`（它会连带改采样，游玩路径的 `applyTaikoRandom` 用它）。
  const rng = randomSeed === null ? null : new DotNetRandom(randomSeed)

  for (const object of beatmap.hitObjects) {
    if (object.kind === 'circle') {
      const hitType = rng === null ? resolveHitType(object) : rng.next(2) === 0 ? 'centre' : 'rim'
      objects.push({ kind: 'hit', hitType, startTime: object.time, endTime: object.time })
      maxCombo += 1
    } else if (object.kind === 'slider') {
      const duration = drumRollDuration(beatmap, object)
      objects.push({ kind: 'other', startTime: object.time, endTime: object.time + duration })
    } else if (object.kind === 'spinner') {
      objects.push({ kind: 'other', startTime: object.time, endTime: object.endTime })
    }
    // maniaHold 不会出现在 taiko 谱面（parser 按 general.mode 分支产出物件类型）。
  }

  return { objects, maxCombo }
}
