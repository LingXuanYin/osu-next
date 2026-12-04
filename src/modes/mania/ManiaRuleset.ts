// mania 的判定核心：纯逻辑，不 import pixi/DOM（对齐 `OsuRuleset.ts` 头注释同一条不变量，
// `npm run test:unit` 要在 Node 里直接加载它）。渲染是另一个模块
// （`ManiaPlayfieldRenderer.ts`）的职责，两者只通过 `columnObjects`/`ManiaColumnLayout` 这类
// 只读快照打交道；**渲染需要的绿线 SV/滚动位置完全不经过本文件**——`ManiaPlayfieldRenderer` 直接
// 从 `beatmap` 里自己重新构造 `scrollAlgorithm.ts` 的定位器，本文件从未 import
// `scrollAlgorithm.ts`。这是 20 号票"绿线 SV 只影响音符画在哪、何时生成，绝不参与判定时刻"
// 这条不变量的架构落点——不是约定，是两个模块之间根本没有那条依赖边。
//
// 判定语义逐字对照官方三处源码（`git show pinned-b11b274d:<path>` 只读核对）：
//   - `osu.Game.Rulesets.Mania/Objects/Drawables/{DrawableNote,DrawableHoldNoteHead,
//     DrawableHoldNoteTail,DrawableHoldNoteBody,DrawableHoldNote}.cs`
//   - `osu.Game.Rulesets.Mania/UI/OrderedHitPolicy.cs`（note lock，本模式退化成"每列独立"，
//     见下方"范围缩减"）
//   - `osu.Game.Rulesets.Mania/Judgements/{ManiaJudgement,HoldNoteBodyJudgement}.cs`
//
// AR 无关：mania 没有 approach rate 概念，判定窗口只由 OD 决定（`hitWindows.ts`），
// 音符提前多久出现在屏幕上纯粹是渲染层的滚动速度设置，本文件因此不读任何 AR 类字段
// （起播时刻不归 ruleset 管，见 `src/modes/shared/gameplayStartTime.ts`；20 号票"已经害过人的三个陷阱"里 `DifficultyRange` 参数顺序那条对 mania 判定窗
// 仍然适用，但 preempt/AR 那条对 mania 完全不适用）。
//
// **有意的范围缩减**（未做的部分，供后续票或复核参考）：
//   - **note lock 按列独立，按下的分配照官方 `OrderedHitPolicy`**（20f 号票）。官方 `Column.cs:173` 给每个
//     物件挂 `CheckHittable = IsHittable`（下一个存活物件已经开始，这个物件就不可击）；按下的先后照输入队列
//     （早的物件先收到，`KeyBindingContainer.cs:62-72`、`HitObjectContainer.cs:179-187`），第一个收下的为止。
//     本实现：`handlePress` 从本列游标起逐个问，不可击或判不了（`resultForMania` 为 None）就交给后面的；续按长条
//     也过可击检查。命中（`Column.cs:178` 的 `result.IsHit`，含头与尾的命中）之后，`forceMissBefore` 把结束时刻早于
//     它起点、还没判的物件强制判 Miss；长条依次为长条本身 IgnoreMiss、头 Miss、尾 Miss、身体 ComboBreak
//     （`DrawableHoldNote.cs:296-302`）。规则表与出处见 20f 票面与报告。
//   - **续按长条（头已判、尾未判）照官方 `OnPressed`**（`DrawableHoldNote.cs:316-327`，20f 修复轮）：先过可击检查（`:316`）；
//     按下时刻已过尾的起点、且超出尾的 Meh 窗（`CanBeHit`，用原始偏移，不除宽容系数）的，不续按，按下交给后面的物件（`:322-323`）；
//     否则续按（置按住、记 `holdInputLog`），然后按下照样交给后面的物件，不就此停下（`:327`，`Head.UpdateResult()` 对已判的头返回假）。
//   - **头的下界不写代码**（官方 `beginHoldAt` 的 `-Head.HitWindows.WindowFor(Miss)`，`:330-336`）：头已判时，按下时刻不会早于头的判定时刻——
//     被动判定发生在头的 Meh 窗关闭之后，主动判定的头的时刻不早于它的 Miss 窗下界，之后的按下都更晚。所以下界自动满足，
//     "头未命中（已判 Miss）之后仍可重新按住去博尾"与官方一致。
//   - **判定落定之后结束按住**（`DrawableHoldNote.cs:292`、`:301`，`ReportHoldState(false)`）：长条本身的判定落定（被动到期、强制 miss、
//     松手判尾）时，`applyHoldJudgement` 里置 `isHolding` 为假，并记进 `holdInputLog`，倒回时由 `seekTo` 的推导复原。
//   - **长条的身体与长条本身各发一次判定**：身体尾命中时发 `IgnoreHit`（尾失误时仍是原有的 `ComboBreak`），
//     长条本身尾命中发 `IgnoreHit`、否则 `IgnoreMiss`；这些判定都是 `hasHitWindows:false`，与尾判定同一真实时刻，
//     进判定栈。理由：结算页的「判定次数 x / y」是 `scoreResultCounts`/`maximumResultCounts` 之和（46e 票面裁定 11），
//     每个长条的四次判定（头、尾、身体、长条本身）都要计数，通过且全判完的局才会 x = y。`IgnoreHit`/`IgnoreMiss`
//     对分数、连击、HP 都是数值上的 no-op（`isScorable`/`affectsCombo` 都为假，`ManiaHealthProcessor` 的表里是 0），
//     只进计数。三次判定的先后照官方 `DrawableHoldNote.cs`，两条路径不同，见 `judgeTailAndBody`。HP 的判定模拟也收这两条
//     （`maxHits` 要等于实际判定数）；拟合的顶层物件另由 `buildLegacyDrainObjects` 照官方构造（一个长条一个），见 `buildDescriptors`。

import type { Beatmap, HitSample } from '../../beatmap/types.ts'
import { createMostValidObjectState, resetMostValidObjectState, resolveMostValidPiece, type MostValidObjectState, type MostValidPieceCandidate } from '../../audio/mostValidObject.ts'
import { effectiveTotalColumnsFromCircleSize, totalColumnsFromCircleSize, maniaStageSplit, type ManiaStageSplit } from './columns.ts'
import { toColumnObjects, type ColumnObject } from './columnObjects.ts'
import { applyManiaColumnMods } from './columnTransforms.ts'
import { randomSeedOf } from '../../mods/modSettingsConsumers.ts'
import { applyManiaConversionMods, toPlayableHitObjects } from './holdConversionMods.ts'
import { odToManiaHitWindows, resultForMania, canBeHitMania, type ManiaHitWindowsMs } from './hitWindows.ts'
import { HitResult, defaultMinResultFor, isHit } from '../../scoring/hitResult.ts'
import { attachFailMods } from '../../mods/failMods.ts'
import { modsWithSettings } from '../../mods/modSettings.ts'
import { ManiaScoreProcessor } from '../../scoring/scoreProcessor.ts'
import { ManiaHealthProcessor, type LegacyDrainObject } from '../../scoring/healthProcessor.ts'
import { PassiveJudgementBatch } from '../../scoring/healthProcessor.ts'
import { createJudgementResult, judgementProcessedTimeMs, type JudgementDescriptor, type JudgementResult } from '../../scoring/judgementResult.ts'
import type { LoadBeatmapOptions, HitSamplePlayback, ModeRuleset, ModeRulesetScoreState, RulesetInputListener, RulesetSoundListener } from '../types.ts'
import { deriveSlidingSamples } from '../hitSampleDerive.ts'

/** 滑行音的声像位置：官方滑行音不设 `Balance`，居中（`panFor(0.5)` = 0）。见 `ManiaRuleset.emitSlidingLoops`。 */
const SLIDING_LOOP_POSITION = 0.5
import { ManiaScoreMultiplierCalculator } from '../../scoring/modScoreMultiplier.ts'
import { maniaHitWindowDifficultyMultiplierForMods, maniaHitWindowSpeedMultiplierForMods } from '../../mods/applyModsToBeatmap.ts'
import { JudgementStack, type JudgementStackEntry } from '../judgementStack.ts'
import {
  createAdaptiveSpeedState,
  getRelativeRateChange,
  pushHitResult,
  revertHitResult,
  stepFrame,
  computePrecedingEndTimes,
  type AdaptiveSpeedState,
} from '../../mods/adaptiveSpeedRate.ts'

/** 长条尾判定窗口的宽容倍率——官方 `TailNote.RELEASE_WINDOW_LENIENCE`。 */
const RELEASE_WINDOW_LENIENCE = 1.5

export interface ManiaTapState {
  readonly kind: 'tap'
  readonly column: number
  readonly time: number
  readonly index: number
  judged: boolean
  result: HitResult | null
  /**
   * 77：这次判定的时刻（游玩时刻，毫秒），未判为 `null`——官方 `Result.TimeAbsolute`（`JudgementResult.cs:55`）：输入或被动判定那一帧的时刻，
   * 钳到「物件时刻 + 这次判定的上限（Miss 窗）」。判定之后的淡出从它起算（`maniaHitState.ts`，官方 `HitStateUpdateTime`，`DrawableHitObject.cs:688`）。
   * 渲染器只读；只有 `judgeTap` 写，同一次判定的撤销闭包里清回 `null`。不等于判定栈的 `judgedAtMs`（那个经过单调化）。
   */
  resultTimeMs: number | null
  /** 28b 号票：这个物件自己的原始采样组——`GameplaySampleTriggerSource.Play()` 按键反馈音要用它
   *  （`osu.Game.Rulesets.Mania/UI/Column.cs:192`，与判定结果无关地读"当前最合适物件"）。 */
  readonly samples: readonly HitSample[]
}

export interface ManiaHoldState {
  readonly kind: 'hold'
  readonly column: number
  readonly headTime: number
  readonly tailTime: number
  readonly index: number
  headJudged: boolean
  headResult: HitResult | null
  tailJudged: boolean
  tailResult: HitResult | null
  /** 身体是否已判（至多一次：`IgnoreHit` 或 `ComboBreak`，见 `applyBodyJudgement`）；撤销由身体判定自己的 undo 复原。 */
  bodyJudged: boolean
  /** 是否发生过至少一次"提前松手"——决定尾判定是否要封顶到 Meh（官方 `GetCappedResult`）。 */
  bodyBroken: boolean
  /** 供渲染层读取的可视状态：这一列此刻是否处于"正在按住"。 */
  isHolding: boolean
  /**
   * 48h：开始时刻（`headTime`）之后第一次结束按住的时刻（松手，或判定落定时结束按住）；没有为 `null`。
   * 官方 `HoldNoteJudgementResult.DroppedHoldAfter(StartTime)`（`HoldNoteJudgementResult.cs:30-39`）为真的那一刻：开始之前的松手不算，
   * 之后再按住也不撤销。渲染器据它把长条头从判定线放开（`holdNoteSpan.ts`，`DrawableHoldNote.cs:263`）。倒回由 `seekTo` 按 `holdInputLog` 重新推导。
   */
  droppedHoldAtMs: number | null
  /**
   * 77：长条本身得到结果的时刻（游玩时刻，毫秒），未得到为 `null`——官方长条自己的 `Result.TimeAbsolute`（尾判定落定那一刻，或被强制 Miss 的那一刻；
   * 上限取尾的，`HoldNote.cs:94`）。整条（头、头帽、身、尾、尾灯、按住高光）判定之后的淡出从它起算，命中与否看 `tailResult`。
   * 渲染器只读；只有 `applyHoldJudgement` 写，同一次判定的撤销闭包里清回 `null`。
   */
  resultTimeMs: number | null
  /**
   * 81：官方 `DrawableHoldNote.MissingStartTime` 的三个来源（`DrawableHoldNote.cs:222-230`），各记那次判定的处理时刻（官方 `Result.TimeAbsolute`，`JudgementResult.cs:55`，
   * 游玩时刻毫秒），没发生为 `null`：头判为非命中（Miss）/ 身体判为 ComboBreak（提前松手、尾漏、被强制 Miss）/ 尾判为非命中（Miss）。
   * 合起来由 `holdMissingStartMs` 取最小。旧版皮肤的头、身、尾三件从这一刻起 60 ms 内染成 DarkGray（`LegacyBodyPiece.cs:173-179`、
   * `LegacyHoldNoteHeadPiece.cs:31-44`、`LegacyHoldNoteTailPiece.cs:32-45`）。渲染器只读；三处判定各自的撤销闭包把对应的那一项清回 `null`
   * （各项独立，撤销顺序无关；`seekTo` 弹栈即得，倒到发生之前全回 `null`）。
   */
  headMissedAtMs: number | null
  bodyBrokenAtMs: number | null
  tailMissedAtMs: number | null
  /** 28b 号票：同 `ManiaTapState.samples`——长条自己的采样组（按键反馈的"整个长条"候选用它）。 */
  readonly samples: readonly HitSample[]
  /** 20c 号票：头判定播放的采样（`HoldNote.GetNodeSamples(0)`，`HoldNote.cs:108`）。类型 128 与它的 `samples` 相同。 */
  readonly headSamples: readonly HitSample[]
  /** 20c 号票：尾判定播放的采样（`HoldNote.GetNodeSamples(Count-1)`，`HoldNote.cs:115`）。类型 128 恒为空；滑条行取 `nodeSamples` 末组。 */
  readonly tailSamples: readonly HitSample[]
  /** 20c 号票：这条长条是否发滑行音（`HoldNote.PlaySlidingSamples`，`PassThroughPatternGenerator.cs:38`）。 */
  readonly playSlidingSamples: boolean
}

