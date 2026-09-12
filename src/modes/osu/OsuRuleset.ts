// osu!standard 的判定核心：纯逻辑，不 import pixi/DOM——`npm run check` 的 `test:unit` 要在 Node
// 里直接加载它（见同目录 `OsuRuleset.test.mts`），渲染是另一个模块（`OsuPlayfieldRenderer.ts`）的
// 职责，两者只通过 `circleStates`/`sliderStates`/`spinnerStates` 这类只读快照打交道。
//
// 16 号票只做命中圈；17 号票（本票）在此基础上补滑条与转盘。判定语义逐字对照官方源码
// （`git show pinned-b11b274d:<path>` 只读核对）：
//   - `osu.Game.Rulesets.Osu/Objects/Drawables/DrawableHitCircle.cs`（`CheckForResult`/`ResultFor`）
//   - `osu.Game.Rulesets.Osu/Objects/Drawables/DrawableSliderHead.cs`（滑条头 = 普通命中圈，
//     非 classic 行为下不覆写 `ResultFor`——本票只做非 classic，`hitResult.ts` 的
//     `HitResult.SliderTailHit` 头注释已经把这条选择写死）
//   - `osu.Game.Rulesets.Osu/Objects/Drawables/SliderInputManager.cs`（`TryJudgeNestedObject`/
//     `PostProcessHeadJudgement`/`updateTracking`/`IsMouseInFollowArea`——tick/repeat/tail 的判定
//     与"晚按头之后批量追认/miss"全部来自这里）
//   - `osu.Game/Rulesets/Objects/SliderEventGenerator.cs`（嵌套物件生成，移植在 `sliderObjects.ts`）
//   - `osu.Game.Rulesets.Osu/Objects/Drawables/DrawableSpinner.cs` + `SpinnerRotationTracker.cs` +
//     `SpinnerSpinHistory.cs` + `Skinning/Default/SpinnerSpmCalculator.cs`（转盘旋转累积/RPM/判定）
//   - `osu.Game.Rulesets.Osu/Objects/Spinner.cs`（SpinsRequired/MaximumBonusSpins 换算）
// 与 `osu.Game/Rulesets/Scoring/HitWindows.cs`（`ResultFor`/`CanBeHit`/`LowestSuccessfulHitResult`）。
//
// AR→preempt / OD→命中窗口 / CS→半径 全部经 `src/difficulty/difficultyRanges.ts`——单一映射来源
// （12/16 号票已建好，float32 建模）。
//
// **光标是"采样函数"，不是快照**（17 号票正文，`cursorTrack.ts`）：`advance(trackTimeMs)` 单次
// 调用可能跨越多个真实指针采样点（低帧率/卡顿时一次要追上好几个到期的嵌套物件），滑条 tick/
// 折返/尾与转盘旋转子步都按"该物件自己到期的那个历史时刻"查询光标位置/按下状态，不是"这一帧
// 读到的最新快照"——这是比官方逐帧 `Update()` 快照更精确的实现，官方本身也没有这一位的数值
// golden（`SliderEventGenerator`/`PathApproximator` 都只有自洽性回归，见 17 号票正文），
// 这里的加强不构成"偏离数值 parity"，因为压根没有可比的数值 parity 基线。
//
// **有意的范围缩减**（延续 16 号票同款范围声明，21 号票收口）：
//   - `osuComboGroup`/`osuIsUnhitSliderTail` 仍然不传给 `JudgementResult`——`OsuHealthProcessor`
//     因此拿不到连击组末端奖励血量，掉血模型比官方略保守（血只会更低不会更高）。`osuSliderPart`
//     照传（tick 用 'tick'，折返/尾用 'end'，见 `healthProcessor.ts` 的分档表）。
//   - 失败流程由 21 号票落地：16 号票时期那行 `addFailVeto(() => false)`（等价 NoFail 的占位，
//     用来让曳光弹阶段永不失败）**已移除**，血量归零现在会真的判定失败。
//   - 滑条容器自身的 `OsuIgnoreJudgement`（非 classic 行为下 MaxResult=IgnoreHit）**不建模**：
//     `IgnoreHit`/`IgnoreMiss` 都不落在 `isScorable` 的可计分区间内，`defaultHealthIncreaseFor`
//     对它们也返回 0——对总分/准确率/血量三者的贡献恒为零，省略它不改变任何可观察指标，
//     只是少了一条"逻辑上存在但数值上必然是 0"的判定记录。
//   - "晚按头之后同一按键需要保持不放才能继续跟踪"那条反作弊细节（`SliderInputManager` 的
//     `timeToAcceptAnyKeyAfter`/"必须是同一个按键"）不建模：本票把"任意来源的按下"（鼠标左右键、
//     Z/X 键）合并成一个布尔"是否处于按下状态"，不区分具体按键——这是一处已知的、非 parity 相关
//     的简化（防作弊边界情况，不影响正常演奏的判定结果）。

