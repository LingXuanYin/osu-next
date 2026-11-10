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
//
// **22c 号票：转谱读原谱，转谱之后读改后难度**（D111）。官方先转谱、后施加 HR/EZ
// （`osu.Game/Beatmaps/WorkingBeatmap.cs:298,308-313`），所以本文件每个难度读数按它在官方流程里的位置
// 取两份难度之一：
//   - **转谱**（`TaikoBeatmapConverter`，读原谱）：鼓卷时长（`:185-205` 的 `SliderMultiplier`/
//     `SliderTickRate`）、swell 所需击打数（`:149-156` 的 `OverallDifficulty`）→ `rawDifficulty`；
//   - **ApplyDefaults 之后**（读改后难度）：鼓卷 tick 间距（`DrumRoll.cs:57-59` 的 `SliderTickRate`）、
//     滚动速度（`DrawableScrollingRuleset.cs:117,144,161` 读可玩谱面的 `SliderMultiplier`）→
//     `beatmap.difficulty`（调用方传入的已烤 HR/EZ 的谱面）。
// 调用方（`TaikoRuleset.loadBeatmap`）把 `LoadBeatmapOptions.rawDifficulty` 原样转进来；省略时两份相同
// （nomod，或调用方手里只有原谱）。

import type { Beatmap, DifficultySection, HitObject, HitSample } from '../../beatmap/types.ts'
import { computeSliderGeometry } from '../../beatmap/sliderPath.ts'
import { getLastObjectTime } from '../../beatmap/parser.ts'
import { mostCommonBeatLengthOf } from '../../beatmap/mostCommonBeatLength.ts'

/** `TaikoBeatmapConverter.VELOCITY_MULTIPLIER`：taiko 全局速度倍率，滑条长度/拍长换算处处要用。
 *  22c 号票（D113）：官方声明是 `public const float VELOCITY_MULTIPLIER = 1.4f`
 *  （`TaikoBeatmapConverter.cs:30`），参与的两处运算（`distance *= VELOCITY_MULTIPLIER`、
 *  `SliderMultiplier * VELOCITY_MULTIPLIER`，`:189,201`）都是 double × float → 提升成 double
 *  1.39999997615814…，不是 double 字面量 1.4。用 1.4 时原生 `diffcalc-test` 的 30 个鼓卷各长 1 ms
 *  （oracle `src/difficulty/fixtures/oracle/playable-taiko.json`）。 */
export const VELOCITY_MULTIPLIER = Math.fround(1.4)

/**
 * 18h（D258）：本仓滚速标度里，官方 `Multiplier = 1` 对应的 `scrollPxPerMs`。
 *
 * 官方 `Multiplier_i = Velocity × ScrollSpeed × BaseBeatLength / BeatLength`（`osu.Game/Rulesets/Timing/MultiplierControlPoint.cs:24`），
 * taiko 的 `BaseBeatLength` 取默认 1000（`MultiplierControlPoint.cs:30` ← `TimingControlPoint.cs:60`；taiko 不覆写 `RelativeScaleBeatLengths`，`DrawableScrollingRuleset.cs:80`）。
 * 本仓 `scrollPxPerMsAt` 写的是 `SM × 100 × SV / BeatLength`（100 是本仓的标度），所以 `Multiplier_i = scrollPxPerMs_i × 1000 / 100 = scrollPxPerMs_i × 10`，
 * 反过来 `Multiplier = 1` ⇔ `scrollPxPerMs = 100 / 1000 = 0.1`。
 *
 * 渲染器的屏上标度、preempt、出场余量、Single Tap 的在场判断都用这一个常数当基准，**不取第一个物件的滚速**（D258 之前的做法：
 * 所有物件的屏上速度与 preempt 都按第一个物件的 Multiplier 归一化，常见谱面慢约 4 倍）。
 * 官方 `Multiplier` 的本仓对应值 = `scrollPxPerMs / TAIKO_BASE_SCROLL_PX_PER_MS`（= `scrollPxPerMs × 10`）。
 */
export const TAIKO_BASE_SCROLL_PX_PER_MS = 100 / 1000

/** `TaikoBeatmapConverter.swell_hit_multiplier`：官方同样是 `private const float swell_hit_multiplier = 1.65f`
 *  （`:36`），与 `DifficultyRange` 的 double 结果相乘时提升成 double（22c 号票与 D113 同类的修正；
 *  oracle 夹具在 1.65 与 float 1.65 下给出相同的所需击打数，这里按官方声明取值）。 */
const SWELL_HIT_MULTIPLIER = Math.fround(1.65)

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