export type ManiaColumnObject = ManiaTapState | ManiaHoldState

/** 48h：一次结束按住（时刻 `atMs`）；开始时刻之后的第一次记进 `droppedHoldAtMs`（官方 `DroppedHoldAfter` 的判据 `state.time >= time`）。 */
function noteHoldDropped(hold: ManiaHoldState, atMs: number): void {
  if (hold.droppedHoldAtMs === null && atMs >= hold.headTime) hold.droppedHoldAtMs = atMs
}

/**
 * 81：官方 `MissingStartTime`：头 / 身体 / 尾里最先出问题的那次判定的时刻；都没出问题为 `null`。官方每帧按头 → 身 → 尾的顺序 `??=`，
 * 跨帧时先发生的先写入；同一帧里身体的处理时刻被上限 0 钳在尾的结束时刻之前、不晚于尾，所以取三者最小与官方的先来后到一致。
 * 旧版皮肤的 DarkGray 渐变从它起算（`LegacyBodyPiece.cs:173-179`）。
 */
export function holdMissingStartMs(hold: Pick<ManiaHoldState, 'headMissedAtMs' | 'bodyBrokenAtMs' | 'tailMissedAtMs'>): number | null {
  let best: number | null = null
  for (const t of [hold.headMissedAtMs, hold.bodyBrokenAtMs, hold.tailMissedAtMs]) if (t !== null && (best === null || t < best)) best = t
  return best
}

/** 20c 号票：一条滑行音长条（`playSlidingSamples` 为真），`loadBeatmap` 里列好；`samples` 是 `deriveSlidingSamples(hold.samples)`，每条只算一次。 */
export interface SlidingHoldEntry {
  readonly hold: ManiaHoldState
  readonly samples: HitSamplePlayback[]
}

/** Adaptive Speed 的物件识别键——见 `ManiaRuleset.adaptivePrecedingEndTimes` 字段注释。 */
function adaptiveTapKey(index: number): string {
  return `tap:${index}`
}
function adaptiveHoldHeadKey(index: number): string {
  return `hold:${index}:head`
}
function adaptiveHoldTailKey(index: number): string {
  return `hold:${index}:tail`
}

/** 一次列输入：`column` 是已经过 `columnFromX`/输入层坐标反算的列号（跨舞台的全局列号，
 *  0..effectiveTotalColumns-1，不区分是哪个舞台——舞台只是渲染层的视觉分组）；`action` 区分
 *  按下/松开——长条需要两者，`InputCapture`（`src/engine/InputCapture.ts`）目前只发"按下"事件
 *  且键位写死 z/x，接入真实游玩需要的扩展见本票最终报告。 */
export interface ManiaInputEvent {
  column: number
  action: 'press' | 'release'
  timeMs: number
}

/** 328：mania 物件的被动判定已经不会再动作（之后只有 seek 的撤销会让它重新动作）：点击已判；长条的头与尾都已判。 */
function passiveSettled(o: ManiaColumnObject): boolean {
  return o.kind === 'tap' ? o.judged : o.headJudged && o.tailJudged
}

export class ManiaRuleset implements ModeRuleset {
  private beatmapRef: Beatmap | null = null
  /** Note（tap）与 HoldNote 头的判定窗：官方每个 `Note` / `HeadNote` 各有一份 `ManiaHitWindows`
   *  （`ManiaHitObject.cs:24`），本局所有这类物件的数值相同，所以共用一份。 */
  private windows: ManiaHitWindowsMs = odToManiaHitWindows(5)
  /** HoldNote 尾的判定窗：官方 `TailNote` 自己的 `ManiaHitWindows`，乘数由
   *  `IManiaRateAdjustmentMod.cs:32` / `ManiaModHardRock.cs:18` / `ManiaModEasy.cs:28` 对它**单独**设置，
   *  与头同值。尾的放宽（`RELEASE_WINDOW_LENIENCE`）作用在**偏移**上（`DrawableHoldNoteTail.cs:58-60`，
   *  `timeOffset / 1.5`），不乘进窗口，所以这里也不乘。单列一个字段，是为了让"尾的判定窗也随速率缩放"
   *  能被单独读到、单独验证（`holdTailHitWindowsMs`）。 */
  private tailWindows: ManiaHitWindowsMs = odToManiaHitWindows(5)
  private split: ManiaStageSplit = { perStageColumns: 4, stageCount: 1, effectiveTotalColumns: 4 }
  /** 转谱与游玩用的总列数：经 `effectiveTotalColumnsFromCircleSize`，与难度、满连击、选歌页是同一个函数。 */
  private totalColumns = 4

  /** 22k：Constant Speed 开着。纯显示：渲染器据此给 `createScrollPositioner` 选恒速分支（官方 `ManiaModConstantSpeed.cs:27-31`），判定不读它。 */
  private constantSpeedOn = false
  /** 22k：No Release 开着。尾的判定在 `passivePass` 里多一条：按住且到了尾的时刻就给 Perfect（`ManiaModNoRelease.cs:62-72`）。 */
  private noRelease = false

  private objects: ManiaColumnObject[] = []
  private columnQueues: ManiaColumnObject[][] = []
  private columnCursor: number[] = []
  private firstObjectTimeMs = 0

  private judgedCount = 0
  private totalCount = 0

  private scoreProcessor = new ManiaScoreProcessor()
  private healthProcessor = new ManiaHealthProcessor(0, 0)
  /** 27-2/AC：每次判定提交后调用（两个 applyResult 都跑完之后）；见 LoadBeatmapOptions.onJudgementCommitted。 */
  private onJudgementCommitted: ((processedTimeMs: number) => void) | null = null
  /** #87：判定施加之前调用（`LoadBeatmapOptions.tagJudgement`）；见那里的注释。 */
  private tagJudgement: ((result: JudgementResult) => void) | null = null
  /** 27-2/AC：Accuracy Challenge 命中时经 HP 闩锁失败（同一道回放门）。 */
  triggerAccuracyFailure(processedAtMs: number): void {
    this.healthProcessor.triggerFailure(processedAtMs)
  }
  /** 23b 号票：`setGameplayRate` 推入的当前速率，见 `OsuRuleset.ts` 同名字段注释。 */
  private externalGameplayRate = 1
  private adaptiveSpeedState: AdaptiveSpeedState | null = null
  private lastAdvanceTimeMs: number | null = null
  /** 26c 号票：见 `OsuRuleset.lastDeliveryKeyMs` 同名字段注释——判定栈/`holdInputLog` 共用的
   *  投递键，独立于 `lastAdvanceTimeMs`。 */
  private lastDeliveryKeyMs: number | null = null
  /** 对应官方 `ModAdaptiveSpeed.precedingEndTimes`——tap/长条头/长条尾都参与（`applyJudgement`
   *  的 `hasHitWindows = maxResult !== HitResult.IgnoreHit`，三者的 `maxResult` 都是 `Perfect`）。
   *  长条头尾共享同一个 `ManiaHoldState` 引用，不能都拿它当 Map 键（会互相覆盖），因此这里不用
   *  物件引用本身当键，改用 `index`+部位拼出的字符串键（`tapKey`/`holdHeadKey`/`holdTailKey`），
   *  build 阶段与判定阶段各自独立算出同一个字符串，不依赖共享的对象引用。 */
  private adaptivePrecedingEndTimes: Map<string, number> = new Map()
  /** 26b 号票：官方 `ModAdaptiveSpeed.ratesForRewinding`——键是 `JudgementResult` 对象本身，
   *  见 `feedAdaptiveSpeed` 注释。 */
  private adaptiveRatesForRewinding: Map<JudgementResult, number> = new Map()
  /** 26 号票：判定栈——见 `judgementStack.ts` 头注释。 */
  private judgementStack = new JudgementStack()
  /** 28b 号票：打击音事件监听器——见 `types.ts` `RulesetSoundListener` 文档。 */
  private soundListener: RulesetSoundListener | null = null
  /** 25e 段 0：输入事件监听器（视觉用）——见 `types.ts` `RulesetInputListener` 文档。 */
  private inputListener: RulesetInputListener<number> | null = null
  /** 每列各自一份 `GameplaySampleTriggerSource` 缓存游标——官方 mania 是"每列各自的
   *  `HitObjectContainer`"（`Column.cs` 每列持有自己的 `sampleTriggerSource`），与 taiko"全局
   *  一个鼓面容器"不同，见 `src/audio/mostValidObject.ts` 头注释。`loadBeatmap` 按列数重建。 */
  private mostValidStates: MostValidObjectState[] = []
  /** 26 号票：`isHolding` 是按键驱动的连续状态，不是判定栈能管辖的一次性判定（"重新按住继续
   *  博尾判定"那条分支甚至完全不产生 `JudgementResult`，见 `handlePress` 注释）——按 `ManiaHoldState.
   *  index` 记录每一次真实发生的翻转，`seekTo()` 用它在任意 M 重新推导每条长条"此刻是否被按住"，
   *  与 `TaikoRuleset` 的 `pressLog` 同一个理由、同一种做法（那边是"内部进度会累积"，这边是
   *  "开关状态不属于判定快照"，殊途同归：两者都是判定之外持续存在的输入派生状态）。
   *  `deliveredAtMs`（26c 号票新增）是 `ManiaRuleset.deliveryKeyMs()` 算出的投递键，`seekTo`/
   *  `recomputeHoldingState` 的截断/前缀判定改用它,不再用原始 `timeMs`（修"旁路输入日志与
   *  判定栈用的时间键不一致"一条，见两处头注释）。 */
  private holdInputLog: Array<{ index: number; timeMs: number; deliveredAtMs: number; holding: boolean }> = []
  /** 20c 号票：上一次发出 `active:true` 的滑行音长条（按 `ManiaHoldState.index`）。见 `emitSlidingLoops`。 */
  private slidingLoopOn = new Set<number>()
  /** 20c 号票：滑行音长条的列表，`loadBeatmap` 里列好，`emitSlidingLoops` 只扫它、不扫全部物件。 */
  private slidingHoldList: SlidingHoldEntry[] = []