import type { Beatmap, HitObject } from '../../beatmap/types.ts'
import { computeStacking } from '../../beatmap/stacking.ts'
import { positionAtProgress, type SliderGeometry } from '../../beatmap/sliderPath.ts'
import {
  arToPreemptMs,
  preemptToFadeInMs,
  csToRadius,
  csToScale,
  odToHitWindows,
  MISS_WINDOW_MS,
  type OsuHitWindowsMs,
} from '../../difficulty/difficultyRanges.ts'
import { difficultyRange } from '../../scoring/difficultyInterpolation.ts'
import { HitResult, defaultMinResultFor, isHit } from '../../scoring/hitResult.ts'
import { OsuScoreProcessor } from '../../scoring/scoreProcessor.ts'
import { OsuHealthProcessor } from '../../scoring/healthProcessor.ts'
import { createJudgementResult, type JudgementDescriptor, type JudgementResult, type JudgementResultInit } from '../../scoring/judgementResult.ts'
import { buildSliderModel, sliderNestedRelativePosition } from './sliderObjects.ts'
import { CursorTrack } from './cursorTrack.ts'
import type { ModeRuleset, ModeRulesetScoreState } from '../types.ts'
import {
  createAdaptiveSpeedState,
  getRelativeRateChange,
  pushHitResult,
  stepFrame,
  computePrecedingEndTimes,
  type AdaptiveSpeedState,
} from '../../mods/adaptiveSpeedRate.ts'

/** 官方 `OsuHitObject.StackOffset => StackHeight * Scale * -6.4f`——两个分量（x/y）用同一个标量，
 *  对角线方向的错位。渲染与判定必须读同一个已经加过这份偏移的坐标，不能各算各的。 */
const STACK_OFFSET_MULTIPLIER = -6.4

/** 官方 `DrawableSliderBall.FOLLOW_AREA`：跟随圈半径 = 命中圈半径 × 2.4。 */
const FOLLOW_AREA = 2.4

/** 官方 `SliderEventGenerator.TAIL_LENIENCY`：滑条尾允许在名义结束时间前这么多毫秒就被追认命中，
 *  但不能提前判 miss（miss 仍然要等到 `timeOffset >= 0`，见 `advanceSlider` 头注释）。 */
const TAIL_LENIENCY_MS = -36

/** 转盘 RPM 窗口（`SpinnerSpmCalculator.spm_count_duration`），仅用于 HUD 显示，无判定意义。 */
const RPM_WINDOW_MS = 595

/** 光标采样缓冲的裁剪安全余量——早于"当前推进到的时间 - 这个值"的采样不会再被查询
 *  （本票不支持 Q12 判定回退/倒放，见 16 号票同款范围声明）。 */
const CURSOR_TRIM_SAFETY_MS = 5000

export interface OsuCircleState {
  readonly index: number
  readonly time: number
  /** 已加堆叠偏移的最终判定/渲染坐标（osu!pixels，512x384 空间）。 */
  readonly x: number
  readonly y: number
  readonly radius: number
  readonly preemptMs: number
  readonly fadeInMs: number
  readonly windows: OsuHitWindowsMs
  /** 连击色序号（从 0 起，未做 8 色取模——`defaultSkin.getComboColour` 自己处理任意非负整数的
   *  循环取色）。 */
  readonly comboIndex: number
  judged: boolean
  result: HitResult | null
  /** 非 null 时本条目其实是某个滑条的头（`SliderHeadCircle`）——渲染仍然把它当普通命中圈画
   *  （官方 `DrawableSliderHead` 就是 `DrawableHitCircle` 的子类，外观相同），判定侧用这个反向
   *  引用触发滑条专属后续处理（`postProcessHeadJudgement`、解锁嵌套物件判定）。构造后只读，
   *  不是真正 immutable（`loadBeatmap` 里先建 head 再建 slider，随后原地赋值一次）。 */
  sliderRef: OsuSliderState | null
}

export type SliderNestedKind = 'tick' | 'repeat' | 'tail'

export interface OsuSliderNestedState {
  readonly kind: SliderNestedKind
  /** 名义到期时间（毫秒）——tick/repeat 是判定发生的准确时刻，tail 是滑条名义结束时间
   *  （真正的判定时刻可以早到 `time + TAIL_LENIENCY_MS`，见 `advanceSlider`）。 */
  readonly time: number
  readonly x: number
  readonly y: number
  judged: boolean
  result: HitResult | null
}

export interface OsuSliderState {
  readonly index: number
  readonly startTime: number
  readonly endTime: number
  readonly radius: number
  /** 跟随圈半径 = radius * FOLLOW_AREA，供渲染画跟随圈、判定测跟踪范围共用同一个数。 */
  readonly followRadius: number
  readonly preemptMs: number
  readonly fadeInMs: number
  readonly comboIndex: number
  /** 折线化后的路径点，已加堆叠偏移，供渲染画滑条主体（snaking 由渲染器自己按时间截取前缀）。 */
  readonly pathPoints: readonly { x: number; y: number }[]
  readonly spanDuration: number
  readonly spanCount: number
  readonly head: OsuCircleState
  /** tick/repeat/tail，按时间升序（不含 head——head 单独在 `circleStates` 里，与普通圆圈同款渲染）。 */
  readonly nested: readonly OsuSliderNestedState[]
  /** 滑条曲线几何（相对头部的坐标），`ballPositionAt` 用它求任意时刻的球体位置。 */
  readonly geometry: SliderGeometry
  /** 当前是否处于跟踪状态——每次 `advance()` 更新，供渲染器决定跟随圈是否高亮/滑条球是否显示。
   *  纯展示用途，不驱动判定本身（判定按各嵌套物件自己到期的历史时刻单独查询，见文件头注释）。 */
  tracking: boolean
}

type SpinnerTickKind = 'normal' | 'bonus'

