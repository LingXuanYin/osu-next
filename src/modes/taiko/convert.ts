// 把 mode-agnostic `Beatmap`（08 号票解析结果）转换成 taiko 自己的游玩物件模型：Hit（咚/咔）、
// DrumRoll（鼓卷，含 tick 序列）、Swell（摇铃）+ 小节线。逐字对照 ppy/osu 的
// `osu.Game.Rulesets.Taiko.Beatmaps.TaikoBeatmapConverter`、`osu.Game.Rulesets.Taiko.Objects.
// {Hit,DrumRoll,DrumRollTick,Swell}`（`git show pinned-b11b274d:<path>` 只读核对）。
//
// 与 `src/difficulty/taiko/objectModel.ts`（12/13 号票，难度计算专用的转换）故意不共享实现：
// 那个模块只需要"是不是 Hit + 起止时间"这一个极简形状喂给技能评估器；这里需要完整的判定/渲染
// 状态（tick 序列、每个 tick 的独立命中窗、摇铃所需次数……），是两个不同的消费者、两份独立实现，
// 但两者引用的官方公式必须保持一致——`VELOCITY_MULTIPLIER`/`precisionAdjustedBeatLengthTaiko`
// 等私有函数在两个文件里各自出现一份，是有意的重复（18 号票范围与 12/13 号票范围互不越界），
// 不是没注意到可以共享。
//
// **本票范围只做原生 taiko 谱面路径**（`isForCurrentRuleset` 恒真）：滑条恒转成鼓卷（不拆成顺劈
// 连打），转盘恒转成摇铃——跨模式转谱（osu!/catch/mania → taiko）不在本票范围。

import type { Beatmap, HitObject, HitSample } from '../../beatmap/types.ts'
import { computeSliderGeometry } from '../../beatmap/sliderPath.ts'

/** `TaikoBeatmapConverter.VELOCITY_MULTIPLIER`：taiko 全局速度倍率，滑条长度/拍长换算处处要用。 */
export const VELOCITY_MULTIPLIER = 1.4

/** `TaikoBeatmapConverter.swell_hit_multiplier`。 */
const SWELL_HIT_MULTIPLIER = 1.65

export type TaikoHitType = 'centre' | 'rim'

export interface TaikoHitDef {
  readonly kind: 'hit'
  readonly time: number
  readonly hitType: TaikoHitType
  readonly isStrong: boolean
  /** 28b 号票：这个 hit 自己的原始采样组——`DrumSampleTriggerSource`/`GetMostValidObject`
   *  按键反馈音要用它推导 `HitObject.CreateHitSampleInfo` 的等价结果（bank/volume 继承）。 */
  readonly samples: readonly HitSample[]
  /** 渲染专用：这个物件所在时刻的滚动速度（osu!px/ms，已含 SliderMultiplier×SV），
   *  判定完全不读这个字段。 */
  readonly scrollPxPerMs: number
}

export interface TaikoDrumRollTickDef {
  readonly time: number
  /** `DrumRollTick.HitWindow = TickSpacing / 2`——单侧半窗，`|timeOffset| <= hitWindowMs` 才算命中。 */
  readonly hitWindowMs: number
}

export interface TaikoDrumRollDef {
  readonly kind: 'drumroll'
  readonly time: number
  readonly endTime: number
  readonly isStrong: boolean
  readonly ticks: readonly TaikoDrumRollTickDef[]
  /** 28b 号票：同 `TaikoHitDef.samples`——鼓卷容器自身的采样组（原始 slider 的 `samples`）。 */
  readonly samples: readonly HitSample[]
  readonly scrollPxPerMs: number
}

export interface TaikoSwellDef {
  readonly kind: 'swell'
  readonly time: number
  readonly endTime: number
  readonly requiredHits: number
  /** 28b 号票：同 `TaikoHitDef.samples`——摇铃容器自身的采样组（原始 spinner 的 `samples`）。 */
  readonly samples: readonly HitSample[]
  readonly scrollPxPerMs: number
}

export type TaikoObjectDef = TaikoHitDef | TaikoDrumRollDef | TaikoSwellDef

export interface TaikoBarLineDef {
  readonly time: number
  readonly major: boolean
  readonly scrollPxPerMs: number
}

export interface ConvertedTaikoBeatmap {
  readonly objects: readonly TaikoObjectDef[]
  /** 纯 Hit（咚/咔圆圈）数量——HP 分母的唯一来源（`TaikoHealthProcessor.applyBeatmapWithDifficulty`
   *  按 `taikoObjectKind==='normal'` 数的那个 hitCount），不含鼓卷/摇铃。 */
  readonly hitNoteCount: number
  readonly barLines: readonly TaikoBarLineDef[]
}

/** `Hit.getRimSamples().Any()`：whistle 或 clap 音效 → Rim（咔），否则 Centre（咚）。 */
function resolveHitType(samples: HitObject['samples']): TaikoHitType {
  const isRim = samples.some((s) => s.name === 'hitwhistle' || s.name === 'hitclap')
  return isRim ? 'rim' : 'centre'
}

