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
// 音符提前多久出现在屏幕上纯粹是渲染层的滚动速度设置，`getRecommendedStartTimeMs` 因此不读
// 任何 AR 类字段（20 号票"已经害过人的三个陷阱"里 `DifficultyRange` 参数顺序那条对 mania 判定窗
// 仍然适用，但 preempt/AR 那条对 mania 完全不适用）。
//
// **有意的范围缩减**（未做的部分，供后续票或复核参考）：
//   - **note lock 退化成"每列独立"**：官方 `OrderedHitPolicy` 按列各自的 `HitObjectContainer`
//     工作，不同列互不影响；单列内部因为谱面合法性保证"同列物件不重叠"，`IsHittable` 的"下一个
//     物件已经开始"检查在本实现里等价于"永远瞄准本列当前游标指向的那个物件"，`HandleHit` 的
//     "命中后强制 miss 更早的未判定物件"因此天然是 no-op（游标策略保证不存在"更早的未判定物件"）
//     ——这不是省略了这条规则，是这条规则在"同列不重叠"的前提下退化成了恒成立。
//   - **头未命中后仍可重新按住去博尾判定**：官方 `beginHoldAt` 用 `-Head.HitWindows.WindowFor(Miss)`
//     做下界，本实现统一成"只要头已判定（无论命中还是自动 miss）且尾未判定，任意按下都能把
//     `isHolding` 置真"，不单独复刻头 miss 那条更紧的下界——这条路径极其边缘（先漏头、还想博尾），
//     差异只发生在"漏头之后隔了很久才重新按下"这种反常操作，写进了最终报告的"最不确定的两处"。
//   - **`HoldNoteBody` 命中（`IgnoreHit`）从不生成 `JudgementResult`**：`IgnoreHit` 对
//     `ScoreProcessor`/`HealthProcessor` 双方都是数值上的纯 no-op（`isScorable(IgnoreHit)===false`，
//     `ManiaHealthProcessor` 的表里也没有它），生成它除了让调用序列看起来更像官方之外没有任何
//     可观察效果；只有 `ComboBreak`（真正打断连击）才会真的调用处理器。

import type { Beatmap, HitObject } from '../../beatmap/types.ts'
import { totalColumnsFromCircleSize, maniaStageSplit, columnFromX, type ManiaStageSplit } from './columns.ts'
import { odToManiaHitWindows, resultForMania, canBeHitMania, type ManiaHitWindowsMs } from './hitWindows.ts'
import { HitResult, defaultMinResultFor } from '../../scoring/hitResult.ts'
import { ManiaScoreProcessor } from '../../scoring/scoreProcessor.ts'
import { ManiaHealthProcessor } from '../../scoring/healthProcessor.ts'
import { createJudgementResult, type JudgementDescriptor, type JudgementResultInit } from '../../scoring/judgementResult.ts'
import type { ModeRuleset, ModeRulesetScoreState } from '../types.ts'
import {
  createAdaptiveSpeedState,
  getRelativeRateChange,
  pushHitResult,
  stepFrame,
  computePrecedingEndTimes,
  type AdaptiveSpeedState,
} from '../../mods/adaptiveSpeedRate.ts'

/** 长条尾判定窗口的宽容倍率——官方 `TailNote.RELEASE_WINDOW_LENIENCE`。 */
const RELEASE_WINDOW_LENIENCE = 1.5

/** 与 `scrollAlgorithm.ts` 的 `DEFAULT_TIME_RANGE_MS` **数值上刻意保持一致但故意不 import**
 *  ——判定核心不能依赖任何"画在哪"的模块，哪怕只是借用它的一个常量（20 号票正文"绝不参与判定
 *  时刻"这条不变量的架构落点，见类头注释；`ManiaRuleset.test.mts` 有一条测试断言本文件源码里
 *  完全不出现 `scrollAlgorithm` 字样）。这里只是借用同一个"没有滚动速度设置面板前的默认提前量"
 *  语义粗估一个 `<= 0` 的推荐开局时间，不是真正的滚动位置计算。 */
const RECOMMENDED_LEAD_IN_MS = 1500