export interface OsuSpinnerTickState {
  readonly kind: SpinnerTickKind
  /** 仅用于 HP 掉血拟合的时间排序（官方 `SpinnerTick.StartTime = startTime + (i+1)/totalSpins*Duration`），
   *  不驱动判定——判定完全由"完成了第几个整圈"触发，见 `onSpinnerSpinCompleted`。 */
  readonly nominalTime: number
  judged: boolean
  result: HitResult | null
}

export interface OsuSpinnerState {
  readonly index: number
  readonly startTime: number
  readonly endTime: number
  readonly x: number
  readonly y: number
  readonly preemptMs: number
  readonly comboIndex: number
  readonly spinsRequired: number
  readonly maximumBonusSpins: number
  readonly ticks: readonly OsuSpinnerTickState[]
  totalRotationDeg: number
  /** 转/分钟，窗口平均（`SpinnerSpmCalculator`），仅供 HUD 展示，无 golden、无判定意义。 */
  rpm: number
  judged: boolean
  result: HitResult | null
  /** 内部推进状态——不是渲染/测试的公开契约，但没有必要另开一个私有 Map，直接放在状态对象上
   *  跟着 `sliders`/`spinners` 数组一起被 `dispose()` 整体丢弃即可。 */
  processedUntilMs: number
  /** 已经积分过的最后一个光标采样的 `CursorTrack` 序号（-1 = 还没消费过任何采样）。
   *  **不能用 `processedUntilMs` 代替它**——见 `cursorTrack.ts` `samplesAfterSeq` 的注释。 */
  consumedCursorSeq: number
  lastAngleDeg: number | null
  accumulatedRotationSinceCompletion: number
  maxAbsRotationSinceCompletion: number
  completedFullSpins: number
  rpmRecords: Array<{ rotation: number; time: number }>
}

/** 一次判定类输入：'down' 是点击/按键按下（默认——`{x,y,timeMs}` 不带 `kind` 时按 'down' 处理，
 *  保持与 16 号票既有调用点/测试的向后兼容），'move'/'up' 是滑条跟踪与转盘旋转需要的连续光标
 *  信息。`x`/`y` 已经过坐标变换、落在 osu!pixel 判定坐标系（512x384）里；`timeMs` 是这次输入
 *  实际发生的谱面时间（已按 02 号票的时基收口点/墙钟排队延迟回推过）。
 *
 *  **本票范围内 `InputCapture`/`Gameplay.svelte` 还没有产出 'move'/'up' 事件**——这是留给 leader
 *  接线的接口扩展，具体改动写在本票最终报告里，不在这里动手（17 号票不拥有 `src/engine/`/
 *  `src/screens/`）。 */
export interface OsuInputEvent {
  kind?: 'down' | 'move' | 'up'
  x: number
  y: number
  timeMs: number
}

function resultFor(timeOffsetMs: number, windows: OsuHitWindowsMs): HitResult {
  const t = Math.abs(timeOffsetMs)
  if (t <= windows.great) return HitResult.Great
  if (t <= windows.ok) return HitResult.Ok
  if (t <= windows.meh) return HitResult.Meh
  if (t <= MISS_WINDOW_MS) return HitResult.Miss
  return HitResult.None
}

function canBeHit(timeOffsetMs: number, windows: OsuHitWindowsMs): boolean {
  return timeOffsetMs <= windows.meh
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0
  return Math.max(0, Math.min(1, v))
}

export class OsuRuleset implements ModeRuleset {
  private circles: OsuCircleState[] = [] // 普通圆圈 + 滑条头，按时间升序（note lock 的判定范围）
  private sliders: OsuSliderState[] = []
  private spinners: OsuSpinnerState[] = []
  private judgedCount = 0
  private totalJudgeableCount = 0
  private cursor = new CursorTrack()
  private scoreProcessor = new OsuScoreProcessor()
  private healthProcessor = new OsuHealthProcessor(0, 0)
  /** 23b 号票：由 `Gameplay.svelte` 每帧 `setGameplayRate()` 推入的当前速率——Adaptive Speed
   *  启用后不再读它（`getGameplayRate()` 改读 `adaptiveSpeedState.speedChange`），但仍然接受
   *  写入（无害的死写），不需要为了忽略它而在调用方加特判。 */
  private externalGameplayRate = 1
  /** 非 null 表示 Adaptive Speed 已启用，见 `enableAdaptiveSpeed()`。 */
  private adaptiveSpeedState: AdaptiveSpeedState | null = null
  /** Adaptive Speed 帧间阻尼演进需要的"上一帧谱面时间"——首帧（`null`）不演进，等价官方
   *  `Update(Playfield)` 第一次调用时 `ElapsedFrameTime` 恒为 0 的边界。 */
  private lastAdvanceTimeMs: number | null = null
  /** 对应官方 `ModAdaptiveSpeed.precedingEndTimes`：只登记 `hasHitWindows` 的物件（圆圈/滑条头，
   *  见 `judgeCircle` 调用点），键就是 `OsuCircleState` 引用本身——`loadBeatmap` 时随 `circles`
   *  一起建好，不随 Adaptive Speed 是否启用而变化（启用与否只影响要不要读它）。 */
  private adaptivePrecedingEndTimes: Map<OsuCircleState, number> = new Map()