/** `TaikoStrongableHitObject`：finish 音效 → 大音符（强击）。 */
function resolveIsStrong(samples: HitObject['samples']): boolean {
  return samples.some((s) => s.name === 'hitfinish')
}

/**
 * `LegacyRulesetExtensions.GetPrecisionAdjustedBeatLength` 的 `"taiko"`/`"mania"` 分支（clamp
 * [10,10000]）——与 osu!/catch 的 [10,1000] 是不同分支。逐字对照 `precisionAdjustedBeatLengthTaiko`
 * 在 `src/difficulty/taiko/objectModel.ts` 的同名私有函数（有意的重复，见文件头）。
 */
function precisionAdjustedBeatLength(sliderVelocityMultiplier: number, beatLength: number): number {
  const sliderVelocityAsBeatLength = -100 / sliderVelocityMultiplier
  const bpmMultiplier = sliderVelocityAsBeatLength < 0 ? Math.min(10000, Math.max(10, Math.fround(-sliderVelocityAsBeatLength))) / 100.0 : 1
  return beatLength * bpmMultiplier
}

/** 当前时刻的滚动速度（osu!px/ms）——纯渲染量，不参与判定。`constantSpeed` 对应 taiko 版
 *  Constant Speed mod（本票不接 mod 系统，形参先留着占位，恒 false）。 */
function scrollPxPerMsAt(beatmap: Beatmap, time: number, constantSpeed: boolean): number {
  if (constantSpeed) {
    const first = beatmap.timingPoints[0]
    const beatLength = first && first.beatLength > 0 ? first.beatLength : 500
    return (beatmap.difficulty.sliderMultiplier * 100) / beatLength
  }
  const timingPoint = beatmap.controlPoints.timingPointAt(time)
  const difficultyPoint = beatmap.controlPoints.difficultyPointAt(time)
  const beatLength = precisionAdjustedBeatLength(difficultyPoint.sliderVelocity, timingPoint.beatLength)
  return (beatmap.difficulty.sliderMultiplier * 100 * difficultyPoint.sliderVelocity) / beatLength
}

/**
 * `TaikoBeatmapConverter.shouldConvertSliderToHits` 计算 `taikoDuration` 的那部分（原生路径恒
 * 早退到"转成鼓卷"分支，所以只需要 Duration，不需要 tickSpacing/osuVelocity 那些只服务于
 * "是否拆成 Hit 流"判断的量）。返回 `{ duration, tickSpacing }`：`tickSpacing` 对应
 * `DrumRoll.ApplyDefaultsToSelf` 里独立算出的 tick 间距（`TickRate = SliderTickRate===3 ? 3 : 4`）。
 */
function computeDrumRollTiming(beatmap: Beatmap, sliderObj: Extract<HitObject, { kind: 'slider' }>): { duration: number; tickSpacing: number } {
  const geometry = computeSliderGeometry(sliderObj.controlPoints, sliderObj.expectedDistance)
  const pathDistance = geometry.distance

  const isZeroLength = Math.abs(pathDistance) < 1e-7
  const repeatCount = isZeroLength ? 0 : Math.max(0, sliderObj.slides - 1)
  const spanCount = repeatCount + 1

  let distance = pathDistance * VELOCITY_MULTIPLIER
  distance *= spanCount

  const timingPoint = beatmap.controlPoints.timingPointAt(sliderObj.time)
  const difficultyPoint = beatmap.controlPoints.difficultyPointAt(sliderObj.time)
  const beatLength = precisionAdjustedBeatLength(difficultyPoint.sliderVelocity, timingPoint.beatLength)

  const sliderScoringPointDistance = (100 * (beatmap.difficulty.sliderMultiplier * VELOCITY_MULTIPLIER)) / beatmap.difficulty.sliderTickRate
  const taikoVelocity = sliderScoringPointDistance * beatmap.difficulty.sliderTickRate
  const duration = Math.trunc((distance / taikoVelocity) * beatLength)

  // `DrumRoll.ApplyDefaultsToSelf`：TickRate 恒为 3 或 4（未经 1.4 倍率调整），tickSpacing 用
  // 该点自己的原始 beatLength（不是上面 precision-adjusted 过的那份，官方两处读的是不同变量）。
  const tickRate = beatmap.difficulty.sliderTickRate === 3 ? 3 : 4
  const tickSpacing = timingPoint.beatLength / tickRate

  return { duration, tickSpacing }
}

/** `RequiredSwellHitsPerSecond` + 转盘时长 → 所需交替次数。 */
function computeRequiredSwellHits(durationMs: number, overallDifficulty: number): number {
  const hitsPerSecond = requiredSwellHitsPerSecond(overallDifficulty)
  return Math.max(1, Math.floor((durationMs / 1000) * hitsPerSecond))
}