  loadBeatmap(beatmap: Beatmap, options?: LoadBeatmapOptions): void {
    const mods = options?.mods ?? []
    this.noRelease = mods.includes('NR')
    this.constantSpeedOn = mods.includes('CS')
    // 22b/U8 号：HR/EZ 不改 mania 的 `overallDifficulty`（`applyModsToBeatmap.ts` 不烤 OD），
    // 而是乘官方 `ManiaHitWindows.DifficultyMultiplier`（1.4/1÷1.4）——见 `hitWindows.ts` 文档。
    // 22d 号（D115）：DT/NC/HT/DC 同样不改 OD，而是设 `ManiaHitWindows.SpeedMultiplier`（`IManiaRateAdjustmentMod`），
    // 让真实时间里的判定窗不随速率变。两个乘数对 tap、头、尾同样生效（官方对三者各设一遍）。
    const overallDifficulty = beatmap.difficulty.overallDifficulty
    const difficultyMultiplier = maniaHitWindowDifficultyMultiplierForMods(mods)
    const speedMultiplier = maniaHitWindowSpeedMultiplierForMods(mods, options?.modSettings)
    this.windows = odToManiaHitWindows(overallDifficulty, difficultyMultiplier, speedMultiplier)
    this.tailWindows = odToManiaHitWindows(overallDifficulty, difficultyMultiplier, speedMultiplier)

    // 22c 号票：列数是转谱时定的（`ManiaBeatmapConverter.cs:77-80` 读原谱 CS，早于 HR/EZ 施加），
    // 所以读未烤 mod 的 `rawDifficulty`。22d 号起烤谱照官方 `ModEasy` 把 mania 的 CS 也减半
    // （D118），开 EZ 时 `beatmap.difficulty.circleSize` 不再等于原谱 CS——这里读 `rawDifficulty` 是
    // 必须的，不再只是"按官方阶段取值"。回退到 `beatmap.difficulty` 只在调用方没传 `rawDifficulty`
    // （没有 mod 的单测）时才安全。
    const circleSize = (options?.rawDifficulty ?? beatmap.difficulty).circleSize
    // 总列数只经 `effectiveTotalColumnsFromCircleSize`（难度、满连击、选歌页用的也是它）。`split` 用拆分前的列数算，只为渲染的舞台切分。
    this.totalColumns = effectiveTotalColumnsFromCircleSize(circleSize)
    this.split = maniaStageSplit(totalColumnsFromCircleSize(circleSize))

    const objects: ManiaColumnObject[] = []
    const columnQueues: ManiaColumnObject[][] = Array.from({ length: this.totalColumns }, () => [])
    // 20c 号票：转谱（单点/长条）与游玩、难度共用 `toColumnObjects`（`columnObjects.ts`），顺序与 `beatmap.hitObjects` 一一对应。
    let converted = toColumnObjects(beatmap, this.totalColumns, { seedDifficulty: options?.rawDifficulty ?? beatmap.difficulty })
    // 22k：HO / IN 是转谱之后的物件变换（官方 `IApplicableAfterBeatmapConversion`，`WorkingBeatmap.cs:301-305`），按 mods 列表的顺序施加。
    // 谱面上跟着变的两样：HO 的绿线缩放（`controlPoints`）与 IN 清空的休息段（`breaks`）；渲染器与掉血读的是换后的这两样。
    const modded = applyManiaConversionMods(converted, beatmap.controlPoints, mods)
    converted = modded.objects
    // 22f：RD、MR 是转谱与 HO/IN 之后的列变换（`IApplicableToBeatmap`，`WorkingBeatmap.cs:345-349`），只改列号；渲染器读的可玩谱面只用到时刻与采样，不必重建。
    converted = applyManiaColumnMods(converted, this.totalColumns, mods, randomSeedOf('mania', options?.modSettings ?? {}))
    const controlPoints = modded.controlPoints
    const breaks = modded.clearBreaks ? [] : beatmap.breaks
    const convertedByMods = modded.changed
    this.beatmapRef = convertedByMods ? { ...beatmap, controlPoints, breaks, hitObjects: toPlayableHitObjects(converted, this.totalColumns) } : beatmap
    let index = 0
    for (const column of converted) {
      const unit = this.toManiaColumnObject(column, index++)
      objects.push(unit)
      columnQueues[unit.column]!.push(unit)
    }

    this.objects = objects
    this.passiveScanFrom = 0
    this.columnQueues = columnQueues
    this.columnCursor = new Array(this.totalColumns).fill(0)
    this.firstObjectTimeMs = this.beatmapRef.hitObjects.length > 0 ? this.beatmapRef.hitObjects[0]!.time : 0
    this.mostValidStates = Array.from({ length: this.totalColumns }, () => createMostValidObjectState())

    this.totalCount = objects.reduce((sum, o) => sum + (o.kind === 'tap' ? 1 : 2), 0)
    this.judgedCount = 0
    this.judgementStack = new JudgementStack()
    this.holdInputLog = []
    this.slidingLoopOn = new Set()
    this.slidingHoldList = []
    for (const o of objects) {
      if (o.kind === 'hold' && o.playSlidingSamples) this.slidingHoldList.push({ hold: o, samples: deriveSlidingSamples(o.samples) })
    }

    // 全中模拟：计分与 HP 各一份，都含身体与长条本身（见 `buildDescriptors`），满数才等于实际发出的判定数。
    this.scoreProcessor = new ManiaScoreProcessor()
    this.scoreProcessor.applyBeatmap(this.buildDescriptors(objects))
    // 22b 号票：见 `OsuRuleset.loadBeatmap` 同一处注释——分数倍率的官方上下文用未烤 HR/EZ 的
    // 原始难度。
    {
      const rawDifficulty = options?.rawDifficulty ?? beatmap.difficulty
      const calculator = new ManiaScoreMultiplierCalculator({
        difficultyWithoutMods: {
          circleSize: rawDifficulty.circleSize,
          approachRate: rawDifficulty.approachRate,
          overallDifficulty: rawDifficulty.overallDifficulty,
          drainRate: rawDifficulty.hpDrainRate,
        },
      })
      this.scoreProcessor.setScoreMultiplier(calculator.calculateFor(modsWithSettings('mania', mods, options?.modSettings)))
    }

    // drainStartTime = 第一个物件的开始时间，对照官方 Player.cs（与 OsuRuleset 同一条注释）。
    // mania 掉血速率恒为 0（`ManiaHealthProcessor.computeDrainRate` override），这里仍然要跑一遍
    // 拟合搜索——目的不是拿掉血率，是拿副产的 `hpMultiplierNormal`，见 healthProcessor.ts 头注释
    // 与本模块类头引用的官方源码。拟合的顶层物件照官方 `Beatmap.HitObjects` 构造（见 `buildLegacyDrainObjects`），
    // 休息段照官方 `Beatmap.Breaks` 传入（写法同 `CatchRuleset.ts`）。
    this.healthProcessor = new ManiaHealthProcessor(this.firstObjectTimeMs, 0)
    this.healthProcessor.applyBeatmap(this.buildDescriptors(objects), {
      hpSetting: beatmap.difficulty.hpDrainRate,
      breaks: breaks.map((b) => ({ startTime: b.startTime, endTime: b.endTime })),
      topLevelObjects: this.buildLegacyDrainObjects(objects),
    })
    // 27-2：回放的失败门（见 `OsuRuleset.loadBeatmap`）。实况与 autoplay 不传。
    attachFailMods(this.healthProcessor, options?.mods ?? [], 'mania', { replayFailVeto: options?.failVeto, modSettings: options?.modSettings })
    this.onJudgementCommitted = options?.onJudgementCommitted ?? null
    this.tagJudgement = options?.tagJudgement ?? null

    // Adaptive Speed：tap/长条头/长条尾都参与（见 `adaptivePrecedingEndTimes` 字段注释）。
    const adaptiveApplicable: { hitObject: string; endTimeMs: number }[] = []
    for (const o of objects) {
      if (o.kind === 'tap') adaptiveApplicable.push({ hitObject: adaptiveTapKey(o.index), endTimeMs: o.time })
      else {
        adaptiveApplicable.push({ hitObject: adaptiveHoldHeadKey(o.index), endTimeMs: o.headTime })
        adaptiveApplicable.push({ hitObject: adaptiveHoldTailKey(o.index), endTimeMs: o.tailTime })
      }
    }
    this.adaptivePrecedingEndTimes = computePrecedingEndTimes(adaptiveApplicable)
    this.adaptiveRatesForRewinding = new Map()
    this.adaptiveSpeedState = null
    this.lastAdvanceTimeMs = null
    this.lastDeliveryKeyMs = null
    this.externalGameplayRate = 1
  }

  setGameplayRate(rate: number): void {
    this.externalGameplayRate = rate
  }

  getGameplayRate(): number {
    return this.adaptiveSpeedState ? this.adaptiveSpeedState.speedChange : this.externalGameplayRate
  }

  enableAdaptiveSpeed(initialRate: number): void {
    this.adaptiveSpeedState = createAdaptiveSpeedState(initialRate)
    this.lastAdvanceTimeMs = null
  }

  /** 见 `OsuRuleset.feedAdaptiveSpeed` 同名方法注释——`adaptiveKey` 查不到 preceding end time
   *  时（ComboBreak 等 `hasHitWindows:false` 的判定不会传 key）是 no-op。
   *
   *  26b 号票：`adaptiveRatesForRewinding` 的键用 `jr`（这次判定的 `JudgementResult` 对象本身），
   *  不是 `hitObject`——mania 的 `createJudgementResult` 调用从不填 `hitObject` 字段（长条头/尾
   *  共享同一个 `ManiaHoldState`,本来就不能拿它当 Adaptive Speed 的物件级 key,`adaptiveTapKey`/
   *  `adaptiveHoldHeadKey`/`adaptiveHoldTailKey` 三个字符串 key 正是为此存在,见字段注释）。每次
   *  `applyAndTrack` 调用对应恰好一次 push、`seekTo()` 弹栈时对应恰好一次 revert,用 `jr` 自身的
   *  引用做 1:1 配对既不需要 `hitObject` 字段、也不需要额外再传一次字符串 key 到弹栈侧。 */
  private feedAdaptiveSpeed(jr: JudgementResult, adaptiveKey: string, endTimeMs: number, timeOffsetMs: number, result: HitResult): void {
    if (!this.adaptiveSpeedState) return
    if (this.adaptiveRatesForRewinding.has(jr)) return
    const precedingEndTimeMs = this.adaptivePrecedingEndTimes.get(adaptiveKey)
    if (precedingEndTimeMs === undefined) return
    const relativeRateChange = getRelativeRateChange({
      isHit: this.isHitResult(result),
      hitObjectEndTimeMs: endTimeMs,
      precedingEndTimeMs,
      timeAbsoluteMs: endTimeMs + timeOffsetMs,
    })
    const { state, dequeuedRate } = pushHitResult(this.adaptiveSpeedState, relativeRateChange)
    this.adaptiveSpeedState = state
    this.adaptiveRatesForRewinding.set(jr, dequeuedRate)
  }

  /** 见 `OsuRuleset.revertAdaptiveSpeed` 同名方法注释——26b 号票，键是 `JudgementResult` 对象
   *  本身（见 `feedAdaptiveSpeed` 注释）。 */
  private revertAdaptiveSpeed(jr: JudgementResult): void {
    if (!this.adaptiveSpeedState) return
    const dequeuedRate = this.adaptiveRatesForRewinding.get(jr)
    if (dequeuedRate === undefined) return
    this.adaptiveSpeedState = revertHitResult(this.adaptiveSpeedState, dequeuedRate)
    this.adaptiveRatesForRewinding.delete(jr)
  }

  /** 20c 号票：把转谱好的列物件变成游玩状态（字段只加不改：单点、长条的既有字段语义不变）。 */
  private toManiaColumnObject(converted: ColumnObject, index: number): ManiaColumnObject {
    if (converted.kind === 'hold') {
      return {
        kind: 'hold',
        column: converted.column,
        headTime: converted.headTime,
        tailTime: converted.tailTime,
        index,
        headJudged: false,
        headResult: null,
        tailJudged: false,
        tailResult: null,
        bodyJudged: false,
        bodyBroken: false,
        isHolding: false,
        droppedHoldAtMs: null,
        resultTimeMs: null,
        headMissedAtMs: null,
        bodyBrokenAtMs: null,
        tailMissedAtMs: null,
        samples: converted.samples,
        headSamples: converted.headSamples,
        tailSamples: converted.tailSamples,
        playSlidingSamples: converted.playSlidingSamples,
      }
    }
    return { kind: 'tap', column: converted.column, time: converted.time, index, judged: false, result: null, resultTimeMs: null, samples: converted.samples }
  }