/**
 * 22k：taiko 的 Constant Speed（`TaikoModConstantSpeed.cs:23-27`：`VisualisationMethod = Constant`）下，全谱统一的滚速。
 * 官方 `ConstantScrollAlgorithm` 的位置只看时间差（`ConstantScrollAlgorithm.cs:19-20`），所以它自己等于「60 BPM」那么慢；
 * `DrawableTaikoRuleset.ComputeTimeRange` 把时间范围除以 `BeatmapInfo.BPM × SliderMultiplier / 60`（`:85-93`）补回期望的默认速度。
 * `BPM = 60000 / 最常见拍长`，取的是**未改**的谱面（`BeatmapInfoExtensions.cs:21`，解码时算一次，`WorkingBeatmapCache.cs:184`）——
 * 最常见拍长按原谱难度算滑条时长，所以 `conversionDifficulty` 是原谱的；`SliderMultiplier` 取可玩谱面的（`Beatmap.Difficulty`，HR/EZ 之后）。
 * 屏上速度 ∝ `SM × BPM / 60 = SM × 1000 / 最常见拍长`，换成本仓标度（`TAIKO_BASE_SCROLL_PX_PER_MS` = 0.1 ⇔ 官方 Multiplier 1，
 * 即乘 0.1）是 `SM × 100 / 最常见拍长`。此前取第一个时间点的拍长（官方不是）。
 */
function constantSpeedPxPerMs(beatmap: Beatmap, conversionDifficulty: DifficultySection): number {
  const lastObjectTime = beatmap.hitObjects.length > 0 ? getLastObjectTime({ ...beatmap, difficulty: conversionDifficulty }) : null
  return (beatmap.difficulty.sliderMultiplier * 100) / mostCommonBeatLengthOf(beatmap.controlPoints.timingPoints, lastObjectTime)
}

/** 当前时刻的滚动速度（osu!px/ms）——纯渲染量，不参与判定。`constantPxPerMs` 非 null 时是 Constant Speed mod 的统一滚速（22k）。
 *
 *  18f 号票（D242）：对 SV 线性，拍长用时间点的原值。原值是 `SM × 100 × sv² / beatLength`（拍长先经
 *  `precisionAdjustedBeatLength` 拉成 `beatLength / sv`，再乘一次 sv），SV 0.5 的滚速只有 SV 1 的 1/4。
 *  这个平方律只在 sv ∈ [0.01, 10] 内成立：越界时 `precisionAdjustedBeatLength` 的 `[10, 10000]` 夹紧另行作用，旧式在两端
 *  既不是平方律也不是官方的夹紧（SV 20 旧值 56、官方 2.8）。
 *  官方：屏上位置 = `(time − currentTime) / timeRange × Multiplier × scrollLength`（`OverlappingScrollAlgorithm.cs:36-37`），
 *  `Multiplier = Velocity × EffectPoint.ScrollSpeed × BaseBeatLength / TimingPoint.BeatLength`（`MultiplierControlPoint.cs:24`），
 *  `Velocity = SliderMultiplier`，taiko 的 `BaseBeatLength` 是默认 1000（`DrawableScrollingRuleset.cs:109,145`；只有 mania 覆写
 *  `RelativeScaleBeatLengths`，taiko 不开）。taiko 的 `ScrollSpeed` = 绿线的 speedMultiplier（`LegacyBeatmapDecoder.cs:493,558`）。
 *  新值 `SM × 100 × EffectPoint.ScrollSpeed / beatLength`（effect 点的值在解析器写入处已夹到 [0.01, 10]）：对 sv 线性，`beatLength` 用原值。
 *  常数 100 沿用本仓既有标度（与 `constantSpeedPxPerMs` 一致）；官方的 `BaseBeatLength = 1000` 只差一个常数 10。
 *  18h（D258）：渲染读的是绝对标度——屏上速度 = `scrollPxPerMs / TAIKO_BASE_SCROLL_PX_PER_MS` × 轨道宽 / timeRange（`TaikoPlayfieldRenderer.render` 的
 *  `screenPxPerOsuPxMs`），preempt 与出场余量同理（`taikoPreempt.ts`）。绝对标度因此进入屏上位置，改它就改了速度。D258 之前渲染器按第一个物件归一化、只读比值，已废止。
 *  判定本身不读滚速。SV 1 的物件（绝大多数）新旧两式逐位相同：`precisionAdjustedBeatLength(1, bl) === bl`。 */
function scrollPxPerMsAt(beatmap: Beatmap, time: number, constantPxPerMs: number | null): number {
  if (constantPxPerMs !== null) return constantPxPerMs
  const timingPoint = beatmap.controlPoints.timingPointAt(time)
  // 读 effect 点（官方 `MultiplierControlPoint.cs:24` 的 `EffectPoint.ScrollSpeed`，写入处已夹到 [0.01, 10]）。
  // 18f 号票时读的是 difficulty 点的 SV 并在此夹紧；20d 把出处改成与官方同源，夹紧移到解析器。
  const scrollSpeed = beatmap.controlPoints.effectPointAt(time).scrollSpeed
  return (beatmap.difficulty.sliderMultiplier * 100 * scrollSpeed) / timingPoint.beatLength
}

/**
 * `TaikoBeatmapConverter.shouldConvertSliderToHits` 计算 `taikoDuration` 的那部分（原生路径恒
 * 早退到"转成鼓卷"分支，所以只需要 Duration，不需要 tickSpacing/osuVelocity 那些只服务于
 * "是否拆成 Hit 流"判断的量）。返回 `{ duration, tickSpacing }`：`tickSpacing` 对应
 * `DrumRoll.ApplyDefaultsToSelf` 里独立算出的 tick 间距（`TickRate = SliderTickRate===3 ? 3 : 4`）。
 *
 * 22c 号票：两者在官方流程里处在不同阶段——时长是转谱时算的（读 `conversionDifficulty` = 原谱），
 * tick 间距是 ApplyDefaults 时算的（读 `playableDifficulty` = 改后难度），见文件头注释。
 */