  loadBeatmap(beatmap: Beatmap): void {
    const scale = csToScale(beatmap.difficulty.circleSize)
    const radius = csToRadius(beatmap.difficulty.circleSize)
    const preemptMs = arToPreemptMs(beatmap.difficulty.approachRate)
    const fadeInMs = preemptToFadeInMs(preemptMs)
    const windows = odToHitWindows(beatmap.difficulty.overallDifficulty)
    const od = beatmap.difficulty.overallDifficulty

    const comboIndexByObject = new Map<HitObject, number>()
    let comboIndexCursor = -1
    for (let i = 0; i < beatmap.hitObjects.length; i++) {
      const object = beatmap.hitObjects[i]!
      if (i === 0) comboIndexCursor = 0
      else if (object.newCombo) comboIndexCursor += 1 + object.comboColourSkip
      comboIndexByObject.set(object, comboIndexCursor)
    }

    const stackedAll = computeStacking(beatmap)
    const circles: OsuCircleState[] = []
    const sliders: OsuSliderState[] = []
    const spinners: OsuSpinnerState[] = []
    const descriptors: JudgementDescriptor[] = []
    let clickIndex = 0
    let sliderIndex = 0
    let spinnerIndex = 0

    for (const { object, stackHeight } of stackedAll) {
      const comboIndex = comboIndexByObject.get(object) ?? 0

      if (object.kind === 'circle') {
        const stackOffset = stackHeight * scale * STACK_OFFSET_MULTIPLIER
        const c: OsuCircleState = {
          index: clickIndex++,
          time: object.time,
          x: object.x + stackOffset,
          y: object.y + stackOffset,
          radius,
          preemptMs,
          fadeInMs,
          windows,
          comboIndex,
          judged: false,
          result: null,
          sliderRef: null,
        }
        circles.push(c)
        descriptors.push({ maxResult: HitResult.Great, hasHitWindows: true, endTimeMs: c.time, gameplayRate: 1 })
      } else if (object.kind === 'slider') {
        const model = buildSliderModel(beatmap, object)
        const stackOffset = stackHeight * scale * STACK_OFFSET_MULTIPLIER
        const headX = object.x + stackOffset
        const headY = object.y + stackOffset

        const head: OsuCircleState = {
          index: clickIndex++,
          time: model.startTime,
          x: headX,
          y: headY,
          radius,
          preemptMs,
          fadeInMs,
          windows,
          comboIndex,
          judged: false,
          result: null,
          sliderRef: null,
        }

        const pathPoints = model.geometry.calculatedPath.map((p) => ({ x: headX + p.x, y: headY + p.y }))
        const nested: OsuSliderNestedState[] = []
        for (const e of model.nested) {
          if (e.kind === 'head') continue
          const rel = sliderNestedRelativePosition(model, e.pathProgress)
          nested.push({ kind: e.kind, time: e.time, x: headX + rel.x, y: headY + rel.y, judged: false, result: null })
        }

        const slider: OsuSliderState = {
          index: sliderIndex++,
          startTime: model.startTime,
          endTime: model.endTime,
          radius,
          followRadius: radius * FOLLOW_AREA,
          preemptMs,
          fadeInMs,
          comboIndex,
          pathPoints,
          spanDuration: model.spanDuration,
          spanCount: model.spanCount,
          head,
          nested,
          geometry: model.geometry,
          tracking: false,
        }
        head.sliderRef = slider

        circles.push(head)
        sliders.push(slider)
        descriptors.push({ maxResult: HitResult.Great, hasHitWindows: true, endTimeMs: head.time, gameplayRate: 1 })
        for (const n of nested) {
          const maxResult = n.kind === 'tail' ? HitResult.SliderTailHit : HitResult.LargeTickHit
          descriptors.push({
            maxResult,
            hasHitWindows: false,
            endTimeMs: n.time,
            gameplayRate: 1,
            osuSliderPart: n.kind === 'tick' ? 'tick' : 'end',
          })
        }
      } else if (object.kind === 'spinner') {
        const duration = Math.max(0, object.endTime - object.time)
        const durationSec = duration / 1000
        const durationError = 0.0001
        const minRps = difficultyRange(od, 90, 150, 225) / 60
        const maxRps = difficultyRange(od, 250, 380, 430) / 60
        const spinsRequired = Math.trunc(minRps * durationSec + durationError)
        const spinsRequiredForBonus = spinsRequired + 2
        const maximumBonusSpins = Math.max(0, Math.trunc(maxRps * durationSec + durationError) - spinsRequiredForBonus)
        const totalSpinTicks = maximumBonusSpins + spinsRequiredForBonus

        const ticks: OsuSpinnerTickState[] = []
        for (let i = 0; i < totalSpinTicks; i++) {
          const nominalTime = object.time + ((i + 1) / totalSpinTicks) * duration
          ticks.push({ kind: i < spinsRequiredForBonus ? 'normal' : 'bonus', nominalTime, judged: false, result: null })
        }

        const spinner: OsuSpinnerState = {
          index: spinnerIndex++,
          startTime: object.time,
          endTime: object.endTime,
          x: object.x,
          y: object.y,
          preemptMs,
          comboIndex,
          spinsRequired,
          maximumBonusSpins,
          ticks,
          totalRotationDeg: 0,
          rpm: 0,
          judged: false,
          result: null,
          processedUntilMs: object.time,
          consumedCursorSeq: -1,
          lastAngleDeg: null,
          accumulatedRotationSinceCompletion: 0,
          maxAbsRotationSinceCompletion: 0,
          completedFullSpins: 0,
          rpmRecords: [],
        }
        spinners.push(spinner)
        for (const t of ticks) {
          const maxResult = t.kind === 'bonus' ? HitResult.LargeBonus : HitResult.SmallBonus
          descriptors.push({ maxResult, hasHitWindows: false, endTimeMs: t.nominalTime, gameplayRate: 1 })
        }
        descriptors.push({ maxResult: HitResult.Great, hasHitWindows: false, endTimeMs: object.endTime, gameplayRate: 1 })
      }
      // maniaHold 不会出现在 osu! 谱面（parser 按 general.mode 分支产出物件类型）。
    }

    this.circles = circles
    this.sliders = sliders
    this.spinners = spinners
    this.judgedCount = 0
    this.totalJudgeableCount = descriptors.length
    this.cursor = new CursorTrack()

    this.scoreProcessor = new OsuScoreProcessor()
    this.scoreProcessor.applyBeatmap(descriptors)

    const drainStartTime = beatmap.hitObjects.length > 0 ? beatmap.hitObjects[0]!.time : 0
    this.healthProcessor = new OsuHealthProcessor(drainStartTime, 0)
    this.healthProcessor.applyBeatmap(descriptors, { hpSetting: beatmap.difficulty.hpDrainRate })

    // Adaptive Speed：对应官方 `ModAdaptiveSpeed.ApplyToBeatmap`——只有圆圈/滑条头
    // （`judgeCircle` 的 `hasHitWindows:true`）参与，见类字段注释。
    this.adaptivePrecedingEndTimes = computePrecedingEndTimes(circles.map((c) => ({ hitObject: c, endTimeMs: c.time })))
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

  /** 对应官方 `ModAdaptiveSpeed.ApplyToDrawableHitObject` 的 `OnNewResult` 分支——只有登记在
   *  `adaptivePrecedingEndTimes` 里的物件（`hasHitWindows:true`）才参与，其余物件（滑条 tick/尾、
   *  转盘）调用这个方法时会因为查不到 preceding end time 而直接是 no-op，等价官方
   *  `shouldProcessResult` 的 `precedingEndTimes.ContainsKey` 检查。 */
  private feedAdaptiveSpeed(hitObject: OsuCircleState, endTimeMs: number, timeOffsetMs: number, result: HitResult): void {
    if (!this.adaptiveSpeedState) return
    const precedingEndTimeMs = this.adaptivePrecedingEndTimes.get(hitObject)
    if (precedingEndTimeMs === undefined) return
    const relativeRateChange = getRelativeRateChange({
      isHit: isHit(result),
      hitObjectEndTimeMs: endTimeMs,
      precedingEndTimeMs,
      timeAbsoluteMs: endTimeMs + timeOffsetMs,
    })
    this.adaptiveSpeedState = pushHitResult(this.adaptiveSpeedState, relativeRateChange).state
  }

  getRecommendedStartTimeMs(): number {
    let min = 0
    const firstCircle = this.circles[0]
    if (firstCircle) min = Math.min(min, firstCircle.time - firstCircle.preemptMs)
    const firstSpinner = this.spinners[0]
    if (firstSpinner) min = Math.min(min, firstSpinner.startTime - firstSpinner.preemptMs)
    return min
  }

  advance(trackTimeMs: number): void {
    // Adaptive Speed：对应官方 `ModAdaptiveSpeed.Update(Playfield)`——每帧把 `speedChange` 向
    // `targetRate` 阻尼推进，`elapsedFrameTimeMs` 与官方 `Clock.ElapsedFrameTime` 同源
    // （同一条谱面时钟前后两帧的差值）。首帧（`lastAdvanceTimeMs===null`）没有"上一帧"，
    // 按 0 处理——等价游戏刚开始那一帧的边界。
    if (this.adaptiveSpeedState) {
      const elapsedMs = this.lastAdvanceTimeMs === null ? 0 : trackTimeMs - this.lastAdvanceTimeMs
      this.adaptiveSpeedState = stepFrame(this.adaptiveSpeedState, elapsedMs)
    }
    this.lastAdvanceTimeMs = trackTimeMs

    for (const c of this.circles) {
      if (c.judged) continue
      const timeOffsetMs = trackTimeMs - c.time
      if (!canBeHit(timeOffsetMs, c.windows)) {
        this.judgeCircle(c, defaultMinResultFor(HitResult.Great), timeOffsetMs, null)
      }
    }

    for (const slider of this.sliders) this.advanceSlider(slider, trackTimeMs)
    for (const spinner of this.spinners) this.advanceSpinner(spinner, trackTimeMs)

    this.cursor.trim(trackTimeMs - CURSOR_TRIM_SAFETY_MS)
  }

  applyInput(input: OsuInputEvent): void {
    const kind = input.kind ?? 'down'
    if (kind === 'move') {
      this.cursor.recordMove(input.x, input.y, input.timeMs)
      return
    }
    if (kind === 'up') {
      this.cursor.recordUp(input.x, input.y, input.timeMs)
      return
    }

    const { x, y, timeMs } = input
    this.cursor.recordDown(x, y, timeMs)

    let target: OsuCircleState | null = null
    let bestAbsOffset = Number.POSITIVE_INFINITY
    for (const c of this.circles) {
      if (c.judged) continue
      const dx = x - c.x
      const dy = y - c.y
      if (dx * dx + dy * dy > c.radius * c.radius) continue
      const offset = Math.abs(timeMs - c.time)
      if (offset < bestAbsOffset) {
        bestAbsOffset = offset
        target = c
      }
    }
    if (!target) return

    const timeOffsetMs = timeMs - target.time
    const result = resultFor(timeOffsetMs, target.windows)

    // note lock（StartTimeOrderedHitPolicy.CheckHittable）：官方的"会阻挡未来命中"集合是
    // `is DrawableHitCircle`，滑条头（`SliderHeadCircle` 继承 `HitCircle`）在这个集合里，
    // tick/repeat/tail/转盘都不在——`this.circles` 恰好就是这个集合（圆圈 + 滑条头）。
    let blocking: OsuCircleState | null = null
    for (const c of this.circles) {
      if (c.time >= target.time) break
      if (!c.judged) blocking = c
    }
    if (blocking && timeMs < blocking.time) return
    if (result === HitResult.None) return

    this.judgeCircle(target, result, timeOffsetMs, { x, y })

    for (const c of this.circles) {
      if (c.time >= target.time) break
      if (!c.judged) this.judgeCircle(c, HitResult.Miss, timeMs - c.time, null)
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
      rank: this.scoreProcessor.getRank(),
      judgedCount: this.judgedCount,
      totalCount: this.totalJudgeableCount,
      // 结算页用的三样，直接透传 ScoreProcessor 已经维护的状态（不是这里新算的）。
      scoreResultCounts: this.scoreProcessor.scoreResultCounts,
      maximumResultCounts: this.scoreProcessor.maximumResultCounts,
      hitEvents: this.scoreProcessor.hitEvents,
    }
  }

  isComplete(): boolean {
    return this.totalJudgeableCount === 0 || this.judgedCount >= this.totalJudgeableCount
  }

  dispose(): void {
    this.circles = []
    this.sliders = []
    this.spinners = []
    this.judgedCount = 0
    this.totalJudgeableCount = 0
    this.cursor = new CursorTrack()
    this.adaptiveSpeedState = null
    this.adaptivePrecedingEndTimes = new Map()
    this.lastAdvanceTimeMs = null
    this.externalGameplayRate = 1
  }

  /** 渲染器只读消费——普通圆圈与滑条头混在一起（渲染表现相同，见 `OsuCircleState.sliderRef` 注释）。 */
  get circleStates(): readonly OsuCircleState[] {
    return this.circles
  }

  get sliderStates(): readonly OsuSliderState[] {
    return this.sliders
  }

  get spinnerStates(): readonly OsuSpinnerState[] {
    return this.spinners
  }

  // ---------------------------------------------------------------------------------------------
  // 圆圈 / 滑条头（共享判定通道）
  // ---------------------------------------------------------------------------------------------

  private judgeCircle(circle: OsuCircleState, result: HitResult, timeOffsetMs: number, position: { x: number; y: number } | null): void {
    circle.judged = true
    circle.result = result
    this.judgedCount++

    const init: JudgementResultInit = {
      type: result,
      maxResult: HitResult.Great,
      timeOffsetMs,
      endTimeMs: circle.time,
      gameplayRate: this.getGameplayRate(),
      position,
      hitObject: circle,
      hasHitWindows: true,
    }
    const judgementResult: JudgementResult = createJudgementResult(init)
    this.healthProcessor.applyResult(judgementResult)
    this.scoreProcessor.applyResult(judgementResult)
    this.feedAdaptiveSpeed(circle, circle.time, timeOffsetMs, result)

    if (circle.sliderRef && position && isHit(result)) {
      this.postProcessHeadJudgement(circle.sliderRef, position, circle.time + timeOffsetMs)
    }
  }

  // ---------------------------------------------------------------------------------------------
  // 滑条：跟踪 / tick / 折返 / 尾
  // ---------------------------------------------------------------------------------------------

  /** 滑条球在给定谱面时间的绝对坐标——按 span 折叠（奇数 span 反向），对应官方
   *  `Slider.CurvePositionAt`/`IHasPathWithRepeats.CurvePositionAt` 在有折返滑条上的行为。 */
  private ballPositionAt(slider: OsuSliderState, timeMs: number): { x: number; y: number } {
    const clampedT = Math.min(Math.max(timeMs, slider.startTime), slider.endTime)
    const elapsed = clampedT - slider.startTime
    if (slider.spanDuration <= 0) {
      const rel = positionAtProgress(slider.geometry, 0)
      return { x: slider.head.x + rel.x, y: slider.head.y + rel.y }
    }
    const spanIndex = Math.min(slider.spanCount - 1, Math.floor(elapsed / slider.spanDuration))
    const spanStart = spanIndex * slider.spanDuration
    const timeProgress = clamp01((elapsed - spanStart) / slider.spanDuration)
    const reversed = spanIndex % 2 === 1
    const pathProgress = reversed ? 1 - timeProgress : timeProgress
    const rel = positionAtProgress(slider.geometry, pathProgress)
    return { x: slider.head.x + rel.x, y: slider.head.y + rel.y }
  }

  /** 官方 `SliderInputManager.IsMouseInFollowArea` + `updateTracking` 的合并简化版：是否处于
   *  按下状态、且光标落在跟随圈内。不检查头是否已判定——那是嵌套物件解析判定的独立前置条件
   *  （官方同样如此，Tracking 本身与头判定与否无关，见文件头注释）。 */
  private isTrackingAt(slider: OsuSliderState, timeMs: number): boolean {
    if (timeMs < slider.startTime || timeMs > slider.endTime) return false
    if (!this.cursor.isDownAt(timeMs)) return false
    const pos = this.cursor.positionAt(timeMs)
    if (!pos) return false
    const ball = this.ballPositionAt(slider, timeMs)
    const dx = pos.x - ball.x
    const dy = pos.y - ball.y
    return dx * dx + dy * dy <= slider.followRadius * slider.followRadius
  }

  private advanceSlider(slider: OsuSliderState, trackTimeMs: number): void {
    slider.tracking = this.isTrackingAt(slider, trackTimeMs)
    if (trackTimeMs < slider.startTime) return

    const nested = slider.nested
    for (let i = 0; i < nested.length; i++) {
      const n = nested[i]!
      if (n.judged) continue

      if (n.kind === 'tick' || n.kind === 'repeat') {
        const timeOffset = trackTimeMs - n.time
        if (timeOffset < 0) break // 后续条目按时间升序排列，还没到期，直接停止扫描
        if (!slider.head.judged) break // 头还没判定：等下一帧（官方同样如此）
        const evalTime = Math.min(n.time, trackTimeMs)
        const hit = this.isTrackingAt(slider, evalTime)
        this.judgeSliderNested(n, hit ? HitResult.LargeTickHit : HitResult.LargeTickMiss, timeOffset)
      } else {
        // tail：允许提前 TAIL_LENIENCY_MS 命中，但不提前 miss（见 SliderEventGenerator.TAIL_LENIENCY 注释）。
        const timeOffset = trackTimeMs - n.time
        if (timeOffset < TAIL_LENIENCY_MS) break
        const priorUnjudged = nested.slice(0, i).some((p) => !p.judged)
        if (priorUnjudged) break // 前面的 tick/repeat 必须先判定，官方 TryJudgeNestedObject 同款约束
        if (!slider.head.judged) break
        const evalTime = Math.min(n.time, trackTimeMs)
        if (this.isTrackingAt(slider, evalTime)) {
          this.judgeSliderNested(n, HitResult.SliderTailHit, timeOffset)
        } else if (timeOffset >= 0) {
          this.judgeSliderNested(n, defaultMinResultFor(HitResult.SliderTailHit), timeOffset)
        }
        // 否则：仍在宽限窗内且未跟踪——本帧不判，等下一帧再试。
      }
    }
  }

  /** 官方 `SliderInputManager.PostProcessHeadJudgement`：头被晚按（命中时已经过了一些 tick/repeat/
   *  tail 的到期时刻）时，按"命中瞬间光标是否落在每一个已到期未判定嵌套物件的跟随区域内"批量
   *  追认（全部命中）或批量宣判（全部 miss）——不是逐个各自判定。判定入栈顺序（先追认哪个）
   *  留给 27 号票定义，这里按嵌套物件本身的时间升序处理。 */
  private postProcessHeadJudgement(slider: OsuSliderState, clickPos: { x: number; y: number }, hitTimeMs: number): void {
    const r2 = slider.followRadius * slider.followRadius
    const ball = this.ballPositionAt(slider, hitTimeMs)
    const dxBall = clickPos.x - ball.x
    const dyBall = clickPos.y - ball.y
    if (dxBall * dxBall + dyBall * dyBall > r2) return

    const due = slider.nested.filter((n) => !n.judged && n.time <= hitTimeMs)
    if (due.length === 0) return

    let allInRange = true
    for (const n of due) {
      const dx = clickPos.x - n.x
      const dy = clickPos.y - n.y
      if (dx * dx + dy * dy > r2) {
        allInRange = false
        break
      }
    }

    for (const n of due) {
      const timeOffsetMs = hitTimeMs - n.time
      if (allInRange) {
        this.judgeSliderNested(n, n.kind === 'tail' ? HitResult.SliderTailHit : HitResult.LargeTickHit, timeOffsetMs)
      } else {
        this.judgeSliderNested(n, n.kind === 'tail' ? defaultMinResultFor(HitResult.SliderTailHit) : HitResult.LargeTickMiss, timeOffsetMs)
      }
    }
  }

  private judgeSliderNested(n: OsuSliderNestedState, result: HitResult, timeOffsetMs: number): void {
    n.judged = true
    n.result = result
    this.judgedCount++

    const maxResult = n.kind === 'tail' ? HitResult.SliderTailHit : HitResult.LargeTickHit
    const jr = createJudgementResult({
      type: result,
      maxResult,
      timeOffsetMs,
      endTimeMs: n.time,
      gameplayRate: this.getGameplayRate(),
      hitObject: n,
      hasHitWindows: false,
      osuSliderPart: n.kind === 'tick' ? 'tick' : 'end',
    })
    this.healthProcessor.applyResult(jr)
    this.scoreProcessor.applyResult(jr)
  }

  // ---------------------------------------------------------------------------------------------
  // 转盘：旋转累积 / RPM / tick
  // ---------------------------------------------------------------------------------------------

  private advanceSpinner(spinner: OsuSpinnerState, trackTimeMs: number): void {
    if (spinner.judged) return

    const upTo = Math.min(trackTimeMs, spinner.endTime)
    // 采样按"还没消费过"取，时间只用来划上界——**不要把这个条件退回成 `upTo > processedUntilMs`**：
    // 那样会漏掉"时间没往前走、但期间又落了新采样"这一格（回放通路每一帧都是这种形状）。
    const samples = this.cursor.samplesAfterSeq(spinner.consumedCursorSeq, spinner.startTime, upTo)
    if (samples.length > 0 || upTo > spinner.processedUntilMs) {
      for (const s of samples) {
        const angleDeg = -Math.atan2(s.x - spinner.x, s.y - spinner.y) * (180 / Math.PI)
        if (spinner.lastAngleDeg !== null) {
          let delta = angleDeg - spinner.lastAngleDeg
          if (delta > 180) delta -= 360
          if (delta < -180) delta += 360
          if (this.cursor.isDownAt(s.timeMs)) this.reportSpinnerDelta(spinner, delta)
        }
        spinner.lastAngleDeg = angleDeg
        spinner.consumedCursorSeq = s.seq
      }
      spinner.processedUntilMs = Math.max(spinner.processedUntilMs, upTo)
      spinner.rpm = this.computeSpinnerRpm(spinner, upTo)
    }

    if (trackTimeMs < spinner.endTime) return

    for (const t of spinner.ticks) {
      if (t.judged) continue
      const maxResult = t.kind === 'bonus' ? HitResult.LargeBonus : HitResult.SmallBonus
      this.judgeSpinnerTick(t, defaultMinResultFor(maxResult), trackTimeMs - t.nominalTime)
    }

    const progress = this.spinnerProgress(spinner)
    let result: HitResult
    if (progress >= 1) result = HitResult.Great
    else if (progress > 0.9) result = HitResult.Ok
    else if (progress > 0.75) result = HitResult.Meh
    else result = defaultMinResultFor(HitResult.Great)
    this.judgeSpinner(spinner, result, trackTimeMs - spinner.endTime)
  }

  /** 官方 `SpinnerSpinHistory.ReportDelta`：累积绝对旋转量，每凑满 360° 记一整圈（方向由这一整
   *  圈内的净位移符号决定），反向旋转不会倒扣已经计入的整圈数（只影响"当前这一圈"的进度）。 */
  private reportSpinnerDelta(spinner: OsuSpinnerState, delta: number): void {
    if (delta === 0) return
    spinner.accumulatedRotationSinceCompletion += delta
    spinner.maxAbsRotationSinceCompletion = Math.max(spinner.maxAbsRotationSinceCompletion, Math.abs(spinner.accumulatedRotationSinceCompletion))

    while (spinner.maxAbsRotationSinceCompletion >= 360) {
      const direction = Math.sign(spinner.accumulatedRotationSinceCompletion) || 1
      spinner.completedFullSpins += 1
      spinner.accumulatedRotationSinceCompletion -= direction * 360
      spinner.maxAbsRotationSinceCompletion = Math.abs(spinner.accumulatedRotationSinceCompletion)
      this.onSpinnerSpinCompleted(spinner)
    }

    spinner.totalRotationDeg = 360 * spinner.completedFullSpins + spinner.maxAbsRotationSinceCompletion
  }

  /** 官方 `DrawableSpinner.updateBonusScore`：每凑满一整圈，触发下一个尚未判定的 tick 为命中；
   *  超出 tick 总数的额外整圈只播提示音（无更多判定对象），这里直接忽略（无判定副作用）。 */
  private onSpinnerSpinCompleted(spinner: OsuSpinnerState): void {
    const next = spinner.ticks.find((t) => !t.judged)
    if (!next) return
    const maxResult = next.kind === 'bonus' ? HitResult.LargeBonus : HitResult.SmallBonus
    this.judgeSpinnerTick(next, maxResult, 0)
  }

  /** `SpinnerSpmCalculator` 的简化窗口版：以 `totalRotationDeg` 的滑动窗口斜率折算 RPM。
   *  纯 HUD 展示值，无 golden、不参与任何判定，简化不影响验收面（见文件头注释）。 */
  private computeSpinnerRpm(spinner: OsuSpinnerState, atTimeMs: number): number {
    spinner.rpmRecords.push({ rotation: spinner.totalRotationDeg, time: atTimeMs })
    while (spinner.rpmRecords.length > 1 && atTimeMs - spinner.rpmRecords[0]!.time > RPM_WINDOW_MS) spinner.rpmRecords.shift()
    if (spinner.rpmRecords.length < 2) return spinner.rpm
    const oldest = spinner.rpmRecords[0]!
    const dt = atTimeMs - oldest.time
    if (dt <= 0) return spinner.rpm
    return ((spinner.totalRotationDeg - oldest.rotation) / dt) * 1000 * 60 * (1 / 360)
  }

  private spinnerProgress(spinner: OsuSpinnerState): number {
    if (spinner.spinsRequired === 0) return 1
    return clamp01(spinner.totalRotationDeg / 360 / spinner.spinsRequired)
  }

  private judgeSpinnerTick(t: OsuSpinnerTickState, result: HitResult, timeOffsetMs: number): void {
    t.judged = true
    t.result = result
    this.judgedCount++
    const maxResult = t.kind === 'bonus' ? HitResult.LargeBonus : HitResult.SmallBonus
    const jr = createJudgementResult({
      type: result,
      maxResult,
      timeOffsetMs,
      endTimeMs: t.nominalTime,
      gameplayRate: this.getGameplayRate(),
      hitObject: t,
      hasHitWindows: false,
    })
    this.healthProcessor.applyResult(jr)
    this.scoreProcessor.applyResult(jr)
  }

  private judgeSpinner(spinner: OsuSpinnerState, result: HitResult, timeOffsetMs: number): void {
    spinner.judged = true
    spinner.result = result
    this.judgedCount++
    const jr = createJudgementResult({
      type: result,
      maxResult: HitResult.Great,
      timeOffsetMs,
      endTimeMs: spinner.endTime,
      gameplayRate: this.getGameplayRate(),
      hitObject: spinner,
      hasHitWindows: false,
    })
    this.healthProcessor.applyResult(jr)
    this.scoreProcessor.applyResult(jr)
  }
}