  /** 按判定发生时刻（头=开始时间，尾=结束时间）排序——mania 多列同时出判定是常态，`ScoreProcessor`/
   *  `HealthProcessor` 的 `applyBeatmap` 模拟需要按真实判定顺序喂，不是按物件在谱面里的原始顺序
   *  （原始顺序里尾可能排在别的物件的头之前，取决于长条长度）。
   *
   *  每个长条除头、尾外再加身体与长条本身各一条（`IgnoreHit`，与尾同一时刻）：全中模拟要它们，否则
   *  `maximumResultCounts` 与 HP 的 `maxHits` 都比实际发出的判定少（见 `judgeTailAndBody`）。计分与 HP 都收这两条。
   *  拟合的顶层物件不从这里派生（见 `buildLegacyDrainObjects`），所以多出的两条不改 `hpMultiplierNormal`。 */
  private buildDescriptors(objects: readonly ManiaColumnObject[]): JudgementDescriptor[] {
    const descriptors: JudgementDescriptor[] = []
    for (const o of objects) {
      if (o.kind === 'tap') {
        descriptors.push({ maxResult: HitResult.Perfect, hasHitWindows: true, endTimeMs: o.time, gameplayRate: 1 })
      } else {
        descriptors.push({ maxResult: HitResult.Perfect, hasHitWindows: true, endTimeMs: o.headTime, gameplayRate: 1, maniaIsHeadOrTail: true })
        descriptors.push({ maxResult: HitResult.Perfect, hasHitWindows: true, endTimeMs: o.tailTime, gameplayRate: 1, maniaIsHeadOrTail: true })
        // 身体（`HoldNoteBodyJudgement`）：`HitWindows.Empty`，上限 0（官方 HoldNoteBody.cs:20）。长条本身（`IgnoreJudgement`）：上限取尾的
        // （官方 HoldNote.cs:94 → TailNote.cs:23，同 `applyHoldJudgement`）。模拟里偏移为 0，上限不改变处理时刻，两处只为与逐帧路径写同一个值。
        descriptors.push({ maxResult: HitResult.IgnoreHit, hasHitWindows: false, endTimeMs: o.tailTime, gameplayRate: 1, maxJudgementOffsetMs: 0 })
        descriptors.push({ maxResult: HitResult.IgnoreHit, hasHitWindows: false, endTimeMs: o.tailTime, gameplayRate: 1, maxJudgementOffsetMs: this.tailWindows.miss * RELEASE_WINDOW_LENIENCE })
      }
    }
    descriptors.sort((a, b) => (a.endTimeMs ?? 0) - (b.endTimeMs ?? 0))
    return descriptors
  }

  /** 拟合（`LegacyDrainingHealthProcessor.computeDrainRate`）的顶层物件，照官方 `Beatmap.HitObjects` 构造：
   *  音符一个（起止都是它的时刻，满结果 Perfect，无嵌套）；长条一个（起止是头、尾的时刻，满结果 `IgnoreHit`，
   *  嵌套满结果依次为头 Perfect、尾 Perfect、身体 `IgnoreHit`，官方 `HoldNote.cs:104-126`）。
   *  长条不拆成头、尾两个瞬时物件：那会让 `recovery` 的除数（顶层物件数）翻倍，也会让扣长条整段血的先后错位。
   *  按开始时间稳定排序（官方 `BeatmapConverter.cs:73` 的 `OrderBy(s => s.StartTime)`），同一时刻保持谱面里的先后。 */
  private buildLegacyDrainObjects(objects: readonly ManiaColumnObject[]): LegacyDrainObject[] {
    const drainObjects: LegacyDrainObject[] = objects.map((o) =>
      o.kind === 'tap'
        ? { startTimeMs: o.time, endTimeMs: o.time, maxResult: HitResult.Perfect }
        : {
            startTimeMs: o.headTime,
            endTimeMs: o.tailTime,
            maxResult: HitResult.IgnoreHit,
            nestedMaxResults: [HitResult.Perfect, HitResult.Perfect, HitResult.IgnoreHit],
          },
    )
    // `Array.prototype.sort` 是稳定排序（ES2019 起），同一开始时间保持 `objects`（谱面）里的先后。
    drainObjects.sort((a, b) => a.startTimeMs - b.startTimeMs)
    return drainObjects
  }

  /** 当前 advance() 帧内收集被动判定的批（根因 B，见 PassiveJudgementBatch）；非 advance 期间为 null，输入判定立即应用。 */
  private passiveBatch: PassiveJudgementBatch | null = null

  /** 328：`passivePass` 的扫描游标：`objects` 里已全部判定（`passiveSettled`）的前缀长度，只往后走；`seekTo`、`loadBeatmap`、`dispose` 归零。 */
  private passiveScanFrom = 0

  advance(trackTimeMs: number): void {
    // 帧内被动判定进批，帧末按规范时刻排序应用（根因 B）。mania 当前不调 updateDrain，故 drain 为 null（见 27-2 报告）。
    const batch = new PassiveJudgementBatch()
    this.passiveBatch = batch
    try {
      this.advanceNow(trackTimeMs)
    } finally {
      this.passiveBatch = null
    }
    batch.flush(null, trackTimeMs, trackTimeMs)
    this.emitSlidingLoops()
  }

  /**
   * 20c 号票：滑行音的循环状态（官方 `DrawableHoldNote.updateSlidingSample` 由 `isHolding` 驱动，且只在
   * `PlaySlidingSamples` 为真时播，`DrawableHoldNote.cs:376-382`；`isHolding` 在 `:216`/`:232` 每帧由 `Result` 推出）。
   *
   * 只为 `playSlidingSamples` 的长条发 `kind:'loop'`，`loopId` = `hold-${index}`（每条长条唯一，与 osu! 的 `slider-${index}`
   * 同一形状）。按住的每一次推进都发 `active:true`（`SamplePlayer.setLoopState` 对已经在响的循环音只更新声像，幂等）；
   * 松手或尾判完（`isHolding` 被清掉）那一次发 `active:false`，之后不再发。没有 osu! 的 sweep 条件（`OsuRuleset.ts:792/:802`）：
   * 长条的开关只由按键与判定驱动，不按时间分拆。类型 128 不进这里（`playSlidingSamples` 为假，循环音不进入播放）。
   *
   * `slidingLoopOn` 记住上一次发出的是不是 `active:true`：按住或刚松开的长条才有事件，其余不发。跳转与暂停之后，
   * 仍按住的长条在下一次推进时重新发 `active:true`（`SamplePlayer.stopAllLoopsInternal` 会清空注册表，见 `seekTo`）。
   *
   * 声像：官方 `updateSlidingSample` 从不写 `slidingSample.Balance`（只有 `DrawableHitObject.PlaySamples` 写，
   * `DrawableHitObject.cs:612-619`，而长条的 `PlaySamples` 是空的，`DrawableHoldNote.cs:203-206`），所以滑行音居中，
   * 位置取 0.5。音量下限：官方 `MinimumSampleVolume = MINIMUM_SAMPLE_VOLUME`（`DrawableHoldNote.cs:117`），本仓
   * `SamplePlayer.#startLoopSample` 对每条循环音都调 `effectiveSampleVolume`（下限 5%）。
   *
   * 扫的是 `slidingHoldList`（`loadBeatmap` 里列好的滑行长条，每条的派生采样也在那时算好），不扫全部物件。
   */
  private emitSlidingLoops(): void {
    if (!this.soundListener) return
    for (const { hold: o, samples } of this.slidingHoldList) {
      const wasOn = this.slidingLoopOn.has(o.index)
      if (!o.isHolding && !wasOn) continue
      if (o.isHolding) this.slidingLoopOn.add(o.index)
      else this.slidingLoopOn.delete(o.index)
      this.soundListener({
        kind: 'loop',
        loopId: `hold-${o.index}`,
        active: o.isHolding,
        samples,
        position: SLIDING_LOOP_POSITION,
      })
    }
  }

  private advanceNow(trackTimeMs: number): void {
    // 26c 号票：见 `OsuRuleset.advance` 同一处注释——投递键先推到不早于这一帧。
    this.lastDeliveryKeyMs = this.lastDeliveryKeyMs === null ? trackTimeMs : Math.max(this.lastDeliveryKeyMs, trackTimeMs)
    if (this.adaptiveSpeedState) {
      const elapsedMs = this.lastAdvanceTimeMs === null ? 0 : trackTimeMs - this.lastAdvanceTimeMs
      this.adaptiveSpeedState = stepFrame(this.adaptiveSpeedState, elapsedMs)
    }
    this.lastAdvanceTimeMs = trackTimeMs
    this.passivePass(trackTimeMs)
  }

  /**
   * 27-2 第二阶段 c（根因 B，裁定 3）：输入在 `timeMs` 生效之前，先判完规范时刻早于它的被动结果。与 advance(timeMs) 的被动部分
   * 同一套判据、同一个批，只是不推进帧级状态（自适应速度、`lastAdvanceTimeMs`）。投递键要推到 `timeMs`，与 advanceNow 开头同一做法（331 号票）：
   * 批内各判定的记账键都取它。否则 NR 尾的键取尾的时刻，比同批 miss 的键早，按规范时刻入栈时就倒序（见 `passiveObject` 的 NR 分支）。
   * 这次输入自己的键本来就是 `timeMs`（`applyInputNow` 紧接着 `deliveryKeyMs(timeMs)`），不改它之后的任何键。
   * 回放路径里输入紧跟在它所在帧的 advance 之后、时刻不晚于那次 advance，所以这里对回放是 no-op。
   */
  private sweepPassiveBefore(timeMs: number): void {
    if (this.lastAdvanceTimeMs !== null && timeMs <= this.lastAdvanceTimeMs) return
    this.lastDeliveryKeyMs = this.lastDeliveryKeyMs === null ? timeMs : Math.max(this.lastDeliveryKeyMs, timeMs)
    const batch = new PassiveJudgementBatch()
    this.passiveBatch = batch
    try {
      this.passivePass(timeMs)
    } finally {
      this.passiveBatch = null
    }
    batch.flush(null, timeMs, timeMs)
  }

  /**
   * 328：被动判定的扫描（每次推进与每个输入之前各一次）。判定的比较量（点击的 `time`、长条的 `headTime`）沿表升序。
   * 前提在装载时不再检查，由解析器、转换与 mods 保证：表按比较量升序（解析器按时间稳定排序，`parser.ts` 的 `stableSortByTime`；转换按 `hitObjects` 的顺序输出；
   * HO、IN 的转换按时间重排，`holdConversionMods.ts`；RD、MR 只改列号）；长条的尾不早于头（解析器的长条结束时刻钳到不早于起点，偏移只会是 0 或 24 ms；IN 生成的长条时长非负）。
   * 每一种动作都要求比较量不晚于 `t`：点击与长条头要求 `t - 开始 > meh`（`canBeHitMania` 只看晚端）；长条尾在无松手模式下按住时要求 `t >= 结束`，
   * 其余情况要求 `t - 结束 > 1.5 × 尾窗口的 meh`。所以只有游标之后、比较量不晚于 `t + miss` 的物件才可能动作，超过的这一次都不动作。
   * - 游标 `passiveScanFrom` 跳过已全部判定（`passiveSettled`）的前缀。那些物件的 `passiveObject` 是空操作；只有 seek 的判定撤销
   *   会让它们重新未判定，而 seek 会把游标归零。
   */
  private passivePass(trackTimeMs: number): void {
    const objects = this.objects
    while (this.passiveScanFrom < objects.length && passiveSettled(objects[this.passiveScanFrom]!)) this.passiveScanFrom++
    const reach = trackTimeMs + this.windows.miss
    for (let i = this.passiveScanFrom; i < objects.length; i++) {
      const o = objects[i]!
      if ((o.kind === 'tap' ? o.time : o.headTime) > reach) break
      this.passiveObject(o, trackTimeMs)
    }
  }