function computeDrumRollTiming(
  beatmap: Beatmap,
  sliderObj: Extract<HitObject, { kind: 'slider' }>,
  conversionDifficulty: DifficultySection,
  playableDifficulty: DifficultySection,
): { duration: number; tickSpacing: number } {
  // 距离取 `.osu` 里写的原始长度，不取算出的路径长度：官方 `TaikoBeatmapConverter.shouldConvertSliderToHits`
  // 的 `double distance = pathData.Path.ExpectedDistance.Value ?? 0`（TaikoBeatmapConverter.cs:186）。
  // 缺省、0、负数在解析层都成了 null（parser.ts 与 ConvertHitObjectParser.cs:95-100），这里取 0。
  const geometry = computeSliderGeometry(sliderObj.controlPoints, sliderObj.expectedDistance)
  const pathDistance = geometry.distance

  // 零长度判断仍按路径长度（调整之后的 Distance）：官方在解析层 `createSlider` 按 `path.Distance`
  // 把来回次数归零（ConvertHitObjectParser.cs:491-495），与这里的 `isZeroLength` 等价。
  const isZeroLength = Math.abs(pathDistance) < 1e-7
  const repeatCount = isZeroLength ? 0 : Math.max(0, sliderObj.slides - 1)
  const spanCount = repeatCount + 1

  let distance = (sliderObj.expectedDistance ?? 0) * VELOCITY_MULTIPLIER
  distance *= spanCount

  const timingPoint = beatmap.controlPoints.timingPointAt(sliderObj.time)
  const difficultyPoint = beatmap.controlPoints.difficultyPointAt(sliderObj.time)
  const beatLength = precisionAdjustedBeatLength(difficultyPoint.sliderVelocity, timingPoint.beatLength)

  const sliderScoringPointDistance = (100 * (conversionDifficulty.sliderMultiplier * VELOCITY_MULTIPLIER)) / conversionDifficulty.sliderTickRate
  const taikoVelocity = sliderScoringPointDistance * conversionDifficulty.sliderTickRate
  const duration = Math.trunc((distance / taikoVelocity) * beatLength)

  // `DrumRoll.ApplyDefaultsToSelf`：TickRate 恒为 3 或 4（未经 1.4 倍率调整），tickSpacing 用
  // 该点自己的原始 beatLength（不是上面 precision-adjusted 过的那份，官方两处读的是不同变量）。
  const tickRate = playableDifficulty.sliderTickRate === 3 ? 3 : 4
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
function generateBarLines(beatmap: Beatmap, endTime: number, constantPxPerMs: number | null): TaikoBarLineDef[] {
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
        lines.push({ time: t, major: barIndex % meter === 0, scrollPxPerMs: scrollPxPerMsAt(beatmap, t, constantPxPerMs) })
      }
      barIndex++
    }
  }
  return lines
}

export interface ConvertTaikoOptions {
  /** 22k：Constant Speed mod 开着。所有物件与小节线的滚速取同一个值，见 `constantSpeedPxPerMs`。 */
  readonly constantSpeed?: boolean
  /** 22c 号票：转谱阶段读的**原谱**难度（未烤 HR/EZ，即 `LoadBeatmapOptions.rawDifficulty`）。
   *  省略时取 `beatmap.difficulty`。`beatmap` 本身是可玩谱面（已烤 HR/EZ），转谱之后的读数用它。 */
  readonly rawDifficulty?: DifficultySection
}

export function convertTaikoBeatmap(beatmap: Beatmap, options?: ConvertTaikoOptions): ConvertedTaikoBeatmap {
  const conversionDifficulty = options?.rawDifficulty ?? beatmap.difficulty
  const constantSpeed = options?.constantSpeed ? constantSpeedPxPerMs(beatmap, conversionDifficulty) : null
  const playableDifficulty = beatmap.difficulty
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
      const { duration, tickSpacing } = computeDrumRollTiming(beatmap, object, conversionDifficulty, playableDifficulty)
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
      // 22c 号票：`RequiredHits` 只在转谱时设置（`TaikoBeatmapConverter.cs:149-156`、`Swell.cs:25`）——读原谱 OD。
      const requiredHits = computeRequiredSwellHits(durationMs, conversionDifficulty.overallDifficulty)
      objects.push({ kind: 'swell', time: object.time, endTime: object.endTime, requiredHits, samples: object.samples, scrollPxPerMs: scrollPxPerMsAt(beatmap, object.time, constantSpeed) })
      maxEndTime = Math.max(maxEndTime, object.endTime)
    }
    // maniaHold 不会出现在 taiko 谱面（parser 按 general.mode 分支产出物件类型）。
  }

  const barLines = generateBarLines(beatmap, maxEndTime, constantSpeed)

  return { objects, hitNoteCount, barLines }
}