function requiredSwellHitsPerSecond(overallDifficulty: number): number {
  // DifficultyRange(OD, 3, 5, 7.5) * 1.65 —— 复用同一份插值外壳（difficultyInterpolation.ts 已被
  // taiko HP 处理器引入到 scoring 层，本模块不重复实现插值算法本身，只喂常数）。
  const min = 3
  const mid = 5
  const max = 7.5
  const value = overallDifficulty > 5 ? mid + (max - mid) * ((overallDifficulty - 5) / 5) : mid + (mid - min) * ((overallDifficulty - 5) / 5)
  return value * SWELL_HIT_MULTIPLIER
}

/**
 * 小节线：逐字对照 `BarLineGenerator.cs` 的公开行为——每个非继承（uninherited）时间点开始一段，
 * `barLength = beatLength * meter`，`major = (段内小节序号 % meter) === 0`，`omitFirstBarLine`
 * 跳过该段第一条但不打乱后续计数。归档已核实与官方一致，这里按同一算法重写（不同的输出形状：
 * 渲染层需要的是 `TaikoBarLineDef`，不是归档的 `pxPerMs` 命名）。
 */
function generateBarLines(beatmap: Beatmap, endTime: number, constantSpeed: boolean): TaikoBarLineDef[] {
  const lines: TaikoBarLineDef[] = []
  const uninherited = beatmap.timingPoints
  for (let i = 0; i < uninherited.length; i++) {
    const tp = uninherited[i]!
    const sectionEnd = i + 1 < uninherited.length ? uninherited[i + 1]!.time : endTime
    const meter = Math.max(1, Math.floor(tp.timeSignature) || 4)
    const barLength = tp.beatLength * meter
    if (barLength <= 0) continue
    let barIndex = 0
    for (let t = tp.time; t < sectionEnd; t += barLength) {
      if (!(barIndex === 0 && tp.omitFirstBarLine)) {
        lines.push({ time: t, major: barIndex % meter === 0, scrollPxPerMs: scrollPxPerMsAt(beatmap, t, constantSpeed) })
      }
      barIndex++
    }
  }
  return lines
}

export function convertTaikoBeatmap(beatmap: Beatmap, options?: { constantSpeed?: boolean }): ConvertedTaikoBeatmap {
  const constantSpeed = options?.constantSpeed ?? false
  const objects: TaikoObjectDef[] = []
  let hitNoteCount = 0
  let maxEndTime = 0

  // 防御性上限（2.1 节末尾）：病态谱面（极端滑条长度/tick 率组合）不应该在转换阶段产生数量级
  // 失控的 tick 序列拖死标签页——与 catch/mania 谱面转换同款的工程纪律，非官方行为的一部分。
  const MAX_TICKS_PER_DRUMROLL = 10_000

  for (const object of beatmap.hitObjects) {
    if (object.kind === 'circle') {
      const hitType = resolveHitType(object.samples)
      const isStrong = resolveIsStrong(object.samples)
      objects.push({ kind: 'hit', time: object.time, hitType, isStrong, samples: object.samples, scrollPxPerMs: scrollPxPerMsAt(beatmap, object.time, constantSpeed) })
      hitNoteCount++
      maxEndTime = Math.max(maxEndTime, object.time)
    } else if (object.kind === 'slider') {
      const { duration, tickSpacing } = computeDrumRollTiming(beatmap, object)
      const endTime = object.time + duration
      const isStrong = resolveIsStrong(object.samples)
      const ticks: TaikoDrumRollTickDef[] = []
      if (tickSpacing > 0) {
        const hitWindowMs = tickSpacing / 2
        let guard = 0
        for (let t = object.time; t < endTime + tickSpacing / 2 && guard < MAX_TICKS_PER_DRUMROLL; t += tickSpacing, guard++) {
          ticks.push({ time: t, hitWindowMs })
        }
      }
      objects.push({ kind: 'drumroll', time: object.time, endTime, isStrong, ticks, samples: object.samples, scrollPxPerMs: scrollPxPerMsAt(beatmap, object.time, constantSpeed) })
      maxEndTime = Math.max(maxEndTime, endTime)
    } else if (object.kind === 'spinner') {
      const durationMs = object.endTime - object.time
      const requiredHits = computeRequiredSwellHits(durationMs, beatmap.difficulty.overallDifficulty)
      objects.push({ kind: 'swell', time: object.time, endTime: object.endTime, requiredHits, samples: object.samples, scrollPxPerMs: scrollPxPerMsAt(beatmap, object.time, constantSpeed) })
      maxEndTime = Math.max(maxEndTime, object.endTime)
    }
    // maniaHold 不会出现在 taiko 谱面（parser 按 general.mode 分支产出物件类型）。
  }

  const barLines = generateBarLines(beatmap, maxEndTime, constantSpeed)

  return { objects, hitNoteCount, barLines }
}