  /** 328：一个物件在 `trackTimeMs` 的被动判定（原 `passivePass` 的循环体，判定逻辑不变；原来的 `continue` 改成 `return`）。 */
  private passiveObject(o: ManiaColumnObject, trackTimeMs: number): void {
    if (o.kind === 'tap') {
      if (o.judged) return
      if (!canBeHitMania(trackTimeMs - o.time, this.windows)) {
        this.judgeTap(o, defaultMinResultFor(HitResult.Perfect), trackTimeMs - o.time, this.windows.meh, trackTimeMs)
      }
      return
    }

    if (!o.headJudged) {
      if (!canBeHitMania(trackTimeMs - o.headTime, this.windows)) {
        this.judgeHead(o, defaultMinResultFor(HitResult.Perfect), trackTimeMs - o.headTime, this.windows.meh, trackTimeMs)
      }
      // 27-2 第二阶段 c（裁定 2）：头还没判（窗口未关）才结束这个物件；头在这次调用里判掉了，接着查尾。
      // 官方头、尾各自每帧查一次（`osu.Game/Rulesets/UI/FrameStabilityContainer.cs:256-277`，帧稳定时每一步至多 1000/60 ms），
      // 一次前跳要和逐帧的判定序列相同，尾的漏判与断体不能留到下一次 advance。
      if (!o.headJudged) return
    }
    if (!o.tailJudged) {
      // 22k：No Release（`NoReleaseDrawableHoldNoteTail.CheckForResult`，`ManiaModNoRelease.cs:62-72`）：按住且已到尾的时刻，
      // 尾给 Perfect，仍经 `GetCappedResult` 封顶（头没中或身体断过 ⇒ Meh，`judgeTailAndBody` 里的 `capped`）。官方是逐帧查、
      // 取第一个 `timeOffset >= 0` 的帧，偏移随帧率抖动；这里取 0（尾的时刻本身），结果与帧率无关。规范时刻同取尾的时刻（被动阈值 0）；记账键是投递键，即检测时刻（331，见 `sweepPassiveBefore`）。
      // 没按住或还没到尾，走原来的窗口判定（`base.CheckForResult`）。
      if (this.noRelease && o.isHolding && trackTimeMs >= o.tailTime) {
        this.judgeTailAndBody(o, HitResult.Perfect, 0, 0)
        return
      }
      const scaledOffset = (trackTimeMs - o.tailTime) / RELEASE_WINDOW_LENIENCE
      if (!canBeHitMania(scaledOffset, this.tailWindows)) {
        this.finishTailForcefully(o, trackTimeMs - o.tailTime, trackTimeMs)
      }
    }
  }

  applyInput(input: ManiaInputEvent): void {
    this.applyInputNow(input)
    // 20c 号票：按下或松开之后，滑行音的循环状态跟着 `isHolding` 立刻变（不等下一帧 advance）。
    this.emitSlidingLoops()
  }

  private applyInputNow(input: ManiaInputEvent): void {
    const { column, action, timeMs } = input
    if (column < 0 || column >= this.totalColumns) return
    this.sweepPassiveBefore(timeMs)
    // 26c 号票：每一次输入先经 `deliveryKeyMs()` 算出投递键——`holdInputLog` 记的就是这个值，
    // 不是原始 `timeMs`，见该字段注释。
    const deliveredAtMs = this.deliveryKeyMs(timeMs)
    // 28b 号票：列反馈音——`Column.OnPressed`（`osu.Game.Rulesets.Mania/UI/Column.cs:184-192`）
    // 无条件 `sampleTriggerSource.Play()`,在下面"这次按键到底判到了哪个物件"之前、且与它是否
    // 真的命中了什么完全独立（哪怕这一列队列已经空了也照样触发——`GetMostValidObject` 的
    // `LastOrDefault()` 回退，见 `triggerColumnFeedback`）。
    if (action === 'press') this.triggerColumnFeedback(column, timeMs)
    // 25e 段 0：按下与松开都已施加（越界列号在上面已经早退，这之后没有忽略）。松开即使该列此刻没有可松开的
    // 长条也照发：键位区的按下态靠它复原，不能因为队列空了就丢（下面松开分支自己的 `!current` 早退是处理，不是忽略）。
    this.inputListener?.({ type: action, action: column, timeMs })
    const queue = this.columnQueues[column]!
    if (action === 'press') {
      this.handlePress(column, queue, timeMs, deliveredAtMs)
      return
    }
    const current = queue[this.columnCursor[column]!]
    if (!current) return
    this.handleRelease(current, timeMs, deliveredAtMs)
  }

  /**
   * 按下（官方 `KeyBindingContainer.PropagatePressed`：队列里第一个收下的为止，见类头注释的 note lock 一条）：
   * 从本列游标起，依开始时刻的先后逐个问。不可击（下一个物件已经开始，`OrderedHitPolicy.IsHittable`）、或判不了
   * （`resultForMania` 为 None）的，交给后面的物件。续按长条（头已判、尾未判）过官方 `OnPressed` 的尾宽容检查（`DrawableHoldNote.cs:322-323`），
   * 续按之后按下照样交给后面的物件（`:327`）。
   */
  private handlePress(column: number, queue: readonly ManiaColumnObject[], timeMs: number, deliveredAtMs: number): void {
    for (let i = this.columnCursor[column]!; i < queue.length; i++) {
      const o = queue[i]!
      const startMs = o.kind === 'tap' ? o.time : o.headTime
      // 同列物件不重叠，队列即时间序：判定窗还没开的这个，和它之后的都判不了，可以停。
      if (startMs - this.windows.miss > timeMs) break
      // CheckHittable（官方 `OrderedHitPolicy.cs:34-38`）：下一个物件已经开始，这个物件就不可击。
      const next = queue[i + 1]
      const nextStartTime = next ? (next.kind === 'tap' ? next.time : next.headTime) : null
      if (nextStartTime !== null && timeMs >= nextStartTime) continue

      if (o.kind === 'tap') {
        if (o.judged) continue
        const offset = timeMs - o.time
        const result = resultForMania(offset, this.windows)
        if (result === HitResult.None) continue
        this.judgeTap(o, result, offset)
        if (this.isHitResult(result)) this.forceMissBefore(column, o.time, timeMs)
        return
      }

      // 长条尾已判 = 整个长条判完（官方 `DrawableHoldNote.cs:306` 的 AllJudged），按下不收。
      if (o.tailJudged) continue
      if (o.headJudged) {
        // 续按（官方 `DrawableHoldNote.cs:322-327`）：按下时刻已过尾的起点、且超出尾的 Meh 窗（`CanBeHit`，原始偏移）的，不续按，交给后面。
        if (timeMs > o.tailTime && !canBeHitMania(timeMs - o.tailTime, this.tailWindows)) continue
        // 否则续按：这条分支完全不产生 `JudgementResult`（没有可回退的判定），只把 `isHolding` 翻转记进 `holdInputLog`，
        // 供 `seekTo()` 重新推导——见该字段注释。然后按下照样交给后面的物件，不就此停下（`Head.UpdateResult()` 对已判的头返回假）。
        o.isHolding = true
        this.holdInputLog.push({ index: o.index, timeMs, deliveredAtMs, holding: true })
        continue
      }
      const offset = timeMs - o.headTime
      const result = resultForMania(offset, this.windows)
      if (result === HitResult.None) continue
      this.judgeHead(o, result, offset)
      o.isHolding = true
      this.holdInputLog.push({ index: o.index, timeMs, deliveredAtMs, holding: true })
      if (this.isHitResult(result)) this.forceMissBefore(column, o.headTime, timeMs)
      return
    }
  }

  private handleRelease(current: ManiaColumnObject, timeMs: number, deliveredAtMs: number): void {
    if (current.kind !== 'hold' || !current.isHolding) return
    current.isHolding = false
    this.holdInputLog.push({ index: current.index, timeMs, deliveredAtMs, holding: false })
    noteHoldDropped(current, timeMs)

    const rawOffset = timeMs - current.tailTime
    const scaledOffset = rawOffset / RELEASE_WINDOW_LENIENCE
    const result = resultForMania(scaledOffset, this.tailWindows)

    if (result === HitResult.None) {
      // 太早——尾维持未判定，留给之后重新按住再博一次，或者 advance() 到期自动 miss。
      // 长条已经"松过一次"，body 记一次 ComboBreak（只记一次，见类头注释）。
      this.breakBodyOnce(current, timeMs)
      return
    }

    this.judgeTailAndBody(current, result, rawOffset)
    // 尾命中 → 强制 miss 更早的未判物件（官方 `Column.cs:178`，在尾的 ApplyResult 里调用）；Miss 不触发。
    if (this.isHitResult(result)) this.forceMissBefore(current.column, current.tailTime, timeMs)
  }

  /**
   * 官方 `OrderedHitPolicy.HandleHit`（`osu.Game.Rulesets.Mania/UI/OrderedHitPolicy.cs:44-72`，由 `Column.cs:178`
   * 在 `result.IsHit` 时调用）：命中物件（起点 `hitStartMs`）之后，本列结束时刻早于它起点、还没判的物件强制判 Miss。
   * 游标之前的物件都已判完，从游标起扫；遇到结束时刻不早于 `hitStartMs` 的就停（官方 `yield break`）。
   * `atMs` 是这次按下或松手的输入时刻（官方 `RawTime = Time.Current`，`DrawableHitObject.cs:739`）；处理时刻由
   * `judgementProcessedTimeMs` 钳到 end + 该物件的上限（`JudgementResult.cs:55`）。
   */
  private forceMissBefore(column: number, hitStartMs: number, atMs: number): void {
    const queue = this.columnQueues[column]!
    for (let i = this.columnCursor[column]!; i < queue.length; i++) {
      const o = queue[i]!
      const endMs = o.kind === 'tap' ? o.time : o.tailTime
      if (endMs >= hitStartMs) break
      if (o.kind === 'tap') {
        if (!o.judged) this.judgeTap(o, HitResult.Miss, atMs - o.time, undefined, atMs)
      } else if (!o.tailJudged) {
        this.forceMissHold(o, atMs)
      }
    }
  }

  /**
   * 长条被强制判 Miss：顺序照官方 `enumerateHitObjectsUpTo`——长条本身先（`DrawableHoldNote.cs:296-302` 的
   * `MissForcefully`，IgnoreMiss），再是嵌套的头、尾、身体（`DrawableManiaHitObject.cs:90` 的 `MissForcefully` =
   * `ApplyMinResult`：头 Miss、尾 Miss、身体 ComboBreak）。只判还没判的。
   */
  private forceMissHold(hold: ManiaHoldState, atMs: number): void {
    this.applyHoldJudgement(hold, atMs, HitResult.IgnoreMiss)
    if (!hold.headJudged) this.judgeHead(hold, HitResult.Miss, atMs - hold.headTime, undefined, atMs)
    this.judgeTailForcefully(hold, atMs)
    if (!hold.bodyJudged) this.applyBodyJudgement(hold, atMs, HitResult.ComboBreak)
    this.maybeAdvanceCursor(hold.column)
  }

  /** 尾强制判 Miss：字段与 `judgeTailAndBody` 的尾判定一致（同一套 `maxJudgementOffsetMs`、`hasHitWindows`），身体与长条本身由 `forceMissHold` 另判。 */
  private judgeTailForcefully(hold: ManiaHoldState, atMs: number): void {
    // 26b-fix 号：原子性——先算好这次判定的记账时刻并校验，通过之前不触碰任何状态。
    const judgedAtMs = this.deliveryKeyMs(atMs)
    this.judgementStack.checkMonotonic(judgedAtMs)

    hold.tailJudged = true
    hold.tailResult = HitResult.Miss
    // 81：尾非命中；处理时刻 = tailTime + min(offset, 尾上限)（同 `judgeTailAndBody`）。
    hold.tailMissedAtMs = hold.tailTime + Math.min(atMs - hold.tailTime, this.tailWindows.miss * RELEASE_WINDOW_LENIENCE)
    this.judgedCount++
    this.applyAndTrack(
      createJudgementResult({
        type: HitResult.Miss,
        maxResult: HitResult.Perfect,
        timeOffsetMs: atMs - hold.tailTime,
        endTimeMs: hold.tailTime,
        // 与 `judgeTailAndBody` 同源：官方 TailNote.cs:23 的 `base.MaximumJudgementOffset * RELEASE_WINDOW_LENIENCE`。
        maxJudgementOffsetMs: this.tailWindows.miss * RELEASE_WINDOW_LENIENCE,
        gameplayRate: this.getGameplayRate(),
        hasHitWindows: true,
        maniaIsHeadOrTail: true,
      }),
      adaptiveHoldTailKey(hold.index),
      judgedAtMs,
      () => {
        hold.tailJudged = false
        hold.tailResult = null
        hold.tailMissedAtMs = null
        this.judgedCount--
      },
      [],
      hold.column,
    )
  }