export interface ManiaTapState {
  readonly kind: 'tap'
  readonly column: number
  readonly time: number
  readonly index: number
  judged: boolean
  result: HitResult | null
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
  bodyJudged: boolean
  /** 是否发生过至少一次"提前松手"——决定尾判定是否要封顶到 Meh（官方 `GetCappedResult`）。 */
  bodyBroken: boolean
  /** 供渲染层读取的可视状态：这一列此刻是否处于"正在按住"。 */
  isHolding: boolean
}

export type ManiaColumnObject = ManiaTapState | ManiaHoldState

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

export class ManiaRuleset implements ModeRuleset {
  private beatmapRef: Beatmap | null = null
  private windows: ManiaHitWindowsMs = odToManiaHitWindows(5)
  private split: ManiaStageSplit = { perStageColumns: 4, stageCount: 1, effectiveTotalColumns: 4 }

  private objects: ManiaColumnObject[] = []
  private columnQueues: ManiaColumnObject[][] = []
  private columnCursor: number[] = []
  private firstObjectTimeMs = 0

  private judgedCount = 0
  private totalCount = 0

  private scoreProcessor = new ManiaScoreProcessor()
  private healthProcessor = new ManiaHealthProcessor(0, 0)
  /** 23b 号票：`setGameplayRate` 推入的当前速率，见 `OsuRuleset.ts` 同名字段注释。 */
  private externalGameplayRate = 1
  private adaptiveSpeedState: AdaptiveSpeedState | null = null
  private lastAdvanceTimeMs: number | null = null
  /** 对应官方 `ModAdaptiveSpeed.precedingEndTimes`——tap/长条头/长条尾都参与（`applyJudgement`
   *  的 `hasHitWindows = maxResult !== HitResult.IgnoreHit`，三者的 `maxResult` 都是 `Perfect`）。
   *  长条头尾共享同一个 `ManiaHoldState` 引用，不能都拿它当 Map 键（会互相覆盖），因此这里不用
   *  物件引用本身当键，改用 `index`+部位拼出的字符串键（`tapKey`/`holdHeadKey`/`holdTailKey`），
   *  build 阶段与判定阶段各自独立算出同一个字符串，不依赖共享的对象引用。 */
  private adaptivePrecedingEndTimes: Map<string, number> = new Map()