  /** 长条尾到期仍未判定——`advance()` 的被动路径，等价官方 `!userTriggered` 分支。 */
  private finishTailForcefully(hold: ManiaHoldState, rawOffset: number, detectedAtMs: number): void {
    this.judgeTailAndBody(hold, defaultMinResultFor(HitResult.Perfect), rawOffset, this.tailWindows.meh * RELEASE_WINDOW_LENIENCE, detectedAtMs)
  }

  private judgeTailAndBody(hold: ManiaHoldState, result: HitResult, rawOffset: number, passiveThresholdMs?: number, detectedAtMs?: number): void {
    // 26b-fix 号：原子性——先算好这次判定的记账时刻并校验，通过之前不触碰任何状态。
    // 334 号票：被动到期（传入检测时刻 `detectedAtMs`）时尾、身体、长条本身的记账键都取它，不取 `tailTime + rawOffset`（减加舍入，见 `judgeTap`）。
    // 计时量（尾的 `tailMissedAtMs`、身体与长条本身的 `timeOffsetMs`、`resultTimeMs`、`bodyBrokenAtMs`）仍用旧式 `tailTime + rawOffset`，与 334 之前逐位相同。
    const atMs = hold.tailTime + rawOffset
    const judgedAtMs = this.deliveryKeyMs(detectedAtMs ?? atMs)
    this.judgementStack.checkMonotonic(judgedAtMs)

    const headWasHit = hold.headResult !== null && this.isHitResult(hold.headResult)
    const hasBreak = !headWasHit || hold.bodyBroken
    const capped = result > HitResult.Meh && hasBreak ? HitResult.Meh : result

    hold.tailJudged = true
    hold.tailResult = capped
    // 81：尾非命中（`DrawableHoldNote.cs:226-227`）；处理时刻 = tailTime + min(rawOffset, 尾上限)（与 77 的 `resultTimeMs` 同一式子）。
    if (!this.isHitResult(capped)) hold.tailMissedAtMs = hold.tailTime + Math.min(rawOffset, this.tailWindows.miss * RELEASE_WINDOW_LENIENCE)
    this.judgedCount++
    this.applyAndTrack(
      createJudgementResult({
        type: capped,
        maxResult: HitResult.Perfect,
        timeOffsetMs: rawOffset,
        endTimeMs: hold.tailTime,
        // 官方 TailNote.cs:23：`base.MaximumJudgementOffset * RELEASE_WINDOW_LENIENCE`（RELEASE_WINDOW_LENIENCE 见 TailNote.cs:14-26）。
        // 本地尾判定窗与头同 OD（tailWindows），取其 miss 窗乘同一倍率。
        maxJudgementOffsetMs: this.tailWindows.miss * RELEASE_WINDOW_LENIENCE,
        // 被动阈值（仅被动到期时传入）：DrawableHoldNoteTail.cs:58-60 收到 timeOffset / RELEASE_WINDOW_LENIENCE，即 1.5 倍尾 meh（TailNote.cs:23）。
        passiveThresholdMs,
        gameplayRate: this.getGameplayRate(),
        hasHitWindows: true,
        maniaIsHeadOrTail: true,
      }),
      adaptiveHoldTailKey(hold.index),
      judgedAtMs,
      () => {
        hold.tailJudged = false
        hold.tailResult = null
        hold.tailMissedAtMs = null
        this.judgedCount--
      },
      // 20c 号票：尾拿 `NodeSamples` 的末组（`HoldNote.cs:115`）。类型 128 的末组是 `CreateDefaultNodeSamples` 的
      // 空表（`HoldNote.cs:140-144`），所以尾照旧无声；滑条来的长条末组是滑条的尾节点采样，尾判定时响。
      hold.tailSamples,
      hold.column,
    )

    // 身体与长条本身，与尾判定同一个真实时刻（`atMs` = `hold.tailTime+rawOffset`；被动到期时它们的记账键也取检测时刻，计时量仍用这个式子）。先后照官方
    // `DrawableHoldNote.cs`，两条路径不同：
    //   - 主动松手（`passiveThresholdMs` 未传，即 `handleRelease`，官方 `OnReleased` :338-360）：`Tail.UpdateResult()`
    //     同步判尾，紧接着 `Body.TriggerResult(Tail.IsHit)` 同步判身体；长条本身要等父物件下一次 `CheckForResult`
    //     （:278-293，父物件自己的 `UpdateAfterChildren` 里调用）才判。→ 尾、身体、长条本身。
    //   - 被动到期（`passiveThresholdMs` 已传，即 `finishTailForcefully`，官方 `CheckForResult` :278-293）：同一次调用里
    //     先 `ApplyMaxResult()`/`MissForcefully()`（:283/:285，长条本身），再 `Body.TriggerResult(Tail.IsHit)`（:289，身体）。
    //     → 尾、长条本身、身体。
    // 主动松手路径上尾只可能判 Meh 及以上（或不判）：尾的 meh 窗之外，输入前的被动扫描（`sweepPassiveBefore`，判据
    // `canBeHitMania`）已先把它判成被动 Miss。所以那条路径上身体与长条本身实际都是 IgnoreHit，两者的先后在结果上
    // 不可分，仍照官方排。
    // 被动到期时尾必为 Miss（`finishTailForcefully` 只传 `defaultMinResultFor`），所以那条路径上长条本身恒为
    // IgnoreMiss；身体若已判（早松手时已发过 ComboBreak）则跳过，与官方 `TriggerResult` 的 `AllJudged` 早退一致。
    const bodyAtMs = atMs
    const bodyType = capped === HitResult.Miss ? HitResult.ComboBreak : HitResult.IgnoreHit
    const holdType = capped === HitResult.Miss ? HitResult.IgnoreMiss : HitResult.IgnoreHit
    if (passiveThresholdMs === undefined) {
      if (!hold.bodyJudged) this.applyBodyJudgement(hold, bodyAtMs, bodyType)
      this.applyHoldJudgement(hold, bodyAtMs, holdType)
    } else {
      this.applyHoldJudgement(hold, bodyAtMs, holdType, passiveThresholdMs, detectedAtMs)
      if (!hold.bodyJudged) this.applyBodyJudgement(hold, bodyAtMs, bodyType, passiveThresholdMs, detectedAtMs)
    }

    this.maybeAdvanceCursor(hold.column)
  }

  private breakBodyOnce(hold: ManiaHoldState, atTimeMs: number): void {
    if (hold.bodyJudged) return
    this.applyBodyJudgement(hold, atTimeMs, HitResult.ComboBreak)
  }

  /**
   * 26 号票：`atTimeMs` 是这次判定真实发生的谱面时间——早松手时是松手那一刻（`handleRelease`
   * 传入 `timeMs`，可能远早于 `hold.tailTime`），尾判定判成 Miss/命中时是尾判定自己的真实时刻
   * （`judgeTailAndBody` 传入 `hold.tailTime+rawOffset`）。旧实现固定用 `timeOffsetMs=0`（即
   * `judgedAtMs` 恒等于 `hold.tailTime`），这对"松手时刻远早于尾判定时刻"的早松手场景是错的：
   * seek 到"早松手之后、尾判定之前"的任意 M 时，`judgedAtMs` 若仍钉在 `hold.tailTime`（>M）会
   * 把这条已经发生的 break 错误地整体撤销——与"从零只播放到 M"的状态不符（那次 break 明明已经
   * 发生过）。改成 `timeOffsetMs = atTimeMs - hold.tailTime` 让 `judgedAtMs`（=`endTimeMs+
   * timeOffsetMs`）精确等于 `atTimeMs`，与 `judgementStack.ts` 头注释"`RawTime`=ApplyResult 真正
   * 被调用时的谱面时间"这条不变量对齐。
   *
   * 身体判定（官方 `HoldNoteBodyJudgement`：满 IgnoreHit，最低 ComboBreak；`HitWindows.Empty`，上限 0）。
   * `type` 由尾判定的结果定（尾 Miss → ComboBreak，否则 IgnoreHit），或由早松手定（`breakBodyOnce` → ComboBreak）。
   * 撤销（undo）复原身体自己的两个字段；尾判定的撤销不再碰它（`bodyJudged` 不靠尾判定顺带复原）。
   */
  private applyBodyJudgement(hold: ManiaHoldState, atTimeMs: number, type: HitResult, passiveThresholdMs?: number, detectedAtMs?: number): void {
    // 26b-fix 号：原子性——先算好这次判定的记账时刻并校验，通过之前不触碰任何状态。
    // 334 号票：记账键取 `detectedAtMs`（被动到期时由 `judgeTailAndBody` 传入，与尾同一个键）；缺省为 `atTimeMs`。计时量仍用 `atTimeMs`。
    const judgedAtMs = this.deliveryKeyMs(detectedAtMs ?? atTimeMs)
    this.judgementStack.checkMonotonic(judgedAtMs)

    hold.bodyJudged = true
    hold.bodyBroken = type === HitResult.ComboBreak
    // 81：身体断（`HasHoldBreak`，`DrawableHoldNote.cs:224-225`）；身体上限 0（`HoldNoteBody.cs:20`）：处理时刻 = tailTime + min(判定时刻 - tailTime, 0)：
    // 提前松手是松手那一刻，尾漏 / 被动到期 / 强制 Miss 的判定时刻都 ≥ tailTime，即 tailTime。
    if (hold.bodyBroken) hold.bodyBrokenAtMs = hold.tailTime + Math.min(atTimeMs - hold.tailTime, 0)
    this.applyAndTrack(
      createJudgementResult({
        type,
        maxResult: HitResult.IgnoreHit,
        timeOffsetMs: atTimeMs - hold.tailTime,
        endTimeMs: hold.tailTime,
        // 官方 HoldNoteBody.cs:20：HitWindows.Empty，上限 0。
        maxJudgementOffsetMs: 0,
        // 与尾判定同一时刻（DrawableHoldNote.cs:278-291，Body.TriggerResult(Tail.IsHit) 与尾判定同步）：传入尾的被动阈值；上限 0 不钳它（见 judgementProcessedTimeMs）。
        passiveThresholdMs,
        gameplayRate: this.getGameplayRate(),
        hasHitWindows: false,
      }),
      undefined,
      judgedAtMs,
      () => {
        hold.bodyJudged = false
        hold.bodyBroken = false
        hold.bodyBrokenAtMs = null
      },
      // 身体判定不带打击音：传空表（`applyAndTrackNow` 对 `IgnoreHit` 也会把事件交给 soundListener，空表即不发声）。
      [],
      hold.column,
    )
  }

  /**
   * 长条本身的判定（官方 `HoldNote.CreateJudgement()` = `IgnoreJudgement`：满 IgnoreHit，最低 IgnoreMiss；`HitWindows.Empty`，
   * `HoldNote.cs:126-128`）。上限取尾的（`HoldNote.cs:94` 覆写 `MaximumJudgementOffset => Tail.MaximumJudgementOffset`，即
   * `TailNote.cs:23` 的 miss 窗 × `RELEASE_WINDOW_LENIENCE`，与 `judgeTailAndBody` 的尾判定同一个式子）。时刻与尾判定相同；
   * `type` 由尾判定结果定（尾命中 → IgnoreHit，否则 IgnoreMiss，见 `judgeTailAndBody`）。它只改 `resultTimeMs`（77，淡出的起点），
   * 撤销清回它并由判定栈调 ScoreProcessor/HealthProcessor 的 revertResult。判定落定时结束按住（`settleHolding`）。
   */
  private applyHoldJudgement(hold: ManiaHoldState, atTimeMs: number, type: HitResult, passiveThresholdMs?: number, detectedAtMs?: number): void {
    // 26b-fix 号：原子性——先算好这次判定的记账时刻并校验，通过之前不触碰任何状态。
    // 334 号票：记账键取 `detectedAtMs`（同上）；缺省为 `atTimeMs`。计时量（`resultTimeMs`、`timeOffsetMs`）仍用 `atTimeMs`。
    const judgedAtMs = this.deliveryKeyMs(detectedAtMs ?? atTimeMs)
    this.judgementStack.checkMonotonic(judgedAtMs)

    // 77：长条本身得到结果的时刻 = 官方 `Result.TimeAbsolute`（`JudgementResult.cs:55`），上限同下面的 `maxJudgementOffsetMs`。整条判定之后的淡出从它起算。
    const holdMaxOffsetMs = this.tailWindows.miss * RELEASE_WINDOW_LENIENCE
    hold.resultTimeMs = hold.tailTime + Math.min(atTimeMs - hold.tailTime, holdMaxOffsetMs)
    this.applyAndTrack(
      createJudgementResult({
        type,
        maxResult: HitResult.IgnoreHit,
        timeOffsetMs: atTimeMs - hold.tailTime,
        endTimeMs: hold.tailTime,
        // 官方 HoldNote.cs:94 → TailNote.cs:23：取尾的上限（与 judgeTailAndBody 的尾判定同一个式子）。
        maxJudgementOffsetMs: holdMaxOffsetMs,
        passiveThresholdMs,
        gameplayRate: this.getGameplayRate(),
        hasHitWindows: false,
      }),
      undefined,
      judgedAtMs,
      () => {
        hold.resultTimeMs = null
      },
      [],
      hold.column,
    )
    this.settleHolding(hold, atTimeMs, judgedAtMs)
  }

  /**
   * 长条本身的判定落定：结束按住（官方 `DrawableHoldNote.cs:292` 的 `CheckForResult` 与 `:301` 的 `MissForcefully`，
   * 都在判定之后 `ReportHoldState(Time.Current, false)`）。翻转记进 `holdInputLog`，与 `seekTo` 的 `recomputeHoldingState`
   * 走同一条推导路径，不另起一套（见 `holdInputLog` 字段注释）。主动松手路径（`handleRelease`）已先置假，这里是空操作。
   */
  private settleHolding(hold: ManiaHoldState, atTimeMs: number, judgedAtMs: number): void {
    if (!hold.isHolding) return
    hold.isHolding = false
    this.holdInputLog.push({ index: hold.index, timeMs: atTimeMs, deliveredAtMs: judgedAtMs, holding: false })
    noteHoldDropped(hold, atTimeMs)
  }

  private isHitResult(result: HitResult): boolean {
    switch (result) {
      case HitResult.Meh:
      case HitResult.Ok:
      case HitResult.Good:
      case HitResult.Great:
      case HitResult.Perfect:
        return true
      default:
        return false
    }
  }

  private judgeTap(tap: ManiaTapState, result: HitResult, offset: number, passiveThresholdMs?: number, detectedAtMs?: number): void {
    // 26b-fix 号：原子性——先算好这次判定的记账时刻并校验，通过之前不触碰任何状态。
    // 334 号票：被动漏判与强制 Miss 传入检测时刻 `detectedAtMs`，记账键直接取它，不取 `tap.time + offset`：后者是 `time + (T - time)`，
    // 浮点舍入后可能比 T 高 1 ulp，同批里键恰为 T 的判定排在它之后就倒序入栈。主动按下不传，照旧。
    const judgedAtMs = this.deliveryKeyMs(detectedAtMs ?? tap.time + offset)
    this.judgementStack.checkMonotonic(judgedAtMs)

    tap.judged = true
    tap.result = result
    // 77：官方 `Result.TimeAbsolute = min(RawTime, End + MaximumJudgementOffset)`（`JudgementResult.cs:55`）；上限与下面 `maxJudgementOffsetMs` 同一个值。
    tap.resultTimeMs = tap.time + Math.min(offset, this.windows.miss)
    this.judgedCount++
    this.applyAndTrack(
      createJudgementResult({
        type: result,
        maxResult: HitResult.Perfect,
        timeOffsetMs: offset,
        endTimeMs: tap.time,
        // 官方 ManiaHitObject.cs:24 → ManiaHitWindows 的 miss 窗（ManiaHitWindows.cs:17）；本地 this.windows.miss 同源。
        maxJudgementOffsetMs: this.windows.miss,
        // 被动阈值（仅 advance 到期时传入）：DrawableNote.cs:85-91 的 !CanBeHit；ManiaHitWindows.cs:105-112 允许 Meh，即 meh 窗。
        passiveThresholdMs,
        gameplayRate: this.getGameplayRate(),
        hasHitWindows: true,
      }),
      adaptiveTapKey(tap.index),
      judgedAtMs,
      () => {
        tap.judged = false
        tap.result = null
        tap.resultTimeMs = null
        this.judgedCount--
      },
      tap.samples,
      tap.column,
    )
    this.maybeAdvanceCursor(tap.column)
  }

  private judgeHead(hold: ManiaHoldState, result: HitResult, offset: number, passiveThresholdMs?: number, detectedAtMs?: number): void {
    // 26b-fix 号：原子性——先算好这次判定的记账时刻并校验，通过之前不触碰任何状态。
    // 334 号票：被动漏判与强制 Miss 传入检测时刻 `detectedAtMs`，记账键取它（同 `judgeTap`）。
    const judgedAtMs = this.deliveryKeyMs(detectedAtMs ?? hold.headTime + offset)
    this.judgementStack.checkMonotonic(judgedAtMs)

    hold.headJudged = true
    hold.headResult = result
    // 81：头判为非命中（Miss）：处理时刻 = headTime + min(offset, miss 窗)（`Result.TimeAbsolute`，`JudgementResult.cs:55`；`DrawableHoldNote.cs:222-223`）。
    // 被动判定取判 Miss 那一帧的时刻（与 77 的 `resultTimeMs` 同一约定）。
    if (!this.isHitResult(result)) hold.headMissedAtMs = hold.headTime + Math.min(offset, this.windows.miss)
    this.judgedCount++
    this.applyAndTrack(
      createJudgementResult({
        type: result,
        maxResult: HitResult.Perfect,
        timeOffsetMs: offset,
        endTimeMs: hold.headTime,
        // 官方 ManiaHitObject.cs:24 → ManiaHitWindows 的 miss 窗（ManiaHitWindows.cs:17）；长条头与单键同源，本地 this.windows.miss。
        maxJudgementOffsetMs: this.windows.miss,
        // 被动阈值（仅 advance 到期时传入）：长条头同 DrawableNote（DrawableNote.cs:85-91），即 meh 窗。
        passiveThresholdMs,
        gameplayRate: this.getGameplayRate(),
        hasHitWindows: true,
        maniaIsHeadOrTail: true,
      }),
      adaptiveHoldHeadKey(hold.index),
      judgedAtMs,
      () => {
        hold.headJudged = false
        hold.headResult = null
        hold.headMissedAtMs = null
        this.judgedCount--
      },
      // 20c 号票：头拿 `NodeSamples` 的首组（`HoldNote.cs:108`）；类型 128 的首组就是物件自己的采样（`CreateDefaultNodeSamples`）。
      hold.headSamples,
      hold.column,
    )
    // 头判定不会让长条整体离开游标——尾还没判定，见 loadBeatmap 里 columnQueues 的排队策略。
  }

  /** 26c 号票：见 `OsuRuleset.deliveryKeyMs` 同名方法注释——运行时单调不减的"投递键"，取代
   *  26b-fix 号只钳到 `lastAdvanceTimeMs` 那一版（只解决"不早于上一帧"，解决不了"同一帧间隙内
   *  两次输入互相倒序"，被 opus 核实方证伪，见 26c 号票报告"帧间乱序输入"一条：mania 和弦是
   *  这个 bug 的常规触发形状）。不改变 `timeOffsetMs`（命中窗判定/准确率统计继续用真实时刻）。 */
  private deliveryKeyMs(rawMs: number): number {
    const key = this.lastDeliveryKeyMs === null ? rawMs : Math.max(rawMs, this.lastDeliveryKeyMs)
    this.lastDeliveryKeyMs = key
    return key
  }

  /** 26 号票：`applyResult` + 入判定栈的统一封装，镜像 `OsuRuleset.applyAndTrack`/
   *  `TaikoRuleset.judge`。`adaptiveKey` 为 `undefined` 时（`ComboBreak`，`hasHitWindows:false`）
   *  跳过 Adaptive Speed 反馈，同旧版 `applyJudgement` 的 `adaptiveKey !== undefined` 判断。
   *  26b-fix 号：`judgedAtMs` 改由调用方显式传入（在自己的函数体最开头、任何状态被这次判定
   *  改动之前，已经算好并 `checkMonotonic` 过），理由同 `OsuRuleset.applyAndTrack`。
   *
   *  28b-fix 号：`samples`/`column` 是这次判定对应物件（tap/头/尾）自己的采样组与所在列——
   *  官方 mania 没有覆写 `GetSamples()`/`LoadSamples()`（taiko 才有,`DrawableTaikoHitObject.cs:
   *  122-123`），`DrawableNote`（tap/头/尾三者的基类）因此走基类 `DrawableHitObject.cs:494/612
   *  PlaySamples()`——命中时真的会响一次物件自己的采样,**叠加**在 `triggerColumnFeedback` 的
   *  按键反馈之上（同一次命中官方确实会响两次,不是本 port 的缺陷）。`isHit(jr.type)` gate 与
   *  osu!/catch 同一条件——miss 恒不发声。 */
  private applyAndTrack(jr: JudgementResult, adaptiveKey: string | undefined, judgedAtMs: number, undo: () => void, samples: readonly HitSample[], column: number): void {
    // 被动判定在 advance 帧内进批，帧末按规范时刻统一应用（根因 B）；输入判定立即应用。
    if (this.passiveBatch !== null && jr.passiveThresholdMs !== undefined) {
      this.passiveBatch.add(judgementProcessedTimeMs(jr), () => this.applyAndTrackNow(jr, adaptiveKey, judgedAtMs, undo, samples, column))
      return
    }
    this.applyAndTrackNow(jr, adaptiveKey, judgedAtMs, undo, samples, column)
  }

  private applyAndTrackNow(jr: JudgementResult, adaptiveKey: string | undefined, judgedAtMs: number, undo: () => void, samples: readonly HitSample[], column: number): void {
    // 固定顺序，对照官方 Player.cs 与 `OsuRuleset.ts` 同一条注释：HealthProcessor 先跑。
    this.tagJudgement?.(jr)
    this.healthProcessor.applyResult(jr)
    this.scoreProcessor.applyResult(jr)
    // 20h 段 3：入栈时带上列号，渲染器的判定字按列归舞台（只读，不影响撤销）。
    this.judgementStack.push({ judgedAtMs, result: jr, undo, column })
    this.onJudgementCommitted?.(judgementProcessedTimeMs(jr))
    // 28b-fix 号：`SamplePlaybackPosition`（`DrawableManiaHitObject.cs:29-36`）=
    // `HitObject.Column / playfield.TotalColumns`——不是 `triggerColumnFeedback` 那条
    // `(effectiveTotalColumns-1)` 公式（那条公式本身也已经改成不声像,见该方法注释）。
    const position = this.totalColumns > 0 ? column / this.totalColumns : 0.5
    this.soundListener?.({ kind: 'judgement', result: jr, samples: isHit(jr.type) ? samples : [], position })
    if (adaptiveKey !== undefined && jr.hasHitWindows) {
      this.feedAdaptiveSpeed(jr, adaptiveKey, jr.endTimeMs, jr.timeOffsetMs, jr.type)
    }
  }

  private maybeAdvanceCursor(column: number): void {
    const queue = this.columnQueues[column]!
    let cursor = this.columnCursor[column]!
    while (cursor < queue.length) {
      const o = queue[cursor]!
      const resolved = o.kind === 'tap' ? o.judged : o.tailJudged
      if (!resolved) break
      cursor++
    }
    this.columnCursor[column] = cursor
  }