  loadBeatmap(beatmap: Beatmap): void {
    this.beatmapRef = beatmap
    this.windows = odToManiaHitWindows(beatmap.difficulty.overallDifficulty)

    const totalColumnsFromCS = totalColumnsFromCircleSize(beatmap.difficulty.circleSize)
    this.split = maniaStageSplit(totalColumnsFromCS)

    const objects: ManiaColumnObject[] = []
    const columnQueues: ManiaColumnObject[][] = Array.from({ length: this.split.effectiveTotalColumns }, () => [])
    let index = 0
    for (const object of beatmap.hitObjects) {
      const column = columnFromX(object.x, this.split.effectiveTotalColumns)
      const unit = this.toColumnObject(object, column, index++)
      objects.push(unit)
      columnQueues[column]!.push(unit)
    }

    this.objects = objects
    this.columnQueues = columnQueues
    this.columnCursor = new Array(this.split.effectiveTotalColumns).fill(0)
    this.firstObjectTimeMs = beatmap.hitObjects.length > 0 ? beatmap.hitObjects[0]!.time : 0

    this.totalCount = objects.reduce((sum, o) => sum + (o.kind === 'tap' ? 1 : 2), 0)
    this.judgedCount = 0

    const descriptors = this.buildDescriptors(objects)
    this.scoreProcessor = new ManiaScoreProcessor()
    this.scoreProcessor.applyBeatmap(descriptors)

    // drainStartTime = 第一个物件的开始时间，对照官方 Player.cs（与 OsuRuleset 同一条注释）。
    // mania 掉血速率恒为 0（`ManiaHealthProcessor.computeDrainRate` override），这里仍然要跑一遍
    // 拟合搜索——目的不是拿掉血率，是拿副产的 `hpMultiplierNormal`，见 healthProcessor.ts 头注释
    // 与本模块类头引用的官方源码。
    this.healthProcessor = new ManiaHealthProcessor(this.firstObjectTimeMs, 0)
    // NoFail 等价否决：真正的失败流程属于 21 号票，同 `OsuRuleset.ts` 的范围缩减理由。
    this.healthProcessor.applyBeatmap(descriptors, { hpSetting: beatmap.difficulty.hpDrainRate })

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
    this.adaptiveSpeedState = null
    this.lastAdvanceTimeMs = null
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
   *  时（ComboBreak 等 `hasHitWindows:false` 的判定不会传 key）是 no-op。 */
  private feedAdaptiveSpeed(adaptiveKey: string, endTimeMs: number, timeOffsetMs: number, result: HitResult): void {
    if (!this.adaptiveSpeedState) return
    const precedingEndTimeMs = this.adaptivePrecedingEndTimes.get(adaptiveKey)
    if (precedingEndTimeMs === undefined) return
    const relativeRateChange = getRelativeRateChange({
      isHit: this.isHitResult(result),
      hitObjectEndTimeMs: endTimeMs,
      precedingEndTimeMs,
      timeAbsoluteMs: endTimeMs + timeOffsetMs,
    })
    this.adaptiveSpeedState = pushHitResult(this.adaptiveSpeedState, relativeRateChange).state
  }

  private toColumnObject(object: HitObject, column: number, index: number): ManiaColumnObject {
    if (object.kind === 'maniaHold') {
      return {
        kind: 'hold',
        column,
        headTime: object.time,
        tailTime: object.endTime,
        index,
        headJudged: false,
        headResult: null,
        tailJudged: false,
        tailResult: null,
        bodyJudged: false,
        bodyBroken: false,
        isHolding: false,
      }
    }
    return { kind: 'tap', column, time: object.time, index, judged: false, result: null }
  }

  /** 按判定发生时刻（头=开始时间，尾=结束时间）排序——mania 多列同时出判定是常态，`ScoreProcessor`/
   *  `HealthProcessor` 的 `applyBeatmap` 模拟需要按真实判定顺序喂，不是按物件在谱面里的原始顺序
   *  （原始顺序里尾可能排在别的物件的头之前，取决于长条长度）。`HoldNoteBody` 不参与模拟，
   *  见类头注释。 */
  private buildDescriptors(objects: readonly ManiaColumnObject[]): JudgementDescriptor[] {
    const descriptors: JudgementDescriptor[] = []
    for (const o of objects) {
      if (o.kind === 'tap') {
        descriptors.push({ maxResult: HitResult.Perfect, hasHitWindows: true, endTimeMs: o.time, gameplayRate: 1 })
      } else {
        descriptors.push({ maxResult: HitResult.Perfect, hasHitWindows: true, endTimeMs: o.headTime, gameplayRate: 1, maniaIsHeadOrTail: true })
        descriptors.push({ maxResult: HitResult.Perfect, hasHitWindows: true, endTimeMs: o.tailTime, gameplayRate: 1, maniaIsHeadOrTail: true })
      }
    }
    descriptors.sort((a, b) => (a.endTimeMs ?? 0) - (b.endTimeMs ?? 0))
    return descriptors
  }

  /** mania 没有 AR/preempt——第一个物件需要多久才会滚动进画面纯粹是渲染层的滚动速度设置，
   *  这里用固定默认时间范围（`scrollAlgorithm.ts` 的 `DEFAULT_TIME_RANGE_MS`）粗略估计，
   *  恒 `<= 0`，供 `AudioClock.play()` 的负数谱面时间消费。 */
  getRecommendedStartTimeMs(): number {
    if (this.objects.length === 0) return 0
    return Math.min(0, this.firstObjectTimeMs - RECOMMENDED_LEAD_IN_MS)
  }

  advance(trackTimeMs: number): void {
    if (this.adaptiveSpeedState) {
      const elapsedMs = this.lastAdvanceTimeMs === null ? 0 : trackTimeMs - this.lastAdvanceTimeMs
      this.adaptiveSpeedState = stepFrame(this.adaptiveSpeedState, elapsedMs)
    }
    this.lastAdvanceTimeMs = trackTimeMs

    for (const o of this.objects) {
      if (o.kind === 'tap') {
        if (o.judged) continue
        if (!canBeHitMania(trackTimeMs - o.time, this.windows)) {
          this.judgeTap(o, defaultMinResultFor(HitResult.Perfect), trackTimeMs - o.time)
        }
        continue
      }

      if (!o.headJudged) {
        if (!canBeHitMania(trackTimeMs - o.headTime, this.windows)) {
          this.judgeHead(o, defaultMinResultFor(HitResult.Perfect), trackTimeMs - o.headTime)
        }
        continue
      }
      if (!o.tailJudged) {
        const scaledOffset = (trackTimeMs - o.tailTime) / RELEASE_WINDOW_LENIENCE
        if (!canBeHitMania(scaledOffset, this.windows)) {
          this.finishTailForcefully(o, trackTimeMs - o.tailTime)
        }
      }
    }
  }

  applyInput(input: ManiaInputEvent): void {
    const { column, action, timeMs } = input
    if (column < 0 || column >= this.split.effectiveTotalColumns) return
    const queue = this.columnQueues[column]!
    const current = queue[this.columnCursor[column]!]
    if (!current) return

    if (action === 'press') this.handlePress(column, current, queue, timeMs)
    else this.handleRelease(current, timeMs)
  }

  private handlePress(column: number, current: ManiaColumnObject, queue: readonly ManiaColumnObject[], timeMs: number): void {
    // 恢复一个"头已判定、尾未判定"的长条——重新按住继续博尾判定（范围缩减：见类头注释）。
    if (current.kind === 'hold' && current.headJudged && !current.tailJudged) {
      current.isHolding = true
      return
    }

    // note lock（本模式退化成"每列独立"，见类头注释）：本列下一个物件已经开始，说明这次按下
    // 已经晚到了，不再瞄准游标指向的这个物件（它会被 `advance()` 自然自动 miss）。
    const next = queue[this.columnCursor[column]! + 1]
    const nextStartTime = next ? (next.kind === 'tap' ? next.time : next.headTime) : null
    if (nextStartTime !== null && timeMs >= nextStartTime) return

    if (current.kind === 'tap') {
      if (current.judged) return
      const offset = timeMs - current.time
      const result = resultForMania(offset, this.windows)
      if (result === HitResult.None) return
      this.judgeTap(current, result, offset)
    } else {
      if (current.headJudged) return
      const offset = timeMs - current.headTime
      const result = resultForMania(offset, this.windows)
      if (result === HitResult.None) return
      this.judgeHead(current, result, offset)
      current.isHolding = true
    }
  }

  private handleRelease(current: ManiaColumnObject, timeMs: number): void {
    if (current.kind !== 'hold' || !current.isHolding) return
    current.isHolding = false

    const rawOffset = timeMs - current.tailTime
    const scaledOffset = rawOffset / RELEASE_WINDOW_LENIENCE
    const result = resultForMania(scaledOffset, this.windows)

    if (result === HitResult.None) {
      // 太早——尾维持未判定，留给之后重新按住再博一次，或者 advance() 到期自动 miss。
      // 长条已经"松过一次"，body 记一次 ComboBreak（只记一次，见类头注释）。
      this.breakBodyOnce(current)
      return
    }

    this.judgeTailAndBody(current, result, rawOffset)
  }

  /** 长条尾到期仍未判定——`advance()` 的被动路径，等价官方 `!userTriggered` 分支。 */
  private finishTailForcefully(hold: ManiaHoldState, rawOffset: number): void {
    this.judgeTailAndBody(hold, defaultMinResultFor(HitResult.Perfect), rawOffset)
  }

  private judgeTailAndBody(hold: ManiaHoldState, result: HitResult, rawOffset: number): void {
    const headWasHit = hold.headResult !== null && this.isHitResult(hold.headResult)
    const hasBreak = !headWasHit || hold.bodyBroken
    const capped = result > HitResult.Meh && hasBreak ? HitResult.Meh : result

    hold.tailJudged = true
    hold.tailResult = capped
    this.judgedCount++
    this.applyJudgement(capped, HitResult.Perfect, rawOffset, hold.tailTime, true, adaptiveHoldTailKey(hold.index))

    if (!hold.bodyJudged) {
      if (capped === HitResult.Miss) {
        this.applyBodyComboBreak(hold)
      } else {
        // 官方 IgnoreHit：数值上纯 no-op，见类头注释，不生成 JudgementResult。
        hold.bodyJudged = true
      }
    }

    this.maybeAdvanceCursor(hold.column)
  }

  private breakBodyOnce(hold: ManiaHoldState): void {
    if (hold.bodyJudged) return
    this.applyBodyComboBreak(hold)
  }

  private applyBodyComboBreak(hold: ManiaHoldState): void {
    hold.bodyJudged = true
    hold.bodyBroken = true
    this.applyJudgement(HitResult.ComboBreak, HitResult.IgnoreHit, 0, hold.tailTime, false)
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

  private judgeTap(tap: ManiaTapState, result: HitResult, offset: number): void {
    tap.judged = true
    tap.result = result
    this.judgedCount++
    this.applyJudgement(result, HitResult.Perfect, offset, tap.time, false, adaptiveTapKey(tap.index))
    this.maybeAdvanceCursor(tap.column)
  }

  private judgeHead(hold: ManiaHoldState, result: HitResult, offset: number): void {
    hold.headJudged = true
    hold.headResult = result
    this.judgedCount++
    this.applyJudgement(result, HitResult.Perfect, offset, hold.headTime, true, adaptiveHoldHeadKey(hold.index))
    // 头判定不会让长条整体离开游标——尾还没判定，见 loadBeatmap 里 columnQueues 的排队策略。
  }

  private applyJudgement(
    result: HitResult,
    maxResult: HitResult,
    timeOffsetMs: number,
    endTimeMs: number,
    maniaIsHeadOrTail: boolean,
    adaptiveKey?: string,
  ): void {
    const init: JudgementResultInit = {
      type: result,
      maxResult,
      timeOffsetMs,
      endTimeMs,
      gameplayRate: this.getGameplayRate(),
      hasHitWindows: maxResult !== HitResult.IgnoreHit,
      maniaIsHeadOrTail,
    }
    const judgementResult = createJudgementResult(init)
    // 固定顺序，对照官方 Player.cs 与 `OsuRuleset.ts` 同一条注释：HealthProcessor 先跑。
    this.healthProcessor.applyResult(judgementResult)
    this.scoreProcessor.applyResult(judgementResult)
    if (adaptiveKey !== undefined && init.hasHitWindows) {
      this.feedAdaptiveSpeed(adaptiveKey, endTimeMs, timeOffsetMs, result)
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

  getScoreState(): ModeRulesetScoreState {
    return {
      totalScore: this.scoreProcessor.totalScore,
      accuracy: this.scoreProcessor.accuracy,
      maximumAccuracy: this.scoreProcessor.maximumAccuracy,
      combo: this.scoreProcessor.combo,
      highestCombo: this.scoreProcessor.highestCombo,
      health: this.healthProcessor.health,
      hasFailed: this.healthProcessor.hasFailed,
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

  dispose(): void {
    this.beatmapRef = null
    this.objects = []
    this.columnQueues = []
    this.columnCursor = []
    this.judgedCount = 0
    this.totalCount = 0
    this.adaptiveSpeedState = null
    this.adaptivePrecedingEndTimes = new Map()
    this.lastAdvanceTimeMs = null
    this.externalGameplayRate = 1
  }

  /** 渲染器只读消费——同 `OsuRuleset.circleStates` 的接线方式。 */
  get columnObjects(): readonly ManiaColumnObject[] {
    return this.objects
  }

  get stageSplit(): ManiaStageSplit {
    return this.split
  }

  /** 渲染器自己从这里重新构造 `scrollAlgorithm.ts` 的定位器/`barLines.ts`——判定核心从不
   *  import 这两个模块，见类头注释。`null` 表示尚未 `loadBeatmap`。 */
  get beatmap(): Beatmap | null {
    return this.beatmapRef
  }
}