  /**
   * 26 号票：seek——设计同 `OsuRuleset.seekTo`/`TaikoRuleset.seekTo`（判定栈 LIFO 弹出 +
   * `advance()` 单次重新推导）。多列并行是 mania 特有的形状,弹栈之后还要做两件事，两者成本都
   * 只随"物件总数"变化、不随 `targetMs` 在整曲里的绝对位置变化（与 `advance()` 本身同一个复杂度
   * 类别，不是"越往后越贵"）：
   *   1. `recomputeHoldingState`：`isHolding` 不受判定栈管辖（见 `holdInputLog` 字段注释），
   *      按记录重新推导。
   *   2. `recomputeColumnCursor`：`columnCursor` 只增不减的增量推进（`maybeAdvanceCursor`）在
   *      倒放后会指向错误（过前）的位置，必须从每列开头重新扫一遍。
   *
   * `holdInputLog` 在这里截断到 `timeMs<=targetMs`——防御性加固，形式上同 `TaikoRuleset.seekTo`
   * 对 `pressLog` 的同款截断,但**诚实地区分两者**（2026-09-13 review 实测）：`TaikoRuleset` 的
   * `recomputeSwellProgress` 是"累加计数"（`hitsSoFar++`），重复喂入会真的多算,有回归测试锁定
   * 那个具体数字；这里的 `recomputeHoldingState` 是"按 index 覆盖式取最后一次翻转值"的 Map,
   * re-feed 重放的是与历史完全相同的按键序列，重复项最终写入的还是同一个值,不会改变结果——实测
   * （`.tmp/debug-mania.mts` 式脚本）去掉这行截断，现有测试与手工场景结果都不变。保留这行只是为
   * 了内存有界（反复来回拖动不会让日志无限增长）与未来防呆，不要把它写成"修了一个已验证的 bug"。
   */
  seekTo(targetMs: number): number {
    const popped = this.judgementStack.popAbove(targetMs)
    for (const entry of popped) {
      this.scoreProcessor.revertResult(entry.result)
      this.healthProcessor.revertResult(entry.result)
      this.revertAdaptiveSpeed(entry.result)
      entry.undo()
    }
    // 26c 号票：截断键改 `deliveredAtMs`（投递键），不再用原始 `timeMs`——修"旁路输入日志与
    // 判定栈用的时间键不一致"一条，见 `holdInputLog` 字段/`recomputeHoldingState` 头注释。
    this.passiveScanFrom = 0
    this.holdInputLog = this.holdInputLog.filter((entry) => entry.deliveredAtMs <= targetMs)
    this.recomputeHoldingState(targetMs)
    this.recomputeColumnCursor()
    this.lastAdvanceTimeMs = null
    this.lastDeliveryKeyMs = null
    this.advance(targetMs)
    // 28b 号票（不改动上面的判定回退逻辑本身）：见 `TaikoRuleset.seekTo` 同款注释——按键驱动的
    // `GetMostValidObject` 缓存不受判定栈管辖，任意方向的 seek 之后清空，避免残留陈旧游标。
    for (const state of this.mostValidStates) resetMostValidObjectState(state)
    return popped.length
  }

  /** 按 `holdInputLog` 里 `deliveredAtMs<=targetMs` 的前缀，为每条长条找到"最后一次翻转"的值——
   *  `isHolding` 默认 false（从未按过）。日志本身按投递顺序（=处理顺序）升序，一次线性扫描即可
   *  ——26c 号票起改用 `deliveredAtMs` 而不是原始 `timeMs`：`deliveryKeyMs()` 保证
   *  `deliveredAtMs>=timeMs` 恒成立，`seekTo()` 已经用同一个键把日志截断过，这里的 `break` 因此
   *  是双重保险（同 `TaikoRuleset.recomputeSwellProgress` 同款注释），不依赖它才能得到正确结果。 */
  private recomputeHoldingState(targetMs: number): void {
    const lastHoldingByIndex = new Map<number, boolean>()
    // 48h：同一段前缀里，开始时刻之后第一次结束按住的时刻（`droppedHoldAtMs`，与 `noteHoldDropped` 同一判据）。
    const firstDropByIndex = new Map<number, number>()
    for (const entry of this.holdInputLog) {
      if (entry.deliveredAtMs > targetMs) break
      lastHoldingByIndex.set(entry.index, entry.holding)
      if (entry.holding || firstDropByIndex.has(entry.index)) continue
      const o = this.objects[entry.index]
      if (o?.kind === 'hold' && entry.timeMs >= o.headTime) firstDropByIndex.set(entry.index, entry.timeMs)
    }
    for (const o of this.objects) {
      if (o.kind !== 'hold') continue
      o.isHolding = lastHoldingByIndex.get(o.index) ?? false
      o.droppedHoldAtMs = firstDropByIndex.get(o.index) ?? null
    }
  }

  /** `maybeAdvanceCursor` 的从零重扫版——只在 `seekTo()` 里用，逻辑与它完全一致（"游标停在第一个
   *  未解决的物件上"），差别只是起点固定是 0 而不是"沿用上次的游标"，因为倒放会让游标需要往回退,
   *  而 `maybeAdvanceCursor` 本身不支持后退。 */
  private recomputeColumnCursor(): void {
    for (let column = 0; column < this.columnQueues.length; column++) {
      const queue = this.columnQueues[column]!
      let cursor = 0
      while (cursor < queue.length) {
        const o = queue[cursor]!
        const resolved = o.kind === 'tap' ? o.judged : o.tailJudged
        if (!resolved) break
        cursor++
      }
      this.columnCursor[column] = cursor
    }
  }

  getScoreState(): ModeRulesetScoreState {
    return {
      totalScore: this.scoreProcessor.totalScore,
      accuracy: this.scoreProcessor.accuracy,
      maximumAccuracy: this.scoreProcessor.maximumAccuracy,
      combo: this.scoreProcessor.combo,
      highestCombo: this.scoreProcessor.highestCombo,
      health: this.healthProcessor.health,
      hasFailed: this.healthProcessor.hasFailed,
      failTimeMs: this.healthProcessor.failTimeMs,
      rank: this.scoreProcessor.getRank(),
      judgedCount: this.judgedCount,
      totalCount: this.totalCount,
      // 结算页用的三样，直接透传 ScoreProcessor 已经维护的状态（不是这里新算的）。
      scoreResultCounts: this.scoreProcessor.scoreResultCounts,
      maximumResultCounts: this.scoreProcessor.maximumResultCounts,
      hitEvents: this.scoreProcessor.hitEvents,
    }
  }

  isComplete(): boolean {
    return this.judgedCount >= this.totalCount
  }

  setSoundListener(listener: RulesetSoundListener | null): void {
    this.soundListener = listener
  }

  /** 25e 段 0：见 `types.ts` `ModeRuleset.setInputListener`。 */
  setInputListener(listener: RulesetInputListener<number> | null): void {
    this.inputListener = listener
  }

  /**
   * `Column.OnPressed`→`GameplaySampleTriggerSource.Play()`（无 `HitType`/`strong` 参数的基类
   * 版本——mania 没有 taiko 那种"敲错类型/强击"概念）：`nextObject.Samples` 直接播，不做任何
   * name 替换。`GetMostValidObject` 见 `src/audio/mostValidObject.ts`，missWindowMs 用
   * `this.windows.miss`（mania Miss 判定窗）。找不到候选（这一列没有任何物件，理论上不会发生，
   * 谱面至少给这一列一个物件时才会分配到它）静默不发声。
   *
   * 28b-fix 号：`position` 恒 0.5（居中，不逐列声像）——`GameplaySampleTriggerSource.PlaySamples`
   * （`osu.Game/Rulesets/UI/GameplaySampleTriggerSource.cs:74-78`）只做 `hitSound.Samples =
   * samples; hitSound.Play()`，全文件没有任何地方写 `.Balance`。逐列声像只存在于判定通道
   * （`DrawableManiaHitObject.SamplePlaybackPosition`，见 `applyAndTrack`），按键反馈通道官方
   * 从不声像——此前 `column/(effectiveTotalColumns-1)` 是本 port 自己拍的，查无出处，已去掉。
   *
   * 28c-B 核实修复：长条头判定完、尾判定完之前按键，官方按嵌套层选中"尾"这个嵌套子物件
   * （`HoldNote.CreateNestedHitObjects`：`Tail.Samples = GetNodeSamples(Count-1)` 恒为空表，
   * 见 `judgeTailAndBody` 同一份 `CreateDefaultNodeSamples` 引用）——即头判完之后按键**不发声**，
   * 不是继续播头的采样。改用 `resolveMostValidPiece` 接入 `src/audio/mostValidObject.ts` 的
   * 嵌套层：候选整体判完（`allJudged`）才退回候选自己的 `samples`；未判完时按嵌套（头=
   * headTime/headSamples，尾=tailTime/tailSamples）取"最早一个尚未结束"的那个。tap 没有嵌套，`nested`
   * 省略即可（恒退回 `value`）。
   */
  private triggerColumnFeedback(column: number, timeMs: number): void {
    if (!this.soundListener) return
    const queue = this.columnQueues[column]
    if (!queue || queue.length === 0) return
    const state = this.mostValidStates[column]
    if (!state) return
    const candidates: MostValidPieceCandidate<readonly HitSample[]>[] = queue.map((o) =>
      o.kind === 'tap'
        ? { timeMs: o.time, allJudged: o.judged, value: o.samples }
        : {
            timeMs: o.headTime,
            allJudged: o.tailJudged,
            value: o.headSamples,
            nested: [
              { endTimeMs: o.headTime, value: o.headSamples },
              { endTimeMs: o.tailTime, value: o.tailSamples },
            ],
          },
    )
    const samples = resolveMostValidPiece(candidates, timeMs, this.windows.miss, state)
    if (samples === null) return
    this.soundListener({ kind: 'press', samples, position: 0.5 })
  }

  dispose(): void {
    this.passiveScanFrom = 0
    this.beatmapRef = null
    this.objects = []
    this.slidingHoldList = []
    this.columnQueues = []
    this.columnCursor = []
    this.judgedCount = 0
    this.totalCount = 0
    this.adaptiveSpeedState = null
    this.adaptivePrecedingEndTimes = new Map()
    this.adaptiveRatesForRewinding = new Map()
    this.lastAdvanceTimeMs = null
    this.lastDeliveryKeyMs = null
    this.externalGameplayRate = 1
    this.judgementStack.clear()
    this.holdInputLog = []
  }

  /** 22d 号票：tap 与长条头的判定窗（毫秒）的只读出口——端到端（`tests/22d-mania-rate-hit-windows.spec.ts`）经
   *  `__owGameplayRuleset` 读它，证明 DT/NC/HT/DC 让判定窗随速率缩放（同 `TaikoRuleset.hitWindowsMs`）。 */
  get hitWindowsMs(): ManiaHitWindowsMs {
    return this.windows
  }

  /** 22d 号票：长条尾的判定窗（毫秒，**未**乘放宽倍率——放宽作用在偏移上，见 `tailWindows` 字段注释）的只读出口。 */
  get holdTailHitWindowsMs(): ManiaHitWindowsMs {
    return this.tailWindows
  }

  /** 渲染器只读消费——同 `OsuRuleset.circleStates` 的接线方式。 */
  get columnObjects(): readonly ManiaColumnObject[] {
    return this.objects
  }

  /** 20c 号票：滑行音长条的列表（只读）。单测用它核对「只列滑行长条」与「派生采样只算一次」。 */
  get slidingHolds(): readonly SlidingHoldEntry[] {
    return this.slidingHoldList
  }

  /** 22h-2：当前连击（`ScoreProcessor.Combo`），无分配。HD / FI 的覆盖量与 FL 的尺寸缩放读它；`getScoreState()` 每次返回新对象，不能每帧调用。 */
  get currentCombo(): number {
    return this.scoreProcessor.combo
  }

  get stageSplit(): ManiaStageSplit {
    return this.split
  }

  /** 20h 段 3：判定栈的条数（渲染器每帧读，无分配）。栈里包括长条本身与身体的判定。 */
  get judgementCount(): number {
    return this.judgementStack.length
  }

  /**
   * 20h 段 3：判定栈第 index 条的引用（0 是栈底，越界返回 `undefined`）。渲染器每帧按下标读，不复制、不分配。
   * 字段：`column`（判定所在列）、`result`（判定结果）；处理时刻用 `judgementProcessedTimeMs(entry.result)`（订正 4，不用 `judgedAtMs`）。
   * 滤法：长条本身与身体的判定（IgnoreHit / IgnoreMiss / ComboBreak）不在这里滤，由渲染器取「最新一条出判定字的条目」时按 `judgementText` 跳过（订正 3）。
   */
  judgementAt(index: number): JudgementStackEntry | undefined {
    return this.judgementStack.at(index)
  }

  /** 22k：Constant Speed mod 是否开着（渲染器读）。 */
  get constantSpeed(): boolean {
    return this.constantSpeedOn
  }

  /** 渲染器自己从这里重新构造 `scrollAlgorithm.ts` 的定位器/`barLines.ts`——判定核心从不
   *  import 这两个模块，见类头注释。`null` 表示尚未 `loadBeatmap`。 */
  get beatmap(): Beatmap | null {
    return this.beatmapRef
  }
}
