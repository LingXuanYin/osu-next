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
//   - 失败流程由 21 号票落地：16 号票时期那行 `addFailVeto(() => false)`（等价 NoFail 的占位，
//     用来让曳光弹阶段永不失败）**已移除**，血量归零现在会真的判定失败。
//   - 滑条容器自身的 `OsuIgnoreJudgement`（非 classic 行为下 MaxResult=IgnoreHit）**不建模**为一条判定：
//     `IgnoreHit`/`IgnoreMiss` 都不落在 `isScorable` 的可计分区间内，对总分/准确率的贡献恒为零。它对血量的
//     作用（连击组的 NewCombo 重置与 LastInCombo 奖励，`OsuHealthProcessor.cs:28-65`）挂在滑条尾的判定上
//     （`JudgementResult.osuSliderContainer`，51 R1 / P1-38），由 `OsuHealthProcessor` 紧接在尾之后结算；
//     与官方只差结算时刻——官方在尾判完且到达滑条结束时刻那一帧才判容器，尾命中时最多早 36 ms（`TAIL_LENIENCY_MS`）。
//   - "晚按头之后同一按键需要保持不放才能继续跟踪"这条"打头键"规则——`SliderInputManager` 的
//     `timeToAcceptAnyKeyAfter`/`isValidTrackingAction`（`:231-247`/`:276-290`）——**24e 号票起
//     已建模**（DEBTS D25，见 `isValidTrackingKeyAt`/`OsuSliderState.headHitAction`
//     头注释；票是否可关由核实方裁定，不在这里下结论）：打头之后，在"另一个键完全松开"之前，
//     只认打头那个键，不认任意键；SG 下"长按一个
//     会被门拦下的键、只用放行键点头"这种指法不再能靠被拦键继续跟住滑条,与官方一致。
//     `headHitAction` 的记录时机对齐官方 `DrawableHitCircle.HitReceptor.OnPressed`
//     （`:268-299`：`CanBeHit()` 且 `IsHovered` 就先 `Hit()` 再无条件 `HitAction ??= e.Action`,
//     与 `Hit()` 有没有产生真正判定无关）——24e 修复轮 2 订正：round 1 曾经只在头真的被判定时才记,
//     漏掉了"悬停在未判定的头上按下、但这次按下本身落在 miss 窗外或被 note lock 拦下"的情形,
//     官方这两种按下照样记 `HitAction`。

import type { Beatmap, HitObject, HitSample } from '../../beatmap/types.ts'
import type { ControlPointInfo } from '../../beatmap/controlPoints.ts'
import { computeStacking } from '../../beatmap/stacking.ts'
import { computeComboInformation } from '../../beatmap/comboInformation.ts'
import { positionAtProgress, type SliderGeometry } from '../../beatmap/sliderPath.ts'
import {
  arToPreemptMs,
  preemptToFadeInMs,
  csToRadius,
  csToScale,
  difficultyRange,
  odToHitWindows,
  MISS_WINDOW_MS,
  type OsuHitWindowsMs,
} from '../../difficulty/difficultyRanges.ts'
import { HitResult, defaultMinResultFor, isHit } from '../../scoring/hitResult.ts'
import { attachFailMods } from '../../mods/failMods.ts'
import { modsWithSettings } from '../../mods/modSettings.ts'
import { applyOsuRandom, osuRandomOptionsOf } from './osuRandom.ts'
import { synesthesiaRgbAt } from '../shared/synesthesia.ts'
import type { RgbColour } from '../../skin/types.ts'
import { OsuScoreProcessor } from '../../scoring/scoreProcessor.ts'
import { OsuHealthProcessor, PassiveJudgementBatch, type PassiveTreeOrder } from '../../scoring/healthProcessor.ts'
import { createJudgementResult, judgementProcessedTimeMs, type JudgementDescriptor, type JudgementResult, type JudgementResultInit } from '../../scoring/judgementResult.ts'
import { buildSliderModel, sliderNestedRelativePosition } from './sliderObjects.ts'
import { CursorTrack, type CursorSample, type OsuTrackedAction } from './cursorTrack.ts'
import type { HitSamplePlayback, LoadBeatmapOptions, ModeRuleset, ModeRulesetScoreState, RulesetInputListener, RulesetSoundListener } from '../types.ts'
import { OsuScoreMultiplierCalculator } from '../../scoring/modScoreMultiplier.ts'
import {
  deriveSliderTickSample,
  deriveSlidingSamples,
  deriveSpinnerBonusMaxSample,
  deriveSpinnerBonusSample,
  deriveSpinningSample,
} from '../hitSampleDerive.ts'
import { JudgementStack, mergeRevertSteps } from '../judgementStack.ts'
import { spinningSampleFrequency } from './osuLegacySpinner.ts'
import {
  createAdaptiveSpeedState,
  getRelativeRateChange,
  pushHitResult,
  revertHitResult,
  stepFrame,
  computePrecedingEndTimes,
  type AdaptiveSpeedState,
} from '../../mods/adaptiveSpeedRate.ts'

/** 官方 `OsuHitObject.StackOffset => StackHeight * Scale * -6.4f`——两个分量（x/y）用同一个标量，
 *  对角线方向的错位。渲染与判定必须读同一个已经加过这份偏移的坐标，不能各算各的。 */
const STACK_OFFSET_MULTIPLIER = -6.4

/** 官方 `DrawableSliderBall.FOLLOW_AREA`：跟随圈半径 = 命中圈半径 × 2.4。 */
const FOLLOW_AREA = 2.4
/** 22g：`OsuModRelax.RELAX_LENIENCY`（`OsuModRelax.cs:31`）——Relax 在物件开始时刻之前这么多毫秒起就算「够近」。 */
const RELAX_LENIENCY_MS = 12

/** 官方 `SliderEventGenerator.TAIL_LENIENCY`：滑条尾允许在名义结束时间前这么多毫秒就被追认命中，
 *  但不能提前判 miss（miss 仍然要等到 `timeOffset >= 0`，见 `advanceSlider` 头注释）。 */
const TAIL_LENIENCY_MS = -36

/** 51 R1（P1-38）：嵌套物件（滑条头 / tick / 折返 / 尾、转盘 tick）也是 `OsuHitObject`，同样进连击组状态机，
 *  但 `NewCombo` / `LastInCombo` 只在顶层物件上设（`OsuHitObject.UpdateComboInformation` 只对顶层调用，`Slider.cs:176-224` 建嵌套物件时不设）。 */
const NESTED_COMBO_GROUP = { newCombo: false, lastInCombo: false } as const

/** 176：同一物件内被动判定的官方更新顺序（`PassiveTreeOrder.rank`）。滑条的子项依次是 tick 容器、折返容器、尾容器、头容器
 *  （`DrawableSlider.cs:100-121`）；转盘先把剩下的 tick 判 miss 再判自己（`DrawableSpinner.cs:257-272`）；普通圆圈只有自己。 */
// 180：spinnerSpin = 转满一圈入账的 tick / bonus，在转盘自己的 CheckForResult 之后（`DrawableSpinner.cs:318-330`）。
const PASSIVE_RANK = { circle: 0, tick: 0, repeat: 1, tail: 2, sliderHead: 3, spinnerTick: 0, spinner: 1, spinnerSpin: 2 } as const

/** 176：一个被动判定在批里的位置——实际发生的时刻（也是掉血推进到的时刻）与同一时刻的官方树序。 */
interface PassiveSlot {
  readonly atMs: number
  readonly order: PassiveTreeOrder
}

/** 转盘 RPM 窗口（`SpinnerSpmCalculator.spm_count_duration`），仅用于 HUD 显示，无判定意义。 */
const RPM_WINDOW_MS = 595
/** 17b S1 裁定 1g：同一时刻判定的容差（`Precision.DOUBLE_EPSILON`，`fw-Precision.cs.txt:23`；`SpinnerSpmCalculator.cs:44` 的 `AlmostEquals` 默认值）。 */
const SPM_SAME_INSTANT_EPS_MS = 1e-7

/** 17b S1 裁定 1a：被挡回的按下（官方 `CheckHittable` 返回 `ClickAction.Shake` 的那一下）。
 *  `noteLock`：`StartTimeOrderedHitPolicy.CheckHittable` 的第一条（前面未判的圆挡住，`:46-47`）；
 *  `tooEarly`：第二条（`result == None`，`:51-52`）。官方在 `DrawableHitCircle.cs:154-155` 直接调 `Shake()`，
 *  没有事件对象，这里补一条只读事件，供渲染器（17b S2）把被点的圆（滑条头还包括滑条身体）画成摇晃。 */
export type RejectedPressKind = 'noteLock' | 'tooEarly'

export interface RejectedPress {
  readonly timeMs: number
  readonly x: number
  readonly y: number
  readonly kind: RejectedPressKind
  /** 被点的那个圆（或滑条头）的 `OsuCircleState.index`。 */
  readonly circleIndex: number
  /** 被点的是滑条头：官方 `DrawableSliderHead.Shake()` 同时摇滑条身体（`DrawableSliderHead.cs:75-79`）。 */
  readonly sliderHead: boolean
}

// 26 号票：`CursorTrack` 不再被 `advance()` 逐帧 `trim()`——Q12 判定回退（seek）需要在任意历史
// 时刻重新查询光标位置/按下状态/转盘旋转采样，trim 掉的采样一旦被回退到就再也拿不回来。
// 一局游玩的采样量是有界的（几分钟 × 每秒上百次指针事件量级，见本票 PR 描述的内存估算），
// 不 trim 不会造成实际问题。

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
  /** 48g：官方 `ComboIndex`（`OsuHitObject.cs:185-209`，算法见 `beatmap/comboInformation.ts`），第一个连击是 1，未做取模（各层皮肤的 `getComboColour` 自己取模）。
   *  玩家层与内置层的连击色按它取（`IHasComboInformation.cs:70`）。 */
  readonly comboIndex: number
  /** 48g：官方 `ComboIndexWithOffsets`（同上，开新连击时加 `ComboOffset + 1`）。只有谱面层的连击色按它取（`LegacyBeatmapSkin.cs:89-90`）。 */
  readonly comboIndexWithOffsets: number
  /** 22l：Synesthesia（SY）开着时这个圆（或滑条头）的强调色——开始时刻的节拍分数色（`OsuModSynesthesia.cs:41-44`），载入谱面时算好，同色同一个对象；
   *  不开 SY 为 `null`。渲染器读到非空就用它顶替连击色（官方 SY 每帧把 `AccentColour` 覆盖成它，`:47-52`）。滑条的身体、球、跟随圈用滑条头的这个值（同一个开始时刻）。 */
  readonly accent: RgbColour | null
  /** 39e（D375）：官方 `IndexInCurrentCombo`，从 0 起；命中圈数字是它加 1（`LegacyMainCirclePiece.cs:151`）。滑条头取滑条自己的。 */
  readonly indexInCurrentCombo: number
  /** 17b S1 裁定 1b：官方 `OsuHitObject.NewCombo`（`OsuHitObject.cs:106`）的只读镜像，取自谱面 `HitObject.newCombo`（`beatmap/types.ts:101`）。 */
  readonly newCombo: boolean
  /** 17b S2b：这个物件在谱面里的顺序（`beatmap.hitObjects` 的下标，从 0 起；滑条头与它所属的滑条同值）。三种状态的 `index` 是各自种类的计数，不是谱面顺序；
   *  同一时刻的物件谁先谁后照它排（官方跟随点按加入顺序，`FollowPointRenderer.cs:61-73`）。 */
  readonly beatmapOrder: number
  judged: boolean
  result: HitResult | null
  /** 17b S1 裁定 1e：判定时刻，与判定栈里 `judgedAtMs` 同值（`judgeCircle` 写入，撤销闭包清空）。未判为 `null`。 */
  judgedAtMs: number | null
  /** 非 null 时本条目其实是某个滑条的头（`SliderHeadCircle`）——渲染仍然把它当普通命中圈画
   *  （官方 `DrawableSliderHead` 就是 `DrawableHitCircle` 的子类，外观相同），判定侧用这个反向
   *  引用触发滑条专属后续处理（`postProcessHeadJudgement`、解锁嵌套物件判定）。构造后只读，
   *  不是真正 immutable（`loadBeatmap` 里先建 head 再建 slider，随后原地赋值一次）。 */
  sliderRef: OsuSliderState | null
  /** 28b 号票：这个圆圈（或滑条头）自己的采样组——普通圆圈是 `HitObjectBase.samples`,滑条头是
   *  `Slider.NodeSamples[0]`（`Slider.cs:283 HeadCircle.Samples = this.GetNodeSamples(0)`），
   *  只在真正命中时喂给 `RulesetSoundEvent`（miss 传 `[]`,见 `judgeCircle`）。 */
  readonly samples: readonly HitSample[]
  /** 17d 号票（DEBTS D301）：送到这个圆圈的按下。圆圈还没判完、且按下已进入存活期（`timeMs >= time − preemptMs`）时，
   *  `applyInput()` 每一次都追加一条，判不判得出结果、收不收下都算——官方 `HitReceptor.OnPressed` 在 `CanBeHit` 为真时
   *  先更新 `ClosestPressPosition`（`DrawableHitCircle.cs:270-286`），之后才判光标是否在圆上。只追加、按 `timeMs`
   *  非降序（同 `OsuSliderState.headHitPresses`）；`closestPressOf()` 从它取离圆心最近的那一下；`seekTo()` 按
   *  `timeMs <= targetMs` 过滤。 */
  deliveredPresses: { readonly x: number; readonly y: number; readonly timeMs: number }[]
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
  /** 17b S1 裁定 1e：嵌套物件的判定时刻（与判定栈 `judgedAtMs` 同值），`judgeSliderNested` 写入，撤销闭包清空。 */
  judgedAtMs: number | null
  /** `repeat`/`tail` 是 `Slider.NodeSamples[k]`（`UpdateNestedSamples` 里
   *  `repeat.Samples = GetNodeSamples(repeatIndex+1)`/`TailSamples = GetNodeSamples(repeatCount+1)`）。
   *  28b-fix 号：`tick` 现在是 `deriveSliderTickSample(object.samples)` 的结果（`[]` 或恰好
   *  一条 `slidertick` 逻辑名采样,见 `Slider.cs:263` `tickSample = (Samples.FirstOrDefault(
   *  HIT_NORMAL) ?? Samples.FirstOrDefault())?.With("slidertick")`）——不再恒为空数组。类型放宽成
   *  `HitSamplePlayback[]`（`HitSample[]` 结构性满足它）是因为 `slidertick` 不是四个
   *  `HitSampleName` 之一,`repeat`/`tail` 传入的仍然是真正的 `HitSample[]`。 */
  readonly samples: readonly HitSamplePlayback[]
  /** 22l：SY 开着时这个 tick / 折返 / 尾的强调色（同 `OsuCircleState.accent`）：tick、折返取自己的 `time`，尾取整条滑条的结束时刻（`OsuModSynesthesia.cs:41-43`）；不开为 `null`。 */
  readonly accent: RgbColour | null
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
  /** 48g：连击色的两种序号，同 `OsuCircleState.comboIndex` / `comboIndexWithOffsets`。 */
  readonly comboIndex: number
  readonly comboIndexWithOffsets: number
  /** 17b S1 裁定 1b：官方 `OsuHitObject.NewCombo` 的只读镜像（滑条头与滑条同一个谱面对象）。 */
  readonly newCombo: boolean
  /** 17b S2b：谱面顺序（见 `OsuCircleState.beatmapOrder`）；滑条与它的头同值。 */
  readonly beatmapOrder: number
  /** 折线化后的路径点，已加堆叠偏移，供渲染画滑条主体（snaking 由渲染器自己按时间截取前缀）。 */
  readonly pathPoints: readonly { x: number; y: number }[]
  readonly spanDuration: number
  readonly spanCount: number
  readonly head: OsuCircleState
  /** tick/repeat/tail，按时间升序（不含 head——head 单独在 `circleStates` 里，与普通圆圈同款渲染）。 */
  readonly nested: readonly OsuSliderNestedState[]
  /** 滑条曲线几何（相对头部的坐标），`ballPositionAt` 用它求任意时刻的球体位置。 */
  readonly geometry: SliderGeometry
  /** 当前是否处于跟踪状态——每次 `advance()` 更新（打中头时 `postProcessHeadJudgement` 也会更新），供渲染器决定
   *  跟随圈是否高亮/滑条球是否显示。判定按各嵌套物件自己到期的历史时刻查询光标，跟随区的半径则由它选
   *  （迟滞，见 `isTrackingAt`）。 */
  tracking: boolean
  /** 17b S1 裁定 1d：追踪状态切换的时刻（`advanceSlider` 里 `tracking` 变化时追加 `{timeMs, tracking}`，
   *  按 `timeMs` 非降序）。`seekTo()` 删去回放起点及之后的记录，再从保留的最后一条重算 `tracking`。 */
  trackingTransitions: { timeMs: number; tracking: boolean }[]
  /** 28b-fix 号：`HitObject.CreateSlidingSamples()` 的结果（`deriveSlidingSamples(object.samples)`,
   *  构造时算好一次,不随判定变化）——`advanceSlider` 每帧原样传给 `kind:'loop'` 事件,由
   *  `SamplePlayer.setLoopState` 内部做幂等 start/stop。可能是空数组（物件既没有 hitnormal 也
   *  没有 hitwhistle 采样——理论上不会发生,`HitObject.samples` 至少总有一条 hitnormal,这里仍然
   *  按"没有就不发声"处理,不假设非空）。 */
  readonly slidingSamples: readonly HitSamplePlayback[]
  /** 24e 号票修复轮 2：append-only 的"合格悬停按下"历史——`applyInput()` 里光标落在这个未判定
   *  的头圆内、且时间 `>= time - preemptMs`（`DrawableHitObject.IsPresent` 的 `LifetimeStart` 门,
   *  `:144`）的**每一次**按下都 push 一条 `{action, timeMs}`，与这次按下本身有没有产生判定
   *  （None/Miss/note lock 都算）、以及后续判定被 `seekTo()` 撤销与否无关。
   *  这是本仓 `CursorTrack` 区间惯用法（"记录完整历史、查询时按时间过滤"）在这里的应用——
   *  round 1 曾经把 `headHitAction` 直接绑在 `judgeCircle()` 的 `undo` 闭包上（头判定被撤销就
   *  清空），round 2 改掉的原因：一旦"记录"与"判定"脱钩（本轮修复的核心），会出现"设置
   *  `headHitAction` 的那次按下没有对应的判定栈条目"的情况——`seekTo(targetMs)` 撤销的是
   *  **头的判定**,不是这次按下,继续用"随头判定撤销"会把一个仍然 `<= targetMs`(理应保留)的
   *  合法记录错误清空,导致"seek 到 T 再续播"与"从头播到 T"分叉（打头键归属换人）。
   *  `seekTo()` 现在把这个数组按 `timeMs <= targetMs` 过滤（紧邻 `cursor.truncateAfter` 那行），
   *  因为按下总是按 `timeMs` 非降序推入（架构对齐 `cursorTrack.ts` 里 `actionIntervals` 的同款
   *  升序假设），过滤等价于"丢弃这个数组尾部" ⇒ 数组第 0 项（若存在）恒是"至今仍然成立的最早一次
   *  合格按下",这正是下面两个镜像字段要缓存的值。 */
  headHitPresses: { action: OsuTrackedAction; timeMs: number }[]
  /** `headHitPresses[0]` 的镜像——官方 `DrawableHitCircle.HitReceptor.HitAction` 的等价物
   *  （`HitAction ??= e.Action`，首次生效不覆盖）。`applyInput()` 里 push 新记录时只在这两个
   *  字段当前为空时才跟着写（数组本身按升序 push，第 0 项永远不变，直到被 `seekTo()` 的过滤
   *  截掉）；`seekTo()` 过滤数组后**必须**同步重算这两个字段（见该方法内代码），不能只改数组。
   *  `null` = 头的存活期内还没有任何一次按下落在它的位置上,或落过但不带 `action` 字段
   *  （旧回放/自动挡/理论上的多键同时新激活,见 `OsuInputEvent.action` 头注释）——两种情况效果
   *  相同：滑条头限定键判定退化成合并判据"任意键",与 24e 之前的行为一致。 */
  headHitAction: OsuTrackedAction | null
  /** `headHitPresses[0].timeMs` 的镜像——`isValidTrackingKeyAt` 用它当 `earliestReleaseAt` 的
   *  查询起点（官方语义"从头第一次被合格按下悬停的那一刻起，另一个键什么时候第一次变成未按住"）。
   *  与 `headHitAction` 同步维护，规则同上。 */
  headHitTimeMs: number | null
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
  /** 48g：连击色的两种序号，同 `OsuCircleState.comboIndex` / `comboIndexWithOffsets`。 */
  readonly comboIndex: number
  readonly comboIndexWithOffsets: number
  /** 17b S1 裁定 1b：官方 `OsuHitObject.NewCombo` 的只读镜像。 */
  readonly newCombo: boolean
  /** 17b S2b：谱面顺序（见 `OsuCircleState.beatmapOrder`）。 */
  readonly beatmapOrder: number
  /** 17b S2b-F1：物件缩放 `HitObject.Scale`，由谱面 CS 算（`OsuHitObject.cs:182` `Scale = CalculateScaleFromCircleSize(CS, true)`，转盘同样是 `OsuHitObject`；`csToScale`）。
   *  判定文字的缩放取它（`DrawableOsuJudgement.cs:59` `Scale = new Vector2(osuObject.HitObject.Scale)`）。圆与滑条的 `radius` 是 `OBJECT_RADIUS × scale`，转盘没有半径，所以单独给这一个数。 */
  readonly scale: number
  /** 48w：Synesthesia 开着时转盘的强调色——开始时刻的节拍分数色（`OsuModSynesthesia.cs:41-44` 对所有 `DrawableHitObject` 一视同仁，转盘按 `StartTime`）；不开 SY 为 `null`，
   *  这时强调色是皮肤的连击色（`comboIndex`）。判定光用它着色（`DrawableOsuJudgement.cs:46`）。 */
  readonly accent: RgbColour | null
  /** 28b 号票：转盘完成时（`judgeSpinner`）的一次性打击音——官方 `Spinner.Samples`
   *  （`HitObjectBase.samples`），播放条件与命中圈相同（`isHit(result)`）。 */
  readonly samples: readonly HitSample[]
  /** 28b-fix 号：`Spinner.CreateSpinningSamples()`（`osu.Game.Rulesets.Osu/Objects/Spinner.cs:104`
   *  `Samples.FirstOrDefault()?.With("spinnerspin")`）——转盘旋转期间的持续音源,`advanceSpinner`
   *  每帧原样传给 `kind:'loop'` 事件。`lookupNames:['spinnerspin']`+`skinOnly:true`：官方 wiki
   *  ("Spinner sounds are set-independent")与本仓 `docs/FORMATS.md` 逐条核对确认
   *  `spinnerspin.wav` 不带 sampleset 前缀,是跨 bank 的固定文件名,与四大打击音/`sliderslide`
   *  那套 `{bank}-{name}` 候选组装不是同一套规则。 */
  readonly spinningSample: HitSamplePlayback | null
  /** 28c-A 号：`SpinnerBonusTick.Samples`（`Spinner.cs:92-94` `CreateHitSampleInfo("spinnerbonus")`）
   *  ——加成 tick 命中时的一次性打击音，`judgeSpinnerTick` 对 `kind==='bonus'` 且命中时使用。
   *  必需的 `SpinnerTick` 官方从未被赋值 `Samples`，继续保持 `samples:[]`。 */
  readonly bonusSample: HitSamplePlayback | null
  /** 28c-A 号：`DrawableSpinner.cs:149` `SpinnerBonusMaxSampleInfo(HitObject.CreateHitSampleInfo())`
   *  ——超出加成 tick 池仍在转时触发的一次性"满" 加成音（`updateBonusScore` `tick==null` 分支，
   *  `DrawableSpinner.cs:358` `maxBonusSample.Play()`）。 */
  readonly bonusMaxSample: HitSamplePlayback | null
  readonly spinsRequired: number
  readonly maximumBonusSpins: number
  readonly ticks: readonly OsuSpinnerTickState[]
  totalRotationDeg: number
  /** 28c-A 号：`SpinnerRotationTracker.currentRotation`（`SpinnerRotationTracker.cs:27`）的等价
   *  字段——`AddRotation()` 累积的**原始、不做 360° 折叠**的旋转量，跨越整份转盘时长单调累积
   *  （方向可正可负），只在 `Tracking`（这里等价于"光标按下"）时累加，与 `totalRotationDeg`
   *  （已按 360° 折叠、驱动判定/进度）是两套独立的累加器，互不影响。 */
  currentRotationDeg: number
  /** 28c-A 号：`SpinnerRotationTracker.Rotation`（可视化旋转角，实为 `Drawable.Rotation`）——
   *  每帧用 `Interpolation.Damp(Rotation, currentRotation, 0.99, |Time.Elapsed|)` 向
   *  `currentRotationDeg` 阻尼追赶，两者的差值超过 10° 才判定"正在转"（`SpinnerRotationTracker.
   *  cs:82`）。 */
  dampedRotationDeg: number
  /** 上一次跑 `dampRotationDeg` 的谱面时间——`null` 表示还没跑过（阻尼这一帧的 `elapsedMs` 记 0，
   *  与官方"第一帧 `Time.Elapsed` 从当前时钟测得"不完全等价,但避免了"从 `startTime` 到第一次
   *  `advance()` 之间的墙钟间隔"被错误计入阻尼步长这一更明显的偏差）。 */
  lastDampAtMs: number | null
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
  /** 17b S1 裁定 1f：开始转的时刻（官方 `DrawableSpinner.cs:322-323`：`Result.TimeStarted == null && RotationTracker.Tracking` 时写 `Time.Current`）。`null` = 还没开始。 */
  timeStartedMs: number | null
  /** 17b S1 裁定 1f：转够的时刻（官方 `DrawableSpinner.cs:251-252`：`Progress >= 1` 时 `Result.TimeCompleted ??= Time.Current`）。`null` = 还没转够。 */
  completedAtMs: number | null
  /** 39f 段 A：整圈数（`completedFullSpins`）最近一次变化的谱面时刻，bonus 读数动画的起算点（官方 `LegacySpinner.cs:119-137`
   *  的 BindValueChanged）。取的是跨过整圈边界的那个光标采样的时刻（`reportSpinnerDelta` 的 `sampleTimeMs`），不是 advance
   *  的步进时刻：`seekTo()` 以 1000/60ms 步进重新积分（见该方法尾部），步进时刻不可复现，采样时刻逐样本一致。官方是帧时刻，
   *  与本仓采样时刻相差不超过一帧（已知偏离）。`null` = 还没转够过一圈；回退时 `resetSpinnerAccumulator` 清零。 */
  lastFullSpinChangeMs: number | null
  /** 39f 段 C：每个整圈完成的谱面时刻（同 `lastFullSpinChangeMs` 的取法：跨过整圈边界的光标采样时刻），第 N 项是第 N 圈。
   *  官方每圈命中一个 tick（`DrawableSpinner.updateBonusScore`，`:335-363`），旧版转盘的 spin 文字按每个 tick 命中淡出（`LegacySpinner.cs:206-211`）、
   *  新式 glow 在加成 tick 命中时闪白（`LegacyNewStyleSpinner.cs:127-129`）。末项就是 `lastFullSpinChangeMs`；回退时清空、重新积分写回。 */
  fullSpinTimesMs: number[]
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
  /** 24e 号票：新增 `'actionUp'`——单个动作（左/右）松开，与 `'up'`（全部动作都松开的合并事件，
   *  既有语义不变）是两条并行信号，见 `OsuInputEvent.action` 头注释与 `applyInput()` 里的分支。 */
  kind?: 'down' | 'move' | 'up' | 'actionUp'
  x: number
  y: number
  timeMs: number
  /** 24e 号票：这次输入对应的具体动作（左/右）——`'down'` 与 `'actionUp'` 用，`'move'`/`'up'`
   *  不需要（合并事件不区分具体键）。可选：自动挡（`autoplay/osu.ts` 生成帧）、旧回放
   *  （24e 之前录的）、理论上的多键同时新激活（`InputCapture.ts` 头注释"25c 号票第 1 条"）都不带
   *  这个字段——`OsuRuleset` 见到 `undefined` 时退化成"头未被点击"同一条路径（`headHitAction`
   *  恒不设，滑条头限定键判定退化成合并判据 `isDownAt`，与 24e 之前的行为完全一致）。
   *  `'actionUp'` 帧必须带这个字段，否则 `applyInput` 直接丢弃（见该方法内注释）。 */
  action?: OsuTrackedAction
  /** 24c 号票：AL/SG 门拦下的按下——仍然经过 `applyInput()`/`recordingPatch`（保证现场与回放看到
   *  同一份输入序列，`src/replay/liveRecordPlaybackFidelity.test.mts` 是这条不变量的既有测试
   *  基座；`src/replay/recorder.ts`/`codec.ts` 把 `action` 当不透明对象存取转发，这个额外字段
   *  能在编解码里无损往返），但只应该记一次"按住"状态，不进入 circle 命中/note lock——见
   *  `applyInput()` 内的处理。镜像官方 `KeyBindingContainer.PropagatePressed`
   *  （`pinned-framework-2026.629.0:osu.Framework/Input/Bindings/KeyBindingContainer.cs:329`）
   *  在分发之前就把动作加入 `pressedActions`：`InputInterceptor.OnPressed`
   *  （`pinned-b11b274d:osu.Game.Rulesets.Osu/Mods/InputBlockingMod.cs:111-113`）只挡分发本身
   *  （进而挡住 circle 命中），不碰 `pressedActions`——`SliderInputManager.updateTracking`
   *  （`Objects/Drawables/SliderInputManager.cs:255`）与 `DrawableSpinner`
   *  （`Objects/Drawables/DrawableSpinner.cs:309`）读的正是 `pressedActions`，不经过被拦的那条
   *  传播链。 */
  heldOnly?: boolean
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

/** 28c-A 号：`SpinnerRotationTracker.cs:82` 用的判据阈值——`Math.Abs(currentRotation - Rotation) > 10f`。 */
const SPINNER_IS_SPINNING_THRESHOLD_DEG = 10
/** `Interpolation.Damp(start, final, base, exponent)`（`osu-framework`
 *  `osu.Framework/Utils/Interpolation.cs:27-33`，`pinned-framework-2026.629.0`）的 `base`——
 *  `SpinnerRotationTracker.cs:83` 恒以 `0.99` 调用。 */
const SPINNER_ROTATION_DAMP_BASE = 0.99
/** `DrawableSpinner.cs:159`：开始转动时音量淡入时长。 */
const SPINNER_VOLUME_FADE_IN_MS = 300
/** `DrawableSpinner.cs:71,163`：`fade_out_duration`——停止转动时音量淡出时长。 */
const SPINNER_VOLUME_FADE_OUT_MS = 240

/** `Interpolation.Damp(start, final, SPINNER_ROTATION_DAMP_BASE, |elapsedMs|)` 的逐字等价实现
 *  （`Lerp(start, final, 1 - base^exponent)`，`Interpolation.cs:32`）。 */
function dampRotationDeg(start: number, final: number, elapsedMs: number): number {
  const t = 1 - Math.pow(SPINNER_ROTATION_DAMP_BASE, Math.abs(elapsedMs))
  return start + (final - start) * t
}

export class OsuRuleset implements ModeRuleset {
  private circles: OsuCircleState[] = [] // 普通圆圈 + 滑条头，按时间升序（note lock 的判定范围）
  private sliders: OsuSliderState[] = []
  private spinners: OsuSpinnerState[] = []
  /** 22g：Spun Out（`OsuModSpunOut.cs`）——转盘不吃玩家输入、转盘时间窗内自己转，见 `advanceSpinner`。`loadBeatmap` 按 mods 写入。 */
  private spunOut = false
  private judgedCount = 0
  private totalJudgeableCount = 0
  private cursor = new CursorTrack()
  private scoreProcessor = new OsuScoreProcessor()
  private healthProcessor = new OsuHealthProcessor(0, 0)
  /** 27-2/AC：每次判定提交后调用（两个 applyResult 都跑完之后）；见 LoadBeatmapOptions.onJudgementCommitted。 */
  private onJudgementCommitted: ((processedTimeMs: number) => void) | null = null
  /** #87：判定施加之前调用（`LoadBeatmapOptions.tagJudgement`）；见那里的注释。 */
  private tagJudgement: ((result: JudgementResult) => void) | null = null
  /** 27-2/AC：Accuracy Challenge 命中时经 HP 闩锁失败（同一道回放门）。 */
  triggerAccuracyFailure(processedAtMs: number): void {
    this.healthProcessor.triggerFailure(processedAtMs)
  }
  /** 23b 号票：由 `Gameplay.svelte` 每帧 `setGameplayRate()` 推入的当前速率——Adaptive Speed
   *  启用后不再读它（`getGameplayRate()` 改读 `adaptiveSpeedState.speedChange`），但仍然接受
   *  写入（无害的死写），不需要为了忽略它而在调用方加特判。 */
  private externalGameplayRate = 1
  /** 非 null 表示 Adaptive Speed 已启用，见 `enableAdaptiveSpeed()`。 */
  private adaptiveSpeedState: AdaptiveSpeedState | null = null
  /** Adaptive Speed 帧间阻尼演进需要的"上一帧谱面时间"——首帧（`null`）不演进，等价官方
   *  `Update(Playfield)` 第一次调用时 `ElapsedFrameTime` 恒为 0 的边界。 */
  private lastAdvanceTimeMs: number | null = null
  /** 26c 号票：判定栈/旁路日志共用的"投递键"——单调不减的运行时最大值，见 `deliveryKeyMs()`
   *  头注释。与 `lastAdvanceTimeMs` 是两个独立字段：后者只在 `advance()` 里更新、供 Adaptive
   *  Speed 帧阻尼与被动掉血的"上一帧时刻"语义使用；这个字段在 `advance()` **与** `applyInput()`
   *  两处都会被推高，专门吸收"同一帧间隙内多次输入、修正时间戳可能倒序"这类现场时序噪声。 */
  private lastDeliveryKeyMs: number | null = null
  /** 27-2 第二阶段 c（根因 B，裁定 3）：掉血已经积分到的谱面时刻。`advance()` 与输入前的被动扫除（`sweepPassiveBefore`）共用，
   *  保证同一段掉血不会被积分两次；`null` 表示还没有任何推进（掉血从 `drainStartTimeMs` 起算）。 */
  private drainCursorMs: number | null = null
  /** 对应官方 `ModAdaptiveSpeed.precedingEndTimes`：只登记 `hasHitWindows` 的物件（圆圈/滑条头，
   *  见 `judgeCircle` 调用点），键就是 `OsuCircleState` 引用本身——`loadBeatmap` 时随 `circles`
   *  一起建好，不随 Adaptive Speed 是否启用而变化（启用与否只影响要不要读它）。 */
  private adaptivePrecedingEndTimes: Map<OsuCircleState, number> = new Map()
  /** 26b 号票：官方 `ModAdaptiveSpeed.ratesForRewinding`——`feedAdaptiveSpeed` 每次 `pushHitResult`
   *  被挤出队头的旧速率按物件记下来，`seekTo()` 弹栈撤销这个物件的判定时用它调用 `revertHitResult`
   *  塞回去,补上票面点名的"Adaptive Speed 回退"（官方 `OnRevertResult` 分支）。键用 `unknown`——
   *  这里只把它当引用相等的 Map key,不需要收窄成 `OsuCircleState`（`JudgementResult.hitObject`
   *  本身就是 `unknown`）。 */
  private adaptiveRatesForRewinding: Map<unknown, number> = new Map()
  /** 26 号票：判定栈——见 `judgementStack.ts` 头注释。四个模式各自持有一份，本文件是其中一个
   *  接线点。 */
  private judgementStack = new JudgementStack()
  /** 26 号票：转盘 tick → 所属转盘的反向索引，`seekTo()` 靠它判断一次弹栈动作影响了哪个转盘的
   *  累积旋转状态（`accumulatedRotationSinceCompletion` 等字段不受 `JudgementStack` 管辖，需要
   *  单独重置+重新积分，见 `resetSpinnerAccumulator`）。 */
  private tickToSpinner: Map<OsuSpinnerTickState, OsuSpinnerState> = new Map()
  /** 28b 号票：打击音事件监听器——见 `types.ts` `RulesetSoundListener` 文档。 */
  private soundListener: RulesetSoundListener | null = null
  /** 39f 段 A：转盘音的皮肤开关（`spinnerFrequencyModulate`，缺省 true，见下方访问器）。 */
  private spinnerFrequencyModulateOption = true
  /** 25e 段 0：输入事件监听器（视觉与按键计数用）——见 `types.ts` `RulesetInputListener` 文档。 */
  private inputListener: RulesetInputListener<OsuTrackedAction | undefined> | null = null
  /** 17b S1 裁定 1c：谱面控制点（`loadBeatmap` 写入，`dispose` 清空）。只读，供 kiai 与拍点（17b S2 渲染器）使用。 */
  private beatmapControlPoints: ControlPointInfo | null = null
  /** 17c：谱面的 CS（`loadBeatmap` 写入，已烤 HR / EZ，`dispose` 清空）。光标的自动尺寸（`OsuCursor.cs:107-111`）与游玩区边框的外扩（`OsuPlayfield.cs:170-172`）读它。 */
  private beatmapCircleSize: number | null = null
  /** 17b S1 裁定 1a：被挡回的按下（note lock / 太早）的只追加历史，`applyInput` 写入，`seekTo()` 按 `timeMs <= targetMs` 过滤。 */
  private rejectedPressLog: RejectedPress[] = []
  /** 51 R1（P1-38）：连击组的最后一个顶层物件（普通圆圈 / 滑条 / 转盘，官方 `LastInCombo`），`loadBeatmap` 写入。 */
  private comboEnds: Set<OsuCircleState | OsuSliderState | OsuSpinnerState> = new Set()

  /** 顶层物件的 `osuComboGroup`（官方 `IHasComboInformation` 的 `NewCombo` / `LastInCombo`，`OsuHealthProcessor.cs:28-51`）。 */
  private comboGroupOf(top: OsuCircleState | OsuSliderState | OsuSpinnerState): { newCombo: boolean; lastInCombo: boolean } {
    return { newCombo: top.newCombo, lastInCombo: this.comboEnds.has(top) }
  }

  /** 17b S1 裁定 1a：被挡回的按下（只读，按 `timeMs` 非降序）。 */
  get rejectedPresses(): readonly RejectedPress[] {
    return this.rejectedPressLog
  }

  /** 17c：谱面的 CS（只读）；未加载谱面或已 `dispose()` 时为 `null`。 */
  get circleSize(): number | null {
    return this.beatmapCircleSize
  }

  /** 17b S1 裁定 1c：谱面控制点（只读）；未加载谱面或已 `dispose()` 时为 `null`。 */
  get controlPoints(): ControlPointInfo | null {
    return this.beatmapControlPoints
  }

  setSoundListener(listener: RulesetSoundListener | null): void {
    this.soundListener = listener
  }

  /** 39f 段 A：转盘音的皮肤开关（ruleset 选项）。官方 `DrawableSpinner.cs:226` `skin.GetConfig<bool>(SpinnerFrequencyModulate)?.Value ?? true`，
   *  缺省 true。为真：转盘音频率 = min(100000/44100, 20000/44100 + 未夹完成度 × 40000/44100)（`:286-288`，latest-20261126）；为假：恒为 1。段 C 从皮肤读它之后设置（本段不接皮肤）。 */
  get spinnerFrequencyModulate(): boolean {
    return this.spinnerFrequencyModulateOption
  }

  set spinnerFrequencyModulate(value: boolean) {
    this.spinnerFrequencyModulateOption = value
  }

  /** 25e 段 0：见 `types.ts` `ModeRuleset.setInputListener`。 */
  setInputListener(listener: RulesetInputListener<OsuTrackedAction | undefined> | null): void {
    this.inputListener = listener
  }

  loadBeatmap(beatmap: Beatmap, options?: LoadBeatmapOptions): void {
    const scale = csToScale(beatmap.difficulty.circleSize)
    const radius = csToRadius(beatmap.difficulty.circleSize)
    const preemptMs = arToPreemptMs(beatmap.difficulty.approachRate)
    const fadeInMs = preemptToFadeInMs(preemptMs)
    const windows = odToHitWindows(beatmap.difficulty.overallDifficulty)
    const od = beatmap.difficulty.overallDifficulty

    // 39e（D375、D378）：连击信息统一由官方 UpdateComboInformation 的移植给出（osu 与 catch 共用同一个函数）。
    // 22f：连击信息按物件顺序取（下标），不按物件引用——RD 在堆叠之后换了物件，但顺序与连击标记不变。
    const comboInformation = computeComboInformation(beatmap.hitObjects)
    // 51 R1（P1-38）：官方 `OsuHitObject.UpdateComboInformation`（:196-204）在下一个物件开新连击时把本物件记成 LastInCombo；
    // 谱面最后一个物件没有下一个，不是。开新连击的（非转盘）物件 `indexInCurrentCombo` 恰为 0。
    const lastInComboAt = (order: number): boolean => {
      const next = beatmap.hitObjects[order + 1]
      return next !== undefined && next.kind !== 'spinner' && comboInformation[order + 1]?.indexInCurrentCombo === 0
    }
    this.comboEnds = new Set()

    // 22f：官方相位 `WorkingBeatmap.cs:345-349`——RD 是 `IApplicableToBeatmap`，排在堆叠（PostProcess）之后，不重算堆叠高度。
    const stackedBeforeMods = computeStacking(beatmap)
    const random = osuRandomOptionsOf(options?.mods ?? [], options?.modSettings)
    // 22l：SY 的强调色在载入时按各物件的时刻算好（`OsuModSynesthesia.cs:41-44`），物件状态只留引用；不开 SY 恒为 null。
    const syControlPoints = options?.mods?.includes('SY') ? beatmap.controlPoints : null
    const accentAt = (time: number): RgbColour | null => (syControlPoints ? synesthesiaRgbAt(syControlPoints, time) : null)
    const stackedAll = random ? applyOsuRandom(beatmap, stackedBeforeMods, random) : stackedBeforeMods
    const circles: OsuCircleState[] = []
    const sliders: OsuSliderState[] = []
    const spinners: OsuSpinnerState[] = []
    const descriptors: JudgementDescriptor[] = []
    const tickToSpinner: Map<OsuSpinnerTickState, OsuSpinnerState> = new Map()
    let clickIndex = 0
    let sliderIndex = 0
    let spinnerIndex = 0
    let beatmapOrder = 0

    for (const { object, stackHeight } of stackedAll) {
      const order = beatmapOrder++ // 17b S2b：谱面顺序（`stackedAll` 与 `beatmap.hitObjects` 同序，`stacking.ts` 的 `resolve`；`applyOsuRandom` 也保序）
      const info = comboInformation[order]
      const comboIndex = info?.comboIndex ?? 0
      const comboIndexWithOffsets = info?.comboIndexWithOffsets ?? 0
      const indexInCurrentCombo = info?.indexInCurrentCombo ?? 0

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
          comboIndexWithOffsets,
          accent: accentAt(object.time),
          indexInCurrentCombo,
          judged: false,
          result: null,
          sliderRef: null,
          samples: object.samples,
          deliveredPresses: [],
          newCombo: object.newCombo,
          beatmapOrder: order,
          judgedAtMs: null,
        }
        circles.push(c)
        if (lastInComboAt(order)) this.comboEnds.add(c)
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
          comboIndexWithOffsets,
          accent: accentAt(model.startTime),
          indexInCurrentCombo,
          judged: false,
          result: null,
          sliderRef: null,
          samples: object.nodeSamples[0] ?? object.samples,
          deliveredPresses: [],
          newCombo: object.newCombo,
          beatmapOrder: order,
          judgedAtMs: null,
        }

        const pathPoints = model.geometry.calculatedPath.map((p) => ({ x: headX + p.x, y: headY + p.y }))
        // 28b-fix 号：`Slider.cs:263` 的 `tickSample` 对整条滑条只算一次（所有 tick 共用同一条,
        // 不按 tick 序号区分——见 `OsuSliderNestedState.samples` 头注释）。
        const tickSample = deriveSliderTickSample(object.samples)
        const tickSamples: readonly HitSamplePlayback[] = tickSample ? [tickSample] : []
        const nested: OsuSliderNestedState[] = []
        let repeatOccurrence = 0
        for (const e of model.nested) {
          if (e.kind === 'head') continue
          const rel = sliderNestedRelativePosition(model, e.pathProgress)
          // 28b 号票：节点采样映射见 `OsuSliderNestedState.samples` 头注释——`repeat`/`tail` 各自
          // 取 `NodeSamples` 对应下标,`tick` 用整条滑条共用的 `tickSample`。
          let nodeSamples: readonly HitSamplePlayback[] = tickSamples
          if (e.kind === 'repeat') {
            repeatOccurrence += 1
            nodeSamples = object.nodeSamples[repeatOccurrence] ?? []
          } else if (e.kind === 'tail') {
            nodeSamples = object.nodeSamples[object.nodeSamples.length - 1] ?? []
          }
          // 22l：尾取整条滑条的结束时刻（尾自己的 StartTime 比真实结束早 36 ms，`OsuModSynesthesia.cs:39-43`），tick 与折返取自己的时刻。
          nested.push({ kind: e.kind, time: e.time, x: headX + rel.x, y: headY + rel.y, judged: false, result: null, judgedAtMs: null, samples: nodeSamples, accent: accentAt(e.kind === 'tail' ? model.endTime : e.time) })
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
          comboIndexWithOffsets,
          pathPoints,
          spanDuration: model.spanDuration,
          spanCount: model.spanCount,
          head,
          nested,
          geometry: model.geometry,
          tracking: false,
          slidingSamples: deriveSlidingSamples(object.samples),
          headHitPresses: [],
          headHitAction: null,
          headHitTimeMs: null,
          trackingTransitions: [],
          newCombo: object.newCombo,
          beatmapOrder: order,
        }
        head.sliderRef = slider

        circles.push(head)
        sliders.push(slider)
        if (lastInComboAt(order)) this.comboEnds.add(slider)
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
          comboIndexWithOffsets,
          samples: object.samples,
          spinningSample: deriveSpinningSample(object.samples),
          bonusSample: deriveSpinnerBonusSample(object.samples),
          bonusMaxSample: deriveSpinnerBonusMaxSample(object.samples),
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
          currentRotationDeg: 0,
          dampedRotationDeg: 0,
          lastDampAtMs: null,
          timeStartedMs: null,
          completedAtMs: null,
          lastFullSpinChangeMs: null,
          fullSpinTimesMs: [],
          newCombo: object.newCombo,
          beatmapOrder: order,
          scale,
          accent: accentAt(object.time),
        }
        spinners.push(spinner)
        if (lastInComboAt(order)) this.comboEnds.add(spinner)
        for (const t of ticks) {
          const maxResult = t.kind === 'bonus' ? HitResult.LargeBonus : HitResult.SmallBonus
          descriptors.push({ maxResult, hasHitWindows: false, endTimeMs: t.nominalTime, gameplayRate: 1 })
          tickToSpinner.set(t, spinner)
        }
        descriptors.push({ maxResult: HitResult.Great, hasHitWindows: false, endTimeMs: object.endTime, gameplayRate: 1 })
      }
      // maniaHold 不会出现在 osu! 谱面（parser 按 general.mode 分支产出物件类型）。
    }

    this.circles = circles
    this.sliders = sliders
    this.spinners = spinners
    this.passiveScanCircleFrom = 0
    this.passiveScanSliderFrom = 0
    this.resetPassiveLoopScan()
    this.maxSliderPreemptMs = sliders.reduce((m, s) => Math.max(m, s.preemptMs), 0)
    this.tickToSpinner = tickToSpinner
    this.beatmapControlPoints = beatmap.controlPoints
    this.beatmapCircleSize = beatmap.difficulty.circleSize
    this.judgementStack = new JudgementStack()
    this.judgedCount = 0
    this.totalJudgeableCount = descriptors.length
    this.cursor = new CursorTrack()
    this.spunOut = options?.mods?.includes('SO') === true

    this.scoreProcessor = new OsuScoreProcessor()
    this.scoreProcessor.applyBeatmap(descriptors)
    // 22b 号票：`ScoreProcessor.cs:418-424` `Ruleset.CreateScoreMultiplierCalculator(new
    // ScoreMultiplierContext(BeatmapInfo.Difficulty)).CalculateFor(Mods)`——上下文是**未烤 HR/EZ**
    // 的原始难度，见 `LoadBeatmapOptions.rawDifficulty` 文档。
    {
      const mods = options?.mods ?? []
      const rawDifficulty = options?.rawDifficulty ?? beatmap.difficulty
      const calculator = new OsuScoreMultiplierCalculator({
        difficultyWithoutMods: {
          circleSize: rawDifficulty.circleSize,
          approachRate: rawDifficulty.approachRate,
          overallDifficulty: rawDifficulty.overallDifficulty,
          drainRate: rawDifficulty.hpDrainRate,
        },
      })
      this.scoreProcessor.setScoreMultiplier(calculator.calculateFor(modsWithSettings('osu', mods, options?.modSettings)))
    }

    const drainStartTime = beatmap.hitObjects.length > 0 ? beatmap.hitObjects[0]!.time : 0
    this.healthProcessor = new OsuHealthProcessor(drainStartTime, 0)
    // 26b 号票："本轮补上"——osu! 官方 `OsuHealthProcessor : DrainingHealthProcessor`，此前
    // `advance()` 从不调 `updateDrain()`（leader 已核实，见票面）。`topLevelObjects` 用真实的
    // 顶层物件起止时间（圆圈自身、滑条头到滑条尾、转盘头到转盘尾——不含滑条 tick/转盘 tick 这些
    // 嵌套判定的名义时刻），对照官方 `noDrainPeriodTracker` 只读 `beatmap.HitObjects`（顶层）
    // 这条约束（`healthProcessor.ts` `computeNoDrainPeriod` 头注释）。
    const topLevelObjects: Array<{ startTimeMs: number; endTimeMs: number }> = []
    for (const c of circles) if (!c.sliderRef) topLevelObjects.push({ startTimeMs: c.time, endTimeMs: c.time })
    for (const s of sliders) topLevelObjects.push({ startTimeMs: s.startTime, endTimeMs: s.endTime })
    for (const sp of spinners) topLevelObjects.push({ startTimeMs: sp.startTime, endTimeMs: sp.endTime })
    this.healthProcessor.applyBeatmap(descriptors, {
      hpSetting: beatmap.difficulty.hpDrainRate,
      breaks: beatmap.breaks.map((b) => ({ startTime: b.startTime, endTime: b.endTime })),
      topLevelObjects,
    })
    // 27-2：回放的失败门。装在模拟之后（模拟用满分判定，不过门）；实况与 autoplay 不传，HP 保持无否决。
    attachFailMods(this.healthProcessor, options?.mods ?? [], 'osu', { replayFailVeto: options?.failVeto, modSettings: options?.modSettings })
    this.onJudgementCommitted = options?.onJudgementCommitted ?? null
    this.tagJudgement = options?.tagJudgement ?? null

    // Adaptive Speed：对应官方 `ModAdaptiveSpeed.ApplyToBeatmap`——只有圆圈/滑条头
    // （`judgeCircle` 的 `hasHitWindows:true`）参与，见类字段注释。
    this.adaptivePrecedingEndTimes = computePrecedingEndTimes(circles.map((c) => ({ hitObject: c, endTimeMs: c.time })))
    this.adaptiveRatesForRewinding = new Map()
    this.adaptiveSpeedState = null
    this.lastAdvanceTimeMs = null
    this.drainCursorMs = null
    this.passiveSampledUntilMs = null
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
    this.drainCursorMs = null
  }

  /** 对应官方 `ModAdaptiveSpeed.ApplyToDrawableHitObject` 的 `OnNewResult` 分支——只有登记在
   *  `adaptivePrecedingEndTimes` 里的物件（`hasHitWindows:true`）才参与，其余物件（滑条 tick/尾、
   *  转盘）调用这个方法时会因为查不到 preceding end time 而直接是 no-op，等价官方
   *  `shouldProcessResult` 的 `precedingEndTimes.ContainsKey` 检查。
   *
   *  26b 号票：把 `pushHitResult` 挤出队头的旧速率记进 `adaptiveRatesForRewinding`——官方
   *  `if (ratesForRewinding.ContainsKey(result.HitObject)) return;` 那条重入保护也照抄（同一个
   *  物件在被真正撤销之前不应该出现第二次 `OnNewResult`,本仓库不会触发这条,但保留判据与官方
   *  逐字对应）。 */
  private feedAdaptiveSpeed(hitObject: OsuCircleState, endTimeMs: number, timeOffsetMs: number, result: HitResult): void {
    if (!this.adaptiveSpeedState) return
    if (this.adaptiveRatesForRewinding.has(hitObject)) return
    const precedingEndTimeMs = this.adaptivePrecedingEndTimes.get(hitObject)
    if (precedingEndTimeMs === undefined) return
    const relativeRateChange = getRelativeRateChange({
      isHit: isHit(result),
      hitObjectEndTimeMs: endTimeMs,
      precedingEndTimeMs,
      timeAbsoluteMs: endTimeMs + timeOffsetMs,
    })
    const { state, dequeuedRate } = pushHitResult(this.adaptiveSpeedState, relativeRateChange)
    this.adaptiveSpeedState = state
    this.adaptiveRatesForRewinding.set(hitObject, dequeuedRate)
  }

  /** 26b 号票：官方 `ModAdaptiveSpeed.ApplyToDrawableHitObject` 的 `OnRevertResult` 分支——
   *  `seekTo()` 弹栈撤销判定时调用。查不到 `adaptiveRatesForRewinding` 记录（没参与过、或
   *  Adaptive Speed 未启用）时是 no-op，等价官方 `ratesForRewinding.TryGetValue` 失败直接
   *  `return`。 */
  private revertAdaptiveSpeed(hitObject: unknown): void {
    if (!this.adaptiveSpeedState) return
    const dequeuedRate = this.adaptiveRatesForRewinding.get(hitObject)
    if (dequeuedRate === undefined) return
    this.adaptiveSpeedState = revertHitResult(this.adaptiveSpeedState, dequeuedRate)
    this.adaptiveRatesForRewinding.delete(hitObject)
  }

  /** 当前 advance() 帧内收集被动判定的批（根因 B，见 PassiveJudgementBatch）；非 advance 期间为 null，输入判定立即应用。 */
  private passiveBatch: PassiveJudgementBatch | null = null
  /** 176：本批里进批的滑条头的位置。被它卡住的 tick / 折返 / 尾排在它之后（见 `nestedPassiveSlot`）。每批开始时清空。 */
  private readonly batchHeadSlots = new Map<OsuCircleState, PassiveSlot>()
  /** 181：被动判定已经采样到的谱面时刻（`samplePassiveBefore` 从它之后的网格点接着采）。`advance` 推到本帧，输入前的扫除推到最后一个采过的网格点；
   *  null 表示还没有推进过（首帧不补采）。`seekTo` 置回重推起点。 */
  private passiveSampledUntilMs: number | null = null
  /** 181：`samplePassiveBefore` 期间各滑条「打头键规则」的解锁时刻（见 `isValidTrackingKeyAt`）；不在补采样里时为 null。 */
  private unlockMemo: Map<OsuSliderState, number | null> | null = null
  /** 181：`isTrackingAt` 读光标位置用的暂存（不分配）。 */
  private readonly trackingCursorScratch = { x: 0, y: 0 }
  /** 180：正在求值的这次采样之前的那一次采样的时刻（网格点或 advance 的时刻）；`advanceSlider` 据此认出「上次就该判、被卡住、这次才放行」的嵌套物件。 */
  private prevPassiveSampleMs: number | null = null
  /** 181：`samplePassiveBefore` 的扫描起点——`circles` / `sliders` 里已判完的前缀长度（惰性推进，seek / 重载归零）。 */
  private passiveScanCircleFrom = 0
  private passiveScanSliderFrom = 0
  /** 188：`passivePass` 的扫描起点——滑条表里已退役的前缀、转盘表（只给扫除模式）里已判完的前缀长度（惰性推进，seek / 重载归零）。 */
  private passiveLoopSliderFrom = 0
  private passiveScanSpinnerFrom = 0
  /** 188：已退役的滑条——全部判完、结束时刻已过、`tracking` 已落到 false，并且在满足这三条之后经 `advanceSlider`（会发循环音状态）求值过一次，
   *  所以 `SamplePlayer` 已经收到过「不响」。之后每次再求值只会重复断言同一个状态，`passivePass` 不再碰它。`seekTo` 清空（判定被撤销、跟踪状态重算）。 */
  private passiveRetiredSliders = new Set<OsuSliderState>()
  /** 181：滑条出现时刻 = 开始 − preempt，扫描按它提前停；同一张谱 preempt 都一样，取最大值只是不依赖这一点。 */
  private maxSliderPreemptMs = 0

  /**
   * 181：在 (passiveSampledUntilMs, untilMs) 里每个整毫秒补一次被动判定的采样——圆圈的被动 miss 与滑条的跟踪 / tick / 尾，
   * 与 `passivePass` 同一套判据，只是不发滑条循环音、不推转盘（转盘的旋转按光标采样逐点积分，本来就不随帧步长变）。
   *
   * 官方每次更新都重算 Tracking 并当场判 tick / 尾（`SliderInputManager.cs:72-76,142-177`），更新频率是刷新率的 4 倍、上限 1000 Hz
   * （osu-framework `GameHost.cs:1314-1325,1338-1378`，默认 `FrameSync.Limit2x`，`FrameworkConfigManager.cs:42`），回放下还停在每一个回放帧上
   * （`FrameStabilityContainer.cs:216-247`，`FramedReplayInputHandler.cs:127-164`）。本仓一帧只看一次时，尾的宽限窗 (End − 36, End]
   * 与跟踪的迟滞（`isTrackingAt` 的半径取上一次采样的 Tracking）都只在帧时刻采样，结果随帧步长变（176 步长对拍 overlap 组 15/300 张）。
   * 这里取官方的上限 1 ms 作固定网格：网格点只由谱面时间决定，所以不管 advance 按多大步长调，采样点都是同一组整毫秒（加上回放帧与
   * advance 自己的时刻），判定不再随渲染帧率变。网格点上的判定照常进本批，帧末按实际时刻排序入账（176）。
   */
  private samplePassiveBefore(untilMs: number): void {
    const from = this.passiveSampledUntilMs
    if (from === null || untilMs <= from) return
    const firstGrid = Math.floor(from) + 1
    if (firstGrid >= untilMs) return
    // 只看这一段里可能有被动判定或跟踪变化的物件：未判的圆圈里 meh 窗在 untilMs 之前就过完的；未判完、在 untilMs 之前已出现的滑条。
    // 两张表都按开始时刻升序（解析器按时间稳定排序，`parser.ts` 的 `stableSortByTime`）：跳过已判完的前缀（游标只在 seek / 重载时归零），
    // 开始时刻够晚的就停。现场游玩每个指针事件都会经 `sweepPassiveBefore` 进来，不能每次整表扫。
    const circleList = this.circles
    while (this.passiveScanCircleFrom < circleList.length && circleList[this.passiveScanCircleFrom]!.judged) this.passiveScanCircleFrom++
    const circles: OsuCircleState[] = []
    for (let i = this.passiveScanCircleFrom; i < circleList.length; i++) {
      const c = circleList[i]!
      if (c.time >= untilMs) break
      if (!c.judged && c.time + c.windows.meh < untilMs) circles.push(c)
    }
    const sliderList = this.sliders
    const sliderDone = (s: OsuSliderState): boolean => s.head.judged && s.nested.every((n) => n.judged)
    while (this.passiveScanSliderFrom < sliderList.length && sliderDone(sliderList[this.passiveScanSliderFrom]!)) this.passiveScanSliderFrom++
    const sliders: OsuSliderState[] = []
    for (let i = this.passiveScanSliderFrom; i < sliderList.length; i++) {
      const s = sliderList[i]!
      if (s.startTime - this.maxSliderPreemptMs >= untilMs) break
      if (s.startTime - s.preemptMs >= untilMs || sliderDone(s)) continue
      sliders.push(s)
    }
    if (circles.length === 0 && sliders.length === 0) return
    let last = from
    this.unlockMemo = new Map()
    try {
      for (let g = firstGrid; g < untilMs; g++) {
        this.prevPassiveSampleMs = last
        for (const c of circles) {
          if (c.judged) continue
          const timeOffsetMs = g - c.time
          if (!canBeHit(timeOffsetMs, c.windows)) {
            this.judgeCircle(c, defaultMinResultFor(HitResult.Great), timeOffsetMs, { press: null, cursorAtHit: this.closestPressOf(c) }, c.windows.meh, g)
          }
        }
        for (const s of sliders) {
          if (g >= s.startTime - s.preemptMs) this.advanceSlider(s, g, false, false)
        }
        last = g
      }
    } finally {
      this.unlockMemo = null
    }
    this.passiveSampledUntilMs = last
  }

  advance(trackTimeMs: number): void {
    // 26c 号票：投递键先推到不早于这一帧——本帧内触发的被动判定（下面的 circle/slider/spinner
    // 循环）用 `deliveryKeyMs(trackTimeMs)` 算出的键因此恒等于 `trackTimeMs` 本身（`raw===
    // lastDeliveryKeyMs` 时 `Math.max` 是恒等运算），与 26b-fix 之前的行为完全一致；真正起作用的
    // 是"这一帧之后、下一次 advance() 之前"到达的现场输入——它们的 `deliveryKeyMs` 调用会读到这里
    // 刚推高的值当下限。
    this.lastDeliveryKeyMs = this.lastDeliveryKeyMs === null ? trackTimeMs : Math.max(this.lastDeliveryKeyMs, trackTimeMs)
    // 26b 号票：`previousTrackTimeMs` 是"上一次 advance() 的谱面时间"——`lastAdvanceTimeMs`
    // 一个字段同时供 Adaptive Speed 帧阻尼与被动掉血（`updateDrain`）共用，两者都需要同一个
    // "上一帧时刻"语义（首帧没有上一帧,按"这一帧自己"处理,等价 0 差值）,没有必要各开一个字段。
    const previousTrackTimeMs = this.lastAdvanceTimeMs === null ? trackTimeMs : this.lastAdvanceTimeMs

    // Adaptive Speed：对应官方 `ModAdaptiveSpeed.Update(Playfield)`——每帧把 `speedChange` 向
    // `targetRate` 阻尼推进，`elapsedFrameTimeMs` 与官方 `Clock.ElapsedFrameTime` 同源
    // （同一条谱面时钟前后两帧的差值）。首帧（`lastAdvanceTimeMs===null`）没有"上一帧"，
    // 按 0 处理——等价游戏刚开始那一帧的边界。
    if (this.adaptiveSpeedState) {
      this.adaptiveSpeedState = stepFrame(this.adaptiveSpeedState, trackTimeMs - previousTrackTimeMs)
    }
    // 官方 `DrainingHealthProcessor.Update()`——见 `healthProcessor.ts` 头注释与本票报告
    // "osu 被动掉血"一条（"本轮补上"）。`updateDrain` 内部已经处理 `noDrainPeriod`/两端钳位/
    // `drainLenience` 判据，这里不需要重复判断。
    // 根因 A（27-2 第一阶段 c）：首帧（lastAdvanceTimeMs===null）的掉血起点取 drainStartTime，不取本帧。
    // 官方 DrainingHealthProcessor.Update 的起点是 Clamp(Time.Current − Time.Elapsed, DrainStartTime, gameplayEndTime)
    // （DrainingHealthProcessor.cs:93）。原来按 previousTrackTimeMs（即本帧）起算，前跳的首帧 [drainStartTime, 本帧] 整段掉血丢失。
    // Adaptive Speed 的帧间阻尼仍用 previousTrackTimeMs（上面已算），不受影响。
    const healthBeforeFrame = this.healthProcessor.health
    const drainFromMs = this.drainCursorMs ?? this.healthProcessor.drainStartTimeMs
    this.lastAdvanceTimeMs = trackTimeMs

    // 根因 B（27-2 第一阶段 c）：被动判定在帧内收集，帧末按规范时刻统一应用，应用前先把掉血推进到它的规范时刻
    // （见 PassiveJudgementBatch）。原来整段掉血先于全部判定生效，一次前跳的每个判定都吃到帧末的血量。
    const batch = new PassiveJudgementBatch()
    this.passiveBatch = batch
    this.batchHeadSlots.clear()
    try {
      this.samplePassiveBefore(trackTimeMs)
      this.prevPassiveSampleMs = this.passiveSampledUntilMs
      this.passivePass(trackTimeMs, false)
    } finally {
      this.passiveBatch = null
    }
    if (this.passiveSampledUntilMs === null || trackTimeMs > this.passiveSampledUntilMs) this.passiveSampledUntilMs = trackTimeMs
    // 掉血游标已经超过本帧（输入先行推进过掉血，见 sweepPassiveBefore）：这段掉血与日志都已覆盖，不再积分、不再记日志（日志须单调）。
    const lagging = trackTimeMs < drainFromMs
    batch.flush(lagging ? null : (from, to) => this.healthProcessor.updateDrain(from, to, false), drainFromMs, trackTimeMs)
    if (!lagging) {
      this.healthProcessor.recordDrainFrame(trackTimeMs, healthBeforeFrame)
      this.drainCursorMs = trackTimeMs
    }
  }

  /**
   * 27-2 第二阶段 c（根因 B，裁定 3）：输入在 `timeMs` 生效之前，先判完规范时刻早于它的被动结果。与 advance(timeMs) 的被动部分
   * 同一套判据、同一个批与掉血积分；`lastAdvanceTimeMs`、自适应速度不动。只有确有判定到期时才推进掉血游标并记一条日志，
   * 所以没有到期判定的输入（含全部回放输入，它们紧跟在所在帧的 advance 之后）不改任何状态。
   */
  private sweepPassiveBefore(timeMs: number): void {
    const from = this.drainCursorMs ?? this.healthProcessor.drainStartTimeMs
    if (timeMs <= from) return
    const judgedBefore = this.judgedCount
    const healthBefore = this.healthProcessor.health
    // 180：判定栈的键先推到这次扫除的时刻，与 advance 开头同一做法——批内按实际时刻重排（转满一圈的入账可能排到更晚算出的被动判定前面），
    // 键各取各的就会倒序。这次输入自己的键本来就是它（`applyInput` 紧接着 `deliveryKeyMs(input.timeMs)`），不改后续任何键。
    this.lastDeliveryKeyMs = this.lastDeliveryKeyMs === null ? timeMs : Math.max(this.lastDeliveryKeyMs, timeMs)
    const batch = new PassiveJudgementBatch()
    this.passiveBatch = batch
    this.batchHeadSlots.clear()
    try {
      this.samplePassiveBefore(timeMs)
      this.prevPassiveSampleMs = this.passiveSampledUntilMs
      this.passivePass(timeMs, true)
    } finally {
      this.passiveBatch = null
    }
    if (this.judgedCount === judgedBefore) return
    batch.flush((f, t) => this.healthProcessor.updateDrain(f, t, false), from, timeMs)
    this.healthProcessor.recordDrainFrame(timeMs, healthBefore)
    this.drainCursorMs = timeMs
  }

  /**
   * 被动判定的一次扫描（`advance` 与 `sweepPassiveBefore` 共用）。扫除模式下，滑条与转盘只在该时刻确有到期判定时才调用：
   * 调用本身会推进音效循环与转盘的光标消费，没有判定时不应产生这些副作用。
   */
  private passivePass(trackTimeMs: number, sweep: boolean): void {
    // 188：三张表都按开始时刻升序（解析器稳定排序，`parser.ts` 的 `stableSortByTime`），只扫「游标之后、开始时刻早于本次时刻」的那一段——
    // 现场游玩每个指针事件都经 `sweepPassiveBefore` 进来，整表扫随物件数线性。游标只越过「不会再有任何判定 / 状态变化」的前缀，
    // 跳过的物件与原来整表扫时的空操作一一对应，所以判定、入账顺序都与原来相同（`seekTo` / `dispose` / 装载把游标归零）。
    const circleList = this.circles
    while (this.passiveScanCircleFrom < circleList.length && circleList[this.passiveScanCircleFrom]!.judged) this.passiveScanCircleFrom++
    for (let i = this.passiveScanCircleFrom; i < circleList.length; i++) {
      const c = circleList[i]!
      // meh 窗不为负，开始时刻不早于本次时刻的圆圈 `canBeHit` 恒真；之后的开始时刻只会更晚。
      if (c.time >= trackTimeMs) break
      if (c.judged) continue
      const timeOffsetMs = trackTimeMs - c.time
      if (!canBeHit(timeOffsetMs, c.windows)) {
        // 被动阈值 = meh 窗：DrawableHitCircle.cs:131-137 的 !CanBeHit(timeOffset) 判 Miss；CanBeHit 即 timeOffset <= WindowFor(Meh)（HitWindows.cs:109；OsuHitWindows.cs:25 允许 Meh）。
        // 17d（D301）：被动 miss 也记 `ClosestPressPosition`——官方 `CheckForResult(false)` 的 `ApplyResult` 带 `computeHitPosition()`（DrawableHitCircle.cs:139-145）。
        this.judgeCircle(c, defaultMinResultFor(HitResult.Great), timeOffsetMs, { press: null, cursorAtHit: this.closestPressOf(c) }, c.windows.meh, trackTimeMs)
      }
    }
    // 滑条：游标越过「已退役」的前缀（见 `passiveRetiredSliders`）；出现时刻（开始 − preempt）晚于本次时刻的停（恰等于时就已出现，`isTrackingAt` 的下界是闭的）。
    // 这两类在原来的整表扫里只会重复断言「循环音不响」（`SamplePlayer.setLoopState` 幂等），状态与判定都不变。
    const sliderList = this.sliders
    const retired = this.passiveRetiredSliders
    while (this.passiveLoopSliderFrom < sliderList.length && retired.has(sliderList[this.passiveLoopSliderFrom]!)) this.passiveLoopSliderFrom++
    for (let i = this.passiveLoopSliderFrom; i < sliderList.length; i++) {
      const slider = sliderList[i]!
      if (slider.startTime - this.maxSliderPreemptMs > trackTimeMs) break
      if (retired.has(slider)) continue
      if (sweep) {
        if (!this.sliderPassiveDueAt(slider, trackTimeMs)) continue
      } else if (slider.startTime - slider.preemptMs > trackTimeMs && !slider.tracking) continue
      this.advanceSlider(slider, trackTimeMs, sweep)
      if (!slider.tracking && trackTimeMs > slider.endTime && slider.head.judged && slider.nested.every((n) => n.judged)) retired.add(slider)
    }
    // 转盘：扫除模式下判完的什么都不做、开始时刻不早于本次时刻的两个分支都不成立，所以用判完的前缀游标并按开始时刻停；
    // 非扫除模式照旧逐个调（判完之后阻尼 / 循环音仍要每帧推进，数量也少）。
    const spinnerList = this.spinners
    if (sweep) while (this.passiveScanSpinnerFrom < spinnerList.length && spinnerList[this.passiveScanSpinnerFrom]!.judged) this.passiveScanSpinnerFrom++
    for (let i = sweep ? this.passiveScanSpinnerFrom : 0; i < spinnerList.length; i++) {
      const spinner = spinnerList[i]!
      if (sweep && spinner.startTime >= trackTimeMs) break
      if (!sweep || this.spinnerPassiveDueAt(spinner, trackTimeMs)) this.advanceSpinner(spinner, trackTimeMs)
      else if (!spinner.judged && !this.spunOut && trackTimeMs > spinner.startTime) {
        // 180：扫除时先把这次输入之前已经到达的光标采样换成旋转量。转满一圈的 tick / bonus 因此与这段时间里的被动判定同批、按实际先后入账
        // （官方在处理那个指针事件的那次更新里入账，`DrawableSpinner.cs:318-361`）；不消费的话，它们要等帧末的 advance，排到这次扫除判掉的被动判定之后。
        // 只消费采样、不推 `processedUntilMs` / RPM / 阻尼（那些在 advance 里按帧更新，读到的旋转总量与原来相同）。
        const samples = this.cursor.samplesAfterSeq(spinner.consumedCursorSeq, spinner.startTime, Math.min(trackTimeMs, spinner.endTime))
        if (samples.length > 0) this.consumeSpinnerSamples(spinner, samples, trackTimeMs)
      }
    }
  }

  /** 188：`passivePass` 的游标与退役表归零（装载 / seek / 释放）。 */
  private resetPassiveLoopScan(): void {
    this.passiveLoopSliderFrom = 0
    this.passiveScanSpinnerFrom = 0
    this.passiveRetiredSliders.clear()
  }

  /** 滑条在 `trackTimeMs` 严格晚于某个到期时刻时才算"有到期的被动判定"（扫除模式：同一时刻的输入先于被动判定，与 `advanceSlider(…, exclusive)` 一致）。 */
  private sliderPassiveDueAt(slider: OsuSliderState, trackTimeMs: number): boolean {
    if (trackTimeMs < slider.startTime) return false
    return slider.nested.some((n) => !n.judged && trackTimeMs - n.time > (n.kind === 'tail' ? TAIL_LENIENCY_MS : 0))
  }

  /** 转盘在 `trackTimeMs` 严格晚于 `endTime` 才算有到期的被动判定（`advanceSpinner` 在 `endTime` 当刻起判定；扫除模式下同刻输入先行）。 */
  private spinnerPassiveDueAt(spinner: OsuSpinnerState, trackTimeMs: number): boolean {
    return !spinner.judged && trackTimeMs > spinner.endTime
  }

  /**
   * 26 号票：seek——把内部状态跳变到 `targetMs`，正确性靠"已判定条目按判定时刻 LIFO 撤销 +
   * 用 `advance()` 重新推导"（票面原话）。倒放（`targetMs` 早于已经判定过的条目）与快进
   * （`targetMs` 晚于当前进度）走同一个方法：`judgementStack.popAbove` 对快进是自然的
   * no-op（栈里没有任何条目的 `judgedAtMs` 会大于一个还没到达的未来时刻），随后的
   * `advance(targetMs)` 单次调用本来就是 O(物件数) 而非 O(距离)（`advance()` 本身是"整表扫一遍
   * 谁到期了"，不是"从头重放"），这正是验收条第 2 条要求的"耗时不随位置线性增长"。
   *
   * 转盘的旋转累积（`accumulatedRotationSinceCompletion` 等字段）不受 `JudgementStack` 管辖——
   * 见 `resetSpinnerAccumulator` 与 `onSpinnerSpinCompleted` 的下标化改写。
   *
   * 26b 号票：Adaptive Speed 回退（票面第 4 条）——`adaptiveSpeedState.recentRates` 队列现在跟着
   * 判定栈一起弹：每个被弹出的判定条目对应调一次 `revertAdaptiveSpeed(entry.result.hitObject)`
   * （官方 `ModAdaptiveSpeed.OnRevertResult`，见该方法头注释）,把 `pushHitResult` 当时挤出去的
   * 旧速率塞回队头、丢弃刚 push 的那个、重算 `targetRate`——与官方逐字对应。`targetRate` 本身有
   * 官方自己承认的非对称性（见 `adaptiveSpeedRate.ts` `revertHitResult` 头注释,不是本票引入的
   * 偏差）。`speedChange`（帧间阻尼的瞬时值,`stepFrame` 驱动）不属于判定快照,继续按"回退是新的
   * 第一帧"处理（`lastAdvanceTimeMs=null` 那行,与掉血共用同一个字段）——旧版本这里的"已知限制"
   * 描述已经过时,删掉。
   *
   * 返回值：本次实际从判定栈弹出（=撤销）的条目数——快进（`targetMs` 晚于任何已判定条目）恒为
   * 0；倒放时等于“(targetMs, 回退前进度] 区间内的物件数”，与 `targetMs` 本身在整首歌里的绝对
   * 位置无关。供成本测试断言“耗时不随位置线性增长”（票面验收条第 2 条），不供玩法逻辑消费。
   *
   * 26b-fix 号：被动掉血回退改用 `healthProcessor.popDrainLogAbove()` + `mergeRevertSteps()`
   * 精确重放（见两者头注释）——修 opus 核实 S2/S2c/live 三条。旧实现只在回退区间两端做一次
   * `updateDrain(reference, target)`,`isWithinNoDrainPeriod` 只看终点,一次跨 noDrain 边界的
   * 大跳变不等于逐步积分的逆运算；`reference` 取"最早被弹出判定条目的 judgedAtMs"在现场输入
   * 路径下还会与掉血进度标记本身不一致。现在改成：判定栈与掉血日志两路弹出、按真实发生时刻
   * 合并成一份回放序列、逐步撤销，`this.health` 因此精确等于"以掉血日志记录的历史步进"倒放
   * 回去的结果,不依赖回退区间跨越了几个 noDrain 边界。
   *
   * 26d 号票：合并回放之后、`targetMs` 之前的这一段"前跳尾巴"——26c 号票曾经改成
   * `stepDrainTo()`（掉血单独分步、判定仍然一次性补上），被 opus 核实用 `drainbound.mts` 证伪
   * （osu 播到 F0 再前跳 seekTo(5990/6010)：分步掉血+一次性判定给 `hasFailed=true`，60fps 逐帧
   * 给 `false`——原因见 `healthProcessor.ts` 里已删除的 `stepDrainTo` 注释）。改成直接分步调用
   * `this.advance()`——`advance()` 本身在同一次调用里先 `updateDrain()` 再判定到期物件
   * （见该方法),天然保证掉血与判定按同一份步进序列交替生效,与官方 `FrameStabilityContainer.
   * applyFrameStability` 逐帧推进整棵子树（`updateClock()` 后 `base.UpdateSubTree()`，
   * pinned-b11b274d :107-121/:254-277）等价。`drainReferenceTimeMs` 起点用
   * `getLastDrainLogAtMs() ?? drainStartTimeMs`（不再是 `?? targetMs`）——修 opus 核实
   * "emptylog" 一条：`drainLog` 为空说明这次 seek 落到了第一次真实 `updateDrain()` 之前
   * （全新实例，或回退到了历史最早点），此时应该从 `drainStartTime` 开始补步，不是从 `targetMs`
   * 自己开始补一个零长度步、把 `[drainStartTime, targetMs]` 这一整段被动掉血/回血全部吞掉。
   * `Math.min(..., targetMs)` 保证起点不晚于终点（`updateDrain` 内部钳位到
   * `[drainStartTime, gameplayEndTime]`，起点早于 `drainStartTime` 与起点等于 `drainStartTime`
   * 效果恒等)。循环用 `do...while` 保证至少调用一次 `advance()`（典型的纯回退场景
   * `drainReferenceTimeMs===targetMs`，循环体只跑一次、`advance(targetMs)` 走零长度步，
   * 与 26c 之前"总会调用一次 advance(targetMs)"的行为一致）。
   *
   * 性能：`popped.length` 仍然是 O(回退距离)，验收条第 2 条针对的是"不做归档式从零重放"，不是
   * "前跳时间跨度越大就不能多花时间"——官方自己的模型也是"每次真实更新最多追赶约 10ms" 摊薄在
   * 多个真实帧上,前跳一段没人播放过的区间本来就是 O(gap)，只是摊没摊在多帧的区别（票面原话见
   * 26 号票正文）。`OsuRuleset.seek.test.mts` 的成本测试只断言 `popped.length`（回退弹栈条目数），
   * 不测前跳墙钟耗时，这里不需要在两者之间取舍。
   */
  seekTo(targetMs: number): number {
    const popped = this.judgementStack.popAbove(targetMs)
    const drainPopped = this.healthProcessor.popDrainLogAbove(targetMs)
    const affectedSpinners = new Set<OsuSpinnerState>()
    for (const step of mergeRevertSteps(popped, drainPopped)) {
      if (step.kind === 'drain') {
        this.healthProcessor.restoreHealthAbsolute(step.entry.healthBefore)
        continue
      }
      const entry = step.entry
      this.scoreProcessor.revertResult(entry.result)
      this.healthProcessor.revertResult(entry.result)
      this.revertAdaptiveSpeed(entry.result.hitObject)
      entry.undo() // `undo()` 自己负责 `this.judgedCount--`，见各 `judge*` 方法传入的闭包。
      const spinner = this.spinnerOfHitObject(entry.result.hitObject)
      if (spinner) affectedSpinners.add(spinner)
    }
    // 2026-09-13 review 补的修复：只看"被弹栈的判定牵连到哪个转盘"会漏掉一类转盘——尚未达到
    // 第一个 tick 的旋转阈值（从没有产生过任何 `JudgementResult`，`judgementStack` 里根本没有
    // 它的条目）但 `processedUntilMs` 已经推进到了 targetMs 之后。这类转盘不在 `affectedSpinners`
    // 里，若不在这里补上，回退到 M 时它的 `totalRotationDeg`/`processedUntilMs` 会原样保留在
    // "回退前推进到的位置"，而不是"只播放到 M"应有的值——旋转累积本来就不受 `JudgementStack`
    // 管辖（同一条架构边界，见 `resetSpinnerAccumulator` 注释），不能靠"有没有判定条目被弹栈"
    // 这个代理指标来判断"要不要重置"。已判定完成（`judged===true`）的转盘不应该被这条规则误伤：
    // `advanceSpinner` 见 `judged===true` 直接 return，重置了也没有 `advance()` 会补回来。
    for (const spinner of this.spinnerStates) {
      if (!spinner.judged && spinner.processedUntilMs > targetMs) affectedSpinners.add(spinner)
    }
    // 见 `CursorTrack.truncateAfter` 头注释——防御性加固（有界内存 + 保护 down/up 区间），
    // 不是靠它才能通过本文件的测试：`recordMove` 自带的单调时间戳保护已经让"重新喂入历史同一份
    // 回放帧"这个最常见场景天然幂等，详情与诚实的实测结论见该方法头注释。
    this.cursor.truncateAfter(targetMs)
    // 24e 号票修复轮 2：`headHitPresses` 是 append-only 的按下历史（同上一行 `cursor` 的区间
    // 一样，按 `timeMs` 非降序推入），回退/前跳都要按 `timeMs <= targetMs` 过滤——过滤掉的是
    // 数组尾部（更晚的按下），数组第 0 项（若还在）恒是"至今仍然成立的最早一次合格按下"，直接
    // 拿它重算两个镜像字段。前跳（`targetMs` 晚于任何已记录的按下）时过滤是 no-op，与
    // `cursor.truncateAfter` 同款语义。
    for (const slider of this.sliders) {
      if (slider.headHitPresses.length === 0) continue
      slider.headHitPresses = slider.headHitPresses.filter((p) => p.timeMs <= targetMs)
      slider.headHitAction = slider.headHitPresses[0]?.action ?? null
      slider.headHitTimeMs = slider.headHitPresses[0]?.timeMs ?? null
    }
    // 17d（DEBTS D301）：圆圈的按下记录（`OsuCircleState.deliveredPresses`）与上面的 `headHitPresses` 同款——只追加、按 `timeMs`
    // 非降序，回退/前跳都按 `timeMs <= targetMs` 过滤。被弹栈撤销判定的圆圈回到未判，它的"离圆心最近"只能看回退点之前送到过的按下。
    for (const c of this.circles) {
      if (c.deliveredPresses.length === 0) continue
      c.deliveredPresses = c.deliveredPresses.filter((p) => p.timeMs <= targetMs)
    }
    // 17b S1 裁定 1a：被挡回的按下与 `deliveredPresses` 同款——只追加、按 `timeMs` 过滤；回退后这些按下会被重新喂入（它们的挡回结果由回退点的状态决定）。
    this.rejectedPressLog = this.rejectedPressLog.filter((p) => p.timeMs <= targetMs)
    for (const spinner of affectedSpinners) this.resetSpinnerAccumulator(spinner)
    // 26d 号票：合并回放之后到 `targetMs` 的尾巴——不再单独分步掉血再一次性判定（`stepDrainTo`
    // 已删除，见 `healthProcessor.ts` 注释），改成直接分步调用 `this.advance()`，让掉血与判定
    // 按同一份步进序列交替生效（方法头注释）。`drainReferenceTimeMs` 为空日志时退回
    // `drainStartTimeMs` 而不是 `targetMs` 自己——修 opus 核实"emptylog"一条。
    const drainReferenceTimeMs = Math.min(
      this.healthProcessor.getLastDrainLogAtMs() ?? this.healthProcessor.drainStartTimeMs,
      targetMs,
    )
    // 17b S1 裁定 1d：追踪切换记录按回放起点过滤。回放从 `drainReferenceTimeMs` 起重新 `advance()`，
    // 起点之后的切换会被重新生成，所以只保留 `timeMs <= drainReferenceTimeMs` 的；`tracking` 从保留的最后一条重算
    // （没有保留的就是 false，与从零开始一致）。起点恰等于切换时刻时保留它，回放不会再生成这一条。
    for (const slider of this.sliders) {
      slider.trackingTransitions = slider.trackingTransitions.filter((x) => x.timeMs <= drainReferenceTimeMs)
      slider.tracking = slider.trackingTransitions[slider.trackingTransitions.length - 1]?.tracking ?? false
    }
    // Adaptive Speed 帧阻尼与被动掉血共用的"上一帧时间"——分步循环从 `drainReferenceTimeMs`
    // 开始（不是 `null`）：循环内第一次 `advance()` 因此把 `[drainReferenceTimeMs, 第一步]` 当
    // 正常的一帧处理，而不是"新的第一帧"（`lastAdvanceTimeMs===null` 会把这一步的帧间隔算成 0）。
    this.lastAdvanceTimeMs = drainReferenceTimeMs
    this.drainCursorMs = drainReferenceTimeMs
    // 181：网格补采样从重推起点接着采（与上面跟踪切换记录的过滤同一个起点）。
    this.passiveSampledUntilMs = drainReferenceTimeMs
    this.passiveScanCircleFrom = 0
    this.passiveScanSliderFrom = 0
    this.resetPassiveLoopScan()
    // 188：`passivePass` 只碰窗口内的滑条，窗口外的循环音不再每帧重复断言「不响」。seek 前可能响着的那些，在这里一次性发「不响」
    // （原来重推的第一次 advance 会对全部滑条发，窗口内的随后被各自的求值覆盖）。
    if (this.soundListener) {
      for (const s of this.sliders) {
        this.soundListener({
          kind: 'loop',
          loopId: `slider-${s.index}`,
          active: false,
          samples: s.slidingSamples,
          position: clamp01(this.ballPositionAt(s, targetMs).x / 512),
        })
      }
    }
    // 26c 号票：投递键同样要在这里归零——不然回退/前跳落点的键会继续背着"跳变之前"的运行时
    // 最大值，让紧接着分步 `advance()` 触发的被动判定（以及此后现场输入）的键被错误地
    // 钳到一个与新落点无关的旧值上。
    this.lastDeliveryKeyMs = null
    // `do...while` 保证至少调用一次 `advance()`：纯回退场景 `drainReferenceTimeMs===targetMs`
    // 时循环体只跑一次，`advance(targetMs)` 走零长度步，与 26c 之前"总会调用一次
    // advance(targetMs)"的行为一致；`drainReferenceTimeMs<targetMs` 时按 1000/60ms
    // （`sixty_frame_time`）分步推进到 `targetMs`。
    const SIXTY_FRAME_TIME_MS = 1000 / 60
    let cur = drainReferenceTimeMs
    do {
      cur = Math.min(cur + SIXTY_FRAME_TIME_MS, targetMs)
      this.advance(cur)
    } while (cur < targetMs)
    return popped.length
  }

  private spinnerOfHitObject(hitObject: unknown): OsuSpinnerState | null {
    if (!hitObject || typeof hitObject !== 'object') return null
    if ('ticks' in (hitObject as object)) return hitObject as OsuSpinnerState
    return this.tickToSpinner.get(hitObject as OsuSpinnerTickState) ?? null
  }

  /** 把转盘的旋转累积状态整体重置为"从未处理过任何光标采样"——`seekTo()` 随后调用的
   *  `advance(targetMs)` 会用（未被 trim 的）`cursor` 历史从 `startTime` 重新积分到
   *  `targetMs`,与"一个全新实例只播放到 targetMs"逐样本得到完全相同的轨迹（同一份光标数据、
   *  同一套确定性算法）。 */
  private resetSpinnerAccumulator(spinner: OsuSpinnerState): void {
    spinner.totalRotationDeg = 0
    spinner.rpm = 0
    spinner.processedUntilMs = spinner.startTime
    spinner.consumedCursorSeq = -1
    spinner.lastAngleDeg = null
    spinner.accumulatedRotationSinceCompletion = 0
    spinner.maxAbsRotationSinceCompletion = 0
    spinner.completedFullSpins = 0
    spinner.rpmRecords = []
    // 17b S1 裁定 1f：开始转/转够的时刻是回放的派生量，回退后由重新积分写回。
    spinner.timeStartedMs = null
    spinner.completedAtMs = null
    // 39f 段 A：整圈变化时刻是派生量，回退后由重新积分写回（同 completedAtMs）。
    spinner.lastFullSpinChangeMs = null
    spinner.fullSpinTimesMs = []
    // 28c-A 号：`SpinnerRotationTracker.resetState`（`SpinnerRotationTracker.cs:111-119`）
    // 同一形状——`seekTo()` 要求这份状态与"从零只播放到 targetMs"逐样本一致，旋转阻尼追赶状态
    // 同样要归零，否则回退后重新积分出的 `currentRotationDeg`/`dampedRotationDeg` 会与"直接播到
    // 这里"的新实例分叉。
    spinner.currentRotationDeg = 0
    spinner.dampedRotationDeg = 0
    spinner.lastDampAtMs = null
  }

  /** 24b 收尾票：只读探针——`CursorTrack.isDownAt` 的公开镜像，供 `Gameplay.svelte` 装的
   *  `__owOsuCursorIsDownAt` 测试钩子读取「孤儿 up 不被吞」这条行为的可观测效果（重叠按键、
   *  其中一次按下被 AL/SG 门拦下，松开后光标是否正确回到"未按住"，见该钩子调用点注释）。
   *  不改变任何状态，纯转发到 `this.cursor.isDownAt`。 */
  isCursorDownAt(timeMs: number): boolean {
    return this.cursor.isDownAt(timeMs)
  }

  /** 48r：只读探针——`CursorTrack.isActionDownAt` 的公开镜像（`primary` = 官方 LeftButton、`secondary` = RightButton）。光标层在 seek 之后据此恢复左右键的按住状态（光标粒子的朝向）。 */
  isCursorActionDownAt(action: OsuTrackedAction, timeMs: number): boolean {
    return this.cursor.isActionDownAt(action, timeMs)
  }

  /** 22h-2：只读探针——`CursorTrack.positionAt` 的公开镜像，供 FL 渲染器取光标位置（报告 §3.5）。跟随真实输入、回放帧与 AP
   *  的光标，三种来源统一（它们都经 `applyInput` 记进同一份 `CursorTrack`）。osu!pixel 坐标；尚未收到过任何指针事件时为 `null`。
   *  不改变任何状态。 */
  cursorPositionAt(timeMs: number): { x: number; y: number } | null {
    return this.cursor.positionAt(timeMs)
  }

  /** 172：回放 / autoplay 的「下一帧」——`ReplayPlayer.advanceTo` 在每次 `advance` 之前调用，`frames[nextIndex]` 是下一个还没施加的帧。
   *  取从它起第一个会记光标采样的帧（`applyInput` 里 'move' / 'down' / 'up' 记采样，'actionUp' 不记），交给 `CursorTrack.setLookahead`，
   *  让判定与光标层读到的位置在两帧之间线性插值，照官方 `OsuFramedReplayInputHandler.CollectReplayInputs`（pinned-b11b274d
   *  `osu.Game.Rulesets.Osu/Replays/OsuFramedReplayInputHandler.cs:24`）。没有下一帧时清除（官方 `EndFrame` 夹到最后一帧，位置不再变）。 */
  setReplayLookahead(frames: readonly { readonly action: unknown }[], nextIndex: number): void {
    for (let i = nextIndex; i < frames.length; i++) {
      const input = frames[i]!.action as OsuInputEvent | null
      if (!input || input.kind === 'actionUp') continue
      this.cursor.setLookahead({ x: input.x, y: input.y, timeMs: input.timeMs })
      return
    }
    this.cursor.setLookahead(null)
  }

  /** 17c：`cursorPositionAt` 的不分配版本（光标层每帧读），写进 `out`，返回有没有样本。 */
  cursorPositionInto(timeMs: number, out: { x: number; y: number }): boolean {
    return this.cursor.positionAtInto(timeMs, out)
  }

  /** 22h-2：当前连击（`ScoreProcessor.Combo`），无分配。FL 的尺寸缩放读它；`getScoreState()` 每次返回新对象，不能每帧调用。 */
  get currentCombo(): number {
    return this.scoreProcessor.combo
  }

  applyInput(input: OsuInputEvent): void {
    this.sweepPassiveBefore(input.timeMs)
    const kind = input.kind ?? 'down'
    // 26c 号票：每一次输入先经 `deliveryKeyMs()` 算出投递键——move/up 这两种从不触发判定的
    // 输入不会走 `judgeCircle` 等方法内部的 `deliveryKeyMs()` 调用，必须在这里显式算一次，
    // 否则 `CursorTrack` 记录的 `deliveredAtMs` 会漏掉这次输入对运行时最大值的推高。
    const deliveredAtMs = this.deliveryKeyMs(input.timeMs)
    if (kind === 'move') {
      this.cursor.recordMove(input.x, input.y, input.timeMs, deliveredAtMs)
      return
    }
    if (kind === 'up') {
      this.cursor.recordUp(input.x, input.y, input.timeMs, deliveredAtMs)
      // 24e 号票：合并 up 到达——顺带关闭两路按键分别记区间里仍然开着的那些（兜底，见
      // `CursorTrack.closeAllActionsAt` 头注释；正常路径靠下面的 'actionUp' 精确关闭，
      // 这里防的是 `InputCapture.ts` 的 `forceReleaseAll()` 那类只发合并 up 的场景）。
      this.cursor.closeAllActionsAt(input.timeMs, deliveredAtMs)
      // 25e 段 0：合并松开已施加（上面的 recordUp/closeAllActionsAt 没有早退），发一次不指明动作的 release。
      this.inputListener?.({ type: 'release', action: undefined, timeMs: input.timeMs })
      return
    }
    if (kind === 'actionUp') {
      // 24e 号票：单个动作（左/右）松开——见 `OsuInputEvent.action` 头注释。没有具体动作就是
      // 调用方的错误用法，静默丢弃（不影响任何既有状态），不抛错。
      if (input.action) {
        this.cursor.recordActionUp(input.action, input.timeMs, deliveredAtMs)
        // 25e 段 0：没有动作的 actionUp 在上面已经静默丢弃，这里只有带动作的才算施加了一次松开。
        this.inputListener?.({ type: 'release', action: input.action, timeMs: input.timeMs })
      }
      return
    }

    const { x, y, timeMs } = input
    this.cursor.recordDown(x, y, timeMs, deliveredAtMs)
    // 24e 号票：与合并的 recordDown 并行——只在 `input.action` 已知时记（旧回放/自动挡/理论上的
    // 多键同时新激活都不带这个字段，见 `OsuInputEvent.action` 头注释，此时"滑条头限定键"判定
    // 退化成合并判据，与 24e 之前的行为一致）。
    if (input.action) this.cursor.recordActionDown(input.action, timeMs, deliveredAtMs)
    // 25e 段 0：按下已施加到按住状态（上面两行），heldOnly 的也算（它只是不进判定，按住状态照记），所以在
    // heldOnly 早退之前发通知。计数器与按下态要靠它；未指明动作的按下（自动挡、旧回放）以 undefined 发出。
    // 51 R3（P1-43）：heldOnly 就是被 AL/SG 门拦下的那一下，带上 `blocked`，光标据此闪红（`InputBlockingMod.cs:98`）。
    this.inputListener?.({ type: 'press', action: input.action, timeMs, ...(input.heldOnly ? { blocked: true as const } : {}) })
    // 24c 号票：AL/SG 门拦下的按下——只登记按住状态，不进入 circle 命中/note lock，见
    // `OsuInputEvent.heldOnly` 头注释的官方出处。
    if (input.heldOnly) return

    // 目标选择照官方的输入队列，而不是"时间上离这次按下最近的"：光标下、还没判完的圆圈里，开始得早的先收，
    // 收下了就停，不管这一下有没有判出结果（官方出处，pinned-b11b274d / pinned-framework-2026.629.0）：
    //   - `HitObjectContainer.Compare`（osu.Game/Rulesets/UI/HitObjectContainer.cs:184-186）把开始得早的物件
    //     排在列表尾，输入队列由它的子树顺序建出，`KeyBindingContainer` 反转后（framework
    //     Input/Bindings/KeyBindingContainer.cs:62-72）`PropagatePressed` 对队列 `FirstOrDefault`（:322-348）；
    //   - `HitReceptor.OnPressed`（osu.Game.Rulesets.Osu/Objects/Drawables/DrawableHitCircle.cs:268-299）：没判完
    //     （`CanBeHit` = `!AllJudged`，:69）就先更新 `ClosestPressPosition`（:277-286），光标在它上面则 `Hit()` 并返回 true，之后不再往后传。
    // 送到的范围只含已进入存活期的子节点（framework `CompositeDrawable.cs:1423-1431` 只把 alive 子节点放进输入队列；
    // 存活从 `time − preempt` 起，`DrawableOsuHitObject.cs:124`）。
    // `this.circles` 按时间升序（谱面物件按时间稳定排序，`computeStacking` 保持该次序），所以按序走、取第一个光标在圆内的即可。
    // 17d（D301）：送到的每一下都记进那个圆圈的 `deliveredPresses`（官方 `ClosestPressPosition` 的输入）；目标之前的圆圈在这里记完、不停。
    // note lock 与强制 miss 不在这里改，仍在下面，只换"选哪个"。
    let target: OsuCircleState | null = null
    for (const c of this.circles) {
      if (c.judged) continue
      if (timeMs < c.time - c.preemptMs) continue
      c.deliveredPresses.push({ x, y, timeMs })
      const dx = x - c.x
      const dy = y - c.y
      if (dx * dx + dy * dy > c.radius * c.radius) continue
      target = c
      break
    }
    if (!target) return

    // 24e 号票修复轮 2：`headHitAction`/`headHitTimeMs` 的记录时机对齐官方
    // `DrawableHitCircle.HitReceptor.OnPressed`（`git show
    // pinned-b11b274d:osu.Game.Rulesets.Osu/Objects/Drawables/DrawableHitCircle.cs:268-299`）——
    // `CanBeHit()`(=!AllJudged) 且 `IsHovered` 就先 `Hit()` 再无条件 `HitAction ??= e.Action`
    // （:290-291），与 `Hit()` 有没有产生真正判定无关：`resultFor` 返回 `None`（超出 miss 窗）、
    // 或下面的 note lock 判定为 blocking，官方一样先记 `HitAction` 再让 `CheckForResult` 因为
    // 这两条原因不产生判定——所以必须在这两处判断**之前**记。`target` 在上面的搜索循环里已经
    // 满足"未判定 + 光标位置命中"，这里只补时间下界：`timeMs >= target.time - target.preemptMs`
    // 对应 `DrawableHitObject.IsPresent` 靠 `LifetimeStart`（`:144`）划的门——头存活期开始之前
    // 的按下（这个物件事实上还没进入判定范围）不算。`input.action` 未知（旧回放/自动挡/理论上的
    // 多键同时新激活）时不推入，退化成合并判据，与 24e 之前的行为一致；`target.sliderRef` 为空
    // （target 是普通圆圈,不是滑条头）时这段是 no-op。用 push 而不是直接对镜像字段 `??=`：
    // 完整历史交给 `seekTo()` 自己按 `timeMs` 过滤（见 `OsuSliderState.headHitPresses` 头注释），
    // 这里只在镜像字段仍是初始的 `null` 时才顺带同步一次（避免每次按下都重新派生数组第 0 项）。
    if (target.sliderRef && input.action && timeMs >= target.time - target.preemptMs) {
      target.sliderRef.headHitPresses.push({ action: input.action, timeMs })
      if (target.sliderRef.headHitAction == null) {
        target.sliderRef.headHitAction = input.action
        target.sliderRef.headHitTimeMs = timeMs
      }
    }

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
    // 17b S1 裁定 1a：两条挡回分支各记一条（官方 `DrawableHitCircle.cs:154-155` 的 `Shake()` 调用点，原文没有事件）。
    if (blocking && timeMs < blocking.time) {
      this.rejectedPressLog.push({ timeMs, x, y, kind: 'noteLock', circleIndex: target.index, sliderHead: target.sliderRef !== null })
      return
    }
    if (result === HitResult.None) {
      this.rejectedPressLog.push({ timeMs, x, y, kind: 'tooEarly', circleIndex: target.index, sliderHead: target.sliderRef !== null })
      return
    }

    this.judgeCircle(target, result, timeOffsetMs, { press: { x, y }, cursorAtHit: this.closestPressOf(target) })

    for (const c of this.circles) {
      if (c.time >= target.time) break
      // 强制 miss 不记位置（17d，D301）：官方 `DrawableOsuHitObject.MissForcefully()` 只调 `ApplyMinResult()`（DrawableOsuHitObject.cs:142），不设 `CursorPositionAtHit`。
      if (!c.judged) this.judgeCircle(c, HitResult.Miss, timeMs - c.time, { press: null, cursorAtHit: null }, c.windows.meh, timeMs)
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
    this.adaptiveRatesForRewinding = new Map()
    this.lastAdvanceTimeMs = null
    this.drainCursorMs = null
    this.passiveSampledUntilMs = null
    this.passiveScanCircleFrom = 0
    this.passiveScanSliderFrom = 0
    this.resetPassiveLoopScan()
    this.lastDeliveryKeyMs = null
    this.externalGameplayRate = 1
    this.judgementStack.clear()
    this.tickToSpinner = new Map()
    this.beatmapControlPoints = null
    this.beatmapCircleSize = null
    this.rejectedPressLog = []
    this.comboEnds = new Set()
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

  /** 26 号票：`applyResult` + 入判定栈的统一封装——四条判定通道（圆圈/滑条嵌套/转盘 tick/转盘
   *  容器）都走这里，保证"每一次真实判定都被记进可回退的栈"这条不变量没有遗漏点。 */
  /** `sound.samples`：命中时该物件自己的采样组，miss 传 `[]`（调用方在调用点已经按 `isHit`
   *  分好岔——见 `judgeCircle`/`judgeSliderNested` 的调用点，`SamplePlayer.onJudgement` 内部也会
   *  再按 `isHit` 过滤一次，这里传空数组只是让"没有采样"和"miss 不出声"用同一条路径表达，
   *  不依赖调用方精确对齐两处判断）。`sound.positionX`：物件自身 osu!pixel X（0..512）——
   *  官方 `SamplePlaybackPosition` 读的是物件坐标不是点击坐标（`DrawableHitObject.
   *  CalculateSamplePlaybackBalance`）。 */
  /** 26b-fix/26c 号：现场输入的判定栈记账时刻（同时也是 `CursorTrack` 旁路日志截断用的投递
   *  键，见该文件 `truncateAfter` 头注释）——不改变 `timeOffsetMs`/`endTimeMs`（命中窗判定与
   *  准确率统计继续用真实的、可能经过输入延迟回推的时刻,那是 25/16 号票已经拍板的照搬决策，
   *  见 `drafts/01-osu-standard.md:362-365`）。
   *
   *  出处：`osu.Game/Rulesets/UI/DrawableRuleset.cs:183` 把 `KeyBindingInputManager` 装进
   *  `FrameStabilityContainer`（`InternalChild = frameStabilityContainer = new
   *  FrameStabilityContainer(...) { ... audioContainer.WithChild(KeyBindingInputManager ...) }`）,
   *  意味着官方按键判定读到的 `Time.Current` 永远是 `FrameStabilityContainer` 当前正在处理的那一
   *  步的帧稳定时钟——`applyFrameStability`（`osu.Game/Rulesets/UI/FrameStabilityContainer.cs`）
   *  对前进/倒放都按 `sixty_frame_time`（1000/60ms）步进,不存在"读到比上一步更早的 Time.Current"
   *  这种情况,`DrawableHitObject.ApplyResult` 写入的 `Result.RawTime = Time.Current`
   *  （`DrawableHitObject.cs:739`）因此天然不早于上一步——判定栈单调性在官方架构下是"免费"成立
   *  的不变量：同一步（同一帧）里被处理的所有输入共享**同一个** `Time.Current`,天然不递减。
   *
   *  26b-fix 号的钳位（`Math.max(raw, lastAdvanceTimeMs)`）只做到了"不早于上一帧"这一半——同一个
   *  帧间隙里先后到达的两次输入，各自的 `correctedTrackTimeMs`（`InputCapture.ts:96`，为了输入
   *  延迟回推刻意允许结果早于当前渲染帧）仍然可能互相倒序（mania 和弦、taiko 大音符双手、osu
   *  双键在同一 rAF 间隙、AudioContext.currentTime 阶梯跳变时是常规操作，不是边界情形），被 opus
   *  核实方证伪（26c 号票报告"帧间乱序输入"一条）。
   *
   *  26c 号票改成运行时单调不减的"投递键"：`lastDeliveryKeyMs` 不只在 `advance()` 里推高到
   *  `trackTimeMs`（见该方法顶部），也在这里被每一次调用推高到自己的返回值——下一次调用（无论
   *  是不是同一帧间隙）读到的下限因此至少是"上一次真正被记账的键"，不只是"上一帧时刻"。这正是
   *  官方"同一步共享同一个 Time.Current"的等价物：同一帧间隙里的输入不要求真的相等，只要求不
   *  递减，与 `JudgementStack.checkMonotonic` 允许相等/只禁止倒退的注释一致。构造性结论：只要
   *  调用方（`judgeCircle`/`judgeSliderNested`/`judgeSpinnerTick`/`judgeSpinner`）的每一条真实
   *  判定路径都过这个方法,`push()` 前的 `checkMonotonic` 恒定不会因为"正常时序噪声"抛错——见
   *  `deviations` 与本文件 `*.seek.test.mts` 的 S1 用例。 */
  private deliveryKeyMs(rawMs: number): number {
    const key = this.lastDeliveryKeyMs === null ? rawMs : Math.max(rawMs, this.lastDeliveryKeyMs)
    this.lastDeliveryKeyMs = key
    return key
  }

  private applyAndTrack(
    jr: JudgementResult,
    judgedAtMs: number,
    undo: () => void,
    sound: { samples: readonly HitSamplePlayback[]; positionX: number },
    afterApply?: () => void,
    passiveSlot?: PassiveSlot,
  ): void {
    // 26b-fix 号：验证在前、改状态在后——`checkMonotonic` 是纯函数,不产生副作用,调用方
    // （`judgeCircle`/`judgeSliderNested`/`judgeSpinnerTick`/`judgeSpinner`）在这之前已经把
    // `judgedAtMs` 钳过、且**在任何物件/处理器状态被这次判定改动之前**就调用过一次同样的检查
    // （见各调用点头部），这里的 `push()` 内部再检查一次是防御性的、保证不会因为调用方漏掉检查
    // 而真的写坏状态——两次检查用的是同一个已经算好的 `judgedAtMs`,不会有不一致。
    const apply = (): void => {
      this.tagJudgement?.(jr)
      this.healthProcessor.applyResult(jr)
      this.scoreProcessor.applyResult(jr)
      this.judgementStack.push({ judgedAtMs, result: jr, undo })
      this.onJudgementCommitted?.(judgementProcessedTimeMs(jr))
      this.soundListener?.({ kind: 'judgement', result: jr, samples: sound.samples, position: clamp01(sound.positionX / 512) })
      afterApply?.()
    }
    // 被动判定在 advance 帧内进批，帧末按实际发生的时刻统一应用（根因 B；176：时刻由调用方给出，缺省为规范时刻）；其余（输入判定）立即应用。
    // 180：转满一圈的 tick / bonus 没有被动阈值，但调用方给了位置（`onSpinnerSpinCompleted`），同样进批。
    if (this.passiveBatch !== null && (jr.passiveThresholdMs !== undefined || passiveSlot !== undefined)) {
      this.passiveBatch.add(passiveSlot?.atMs ?? judgementProcessedTimeMs(jr), apply, passiveSlot?.order)
    } else apply()
  }

  /**
   * 圆圈判定的统一入口。`positions` 带两个坐标，别合并（17d，DEBTS D301）：
   * - `cursorAtHit`：官方 `OsuHitCircleJudgementResult.CursorPositionAtHit`，即 `computeHitPosition()` 取的
   *   `HitArea.ClosestPressPosition`（`DrawableHitCircle.cs:169-175`）。主动与被动判定都记；强制 miss 传 null，
   *   官方 `MissForcefully` 只调 `ApplyMinResult()`（`DrawableOsuHitObject.cs:142`），不设它。写进 `JudgementResult.position`，热力图读这个。
   * - `press`：触发这次判定的那一下按下，只给滑条头的 `postProcessHeadJudgement` 当点击位置用。官方那边读的是当前鼠标
   *   （`SliderInputManager.cs:78` `PostProcessHeadJudgement` 的 `screenSpaceMousePosition`），不是 `ClosestPressPosition`。
   *   被动与强制 miss 传 null（它们也不走 `isHit` 分支）。
   */
  private judgeCircle(
    circle: OsuCircleState,
    result: HitResult,
    timeOffsetMs: number,
    positions: { press: { x: number; y: number } | null; cursorAtHit: { x: number; y: number } | null },
    passiveThresholdMs?: number,
    detectedAtMs?: number,
  ): void {
    // 26b-fix 号：原子性——先算好这次判定的记账时刻并校验，通过之前不触碰任何状态（物件字段、
    // health/score）。`judgedAtMsOf` 的定义是 `endTimeMs+timeOffsetMs`,这里内联算成
    // `circle.time+timeOffsetMs` 是同一个值,只是提前到 `createJudgementResult` 之前算出来,
    // 好在校验失败时不需要先构造 `JudgementResult`。
    // 334 号票：被动判定的记账键取检测时刻 `detectedAtMs`（主动按下不传，照旧），不取 `circle.time + timeOffsetMs`：减加浮点舍入后可能比 T 高 1 ulp，
    // 同批里键恰为 T 的判定（转盘、滑条）排在它之后就倒序入栈（见 taiko `resolveHit`）。
    const judgedAtMs = this.deliveryKeyMs(detectedAtMs ?? circle.time + timeOffsetMs)
    this.judgementStack.checkMonotonic(judgedAtMs)

    circle.judged = true
    circle.result = result
    circle.judgedAtMs = judgedAtMs
    this.judgedCount++

    // 24e 号票修复轮 2：`headHitAction`/`headHitTimeMs` 不再在这里设——已经移到 `applyInput()`
    // 里 `target` 找到之后、`resultFor`/note lock 判断之前（见该处注释），因为官方记录时机与
    // 这次按下有没有产生判定无关，而 `judgeCircle` 只在真的产生判定时才被调用。这里也不需要
    // "撤销时清空"的对应逻辑了——`headHitPresses` 是 append-only 历史，由 `seekTo()` 自己按
    // `timeMs` 过滤（见 `OsuSliderState.headHitPresses` 头注释），不再靠这次判定的 `undo`
    // 闭包联动（round 1 那样耦合会在"记录"与"判定"脱钩后产生 seek 不一致，已改掉）。

    const init: JudgementResultInit = {
      type: result,
      maxResult: HitResult.Great,
      timeOffsetMs,
      endTimeMs: circle.time,
      // 官方 `HitObject.MaximumJudgementOffset`（HitObject.cs:203）：圆圈与滑条头用 OsuHitWindows（OsuHitObject.cs:211），
      // 其 Miss 窗是常量 400（OsuHitWindows.cs:19），即本文件的 MISS_WINDOW_MS。被动 Miss 的钳位在这里生效。
      maxJudgementOffsetMs: MISS_WINDOW_MS,
      // 被动阈值（仅被动判定传入，即 advance 与 applyInput 的自动 Miss）：meh 窗，见 advance() 处的注释。
      passiveThresholdMs,
      gameplayRate: this.getGameplayRate(),
      position: positions.cursorAtHit,
      hitObject: circle,
      hasHitWindows: true,
      osuComboGroup: circle.sliderRef ? NESTED_COMBO_GROUP : this.comboGroupOf(circle),
    }
    const judgementResult: JudgementResult = createJudgementResult(init)
    // 176：被动 miss 在 `time + meh` 发生（`!CanBeHit` 的第一刻，与规范时刻相同）。滑条头记下位置，供被它卡住的嵌套物件排在它之后。
    const passiveSlot: PassiveSlot | undefined =
      passiveThresholdMs === undefined
        ? undefined
        : {
            atMs: circle.time + passiveThresholdMs,
            order: {
              deferredUpdates: 0,
              ownerStartMs: circle.time,
              ownerOrder: circle.beatmapOrder,
              rank: circle.sliderRef ? PASSIVE_RANK.sliderHead : PASSIVE_RANK.circle,
            },
          }
    if (passiveSlot && circle.sliderRef && this.passiveBatch !== null) this.batchHeadSlots.set(circle, passiveSlot)
    this.applyAndTrack(
      judgementResult,
      judgedAtMs,
      () => {
        circle.judged = false
        circle.result = null
        circle.judgedAtMs = null
        this.judgedCount--
        // 24e 号票修复轮 2：这里不再清 `headHitAction`/`headHitTimeMs`——见 `judgeCircle()`
        // 顶部注释，它们现在是 `headHitPresses` 的镜像，只由 `seekTo()` 按 `timeMs` 过滤维护。
      },
      { samples: isHit(result) ? circle.samples : [], positionX: circle.x },
      () => this.feedAdaptiveSpeed(circle, circle.time, timeOffsetMs, result),
      passiveSlot,
    )

    if (circle.sliderRef && positions.press && isHit(result)) {
      this.postProcessHeadJudgement(circle.sliderRef, positions.press, circle.time + timeOffsetMs)
    }
  }

  /**
   * 17d（DEBTS D301）：官方 `HitReceptor.ClosestPressPosition` 的等价物——送到这个圆圈的按下里，离圆心最近的那一下。
   * 官方 `OnPressed` 只在 `newDist < oldDist` 时替换（严格小于，`DrawableHitCircle.cs:277-286`），所以距离相等时先到的那一下留着；
   * 这里按时间顺序取第一个最小值，语义相同。没有按下送到过时为 null（官方 `ClosestPressPosition` 初始为 null，`Reset()` 也清成 null）。
   * 按下记录只追加，回退由 `seekTo()` 按时刻过滤，所以这里每次从记录现算，不另存一份镜像。
   */
  private closestPressOf(circle: OsuCircleState): { x: number; y: number } | null {
    let best: { x: number; y: number } | null = null
    let bestD2 = Infinity
    for (const p of circle.deliveredPresses) {
      const d2 = (p.x - circle.x) ** 2 + (p.y - circle.y) ** 2
      if (best === null || d2 < bestD2) {
        best = { x: p.x, y: p.y }
        bestD2 = d2
      }
    }
    return best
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

  /** 24e 号票：官方"打头键"规则——`SliderInputManager.isValidTrackingAction`
   *  （`pinned-b11b274d:osu.Game.Rulesets.Osu/Objects/Drawables/SliderInputManager.cs:281-290`）
   *  的惰性求值版本。`slider.headHitAction` 未设（头的存活期内还没有一次合格的悬停按下，见
   *  `OsuSliderState.headHitPresses` 头注释与 `applyInput()` 里记录这两个字段的那段）时直接
   *  退化成合并判据 `cursor.isDownAt`——24e 之前的行为，零改动路径。已设时：`other` 是
   *  另一个动作，`unlockAt = cursor.earliestReleaseAt(other, slider.headHitTimeMs)`——`other`
   *  从这次悬停按下那一刻起第一次变成未按住的时刻（`null`=从未松开过,仍限定）；`timeMs <= unlockAt`
   *  （或 `unlockAt` 为 `null`）时只认 `headHitAction`,官方 `Time.Current <=
   *  timeToAcceptAnyKeyAfter.Value` 同一个 `<=`；`timeMs > unlockAt` 时退化成任意键。
   *  不存 `restrictedUntilMs`/不做每帧轮询——本仓判定是"查询任意历史时刻"的惰性求值架构（文件
   *  头注释），`earliestReleaseAt` 本身已经 seek/`truncateAfter()` 安全，这里不需要专门的重置
   *  钩子；官方"1 帧滞后才解锁"是帧驱动引擎的产物，本仓没有对应的"帧"概念，不额外拟合
   *  （`TAIL_LENIENCY_MS` 那类常量已经说明本仓允许亚帧边界近似）。 */
  private isValidTrackingKeyAt(slider: OsuSliderState, timeMs: number): boolean {
    const action = slider.headHitAction
    if (!action) return this.cursor.isDownAt(timeMs)
    const other: OsuTrackedAction = action === 'primary' ? 'secondary' : 'primary'
    // 181：网格补采样期间不施加输入、打头键也不变，同一条滑条的解锁时刻在一次补采样里是常数，记一次（`unlockMemo`）。
    const memo = this.unlockMemo
    let unlockAt: number | null
    if (memo !== null && memo.has(slider)) unlockAt = memo.get(slider)!
    else {
      unlockAt = this.cursor.earliestReleaseAt(other, slider.headHitTimeMs!)
      memo?.set(slider, unlockAt)
    }
    const restricted = unlockAt === null || timeMs <= unlockAt
    return restricted ? this.cursor.isActionDownAt(action, timeMs) : this.cursor.isDownAt(timeMs)
  }

  /**
   * #159：触点 (x, y)（判定坐标）此刻有没有落在一个还能判定的圆圈上——官方 `OsuInputManager.CheckScreenSpaceActionPressJudgeable`
   * （参照树 latest-20261126，`OsuInputManager.cs:46-51`）：输入队列里（已进入存活期，同 `applyInput` 的目标选择）还没判完（`CanBeHit` = `!AllJudged`）、
   * 且触点在它的命中区里的 `HitReceptor`。圆圈与滑条头都算。只读，触屏映射用它决定新触点是不是「直接触点」（`modes/osu/touchInputMapper.ts`）。
   */
  hasJudgeableCircleAt(timeMs: number, x: number, y: number): boolean {
    for (const c of this.circles) {
      if (c.judged) continue
      if (timeMs < c.time - c.preemptMs) continue
      const dx = x - c.x
      const dy = y - c.y
      if (dx * dx + dy * dy <= c.radius * c.radius) return true
    }
    return false
  }

  /**
   * 22g：Relax 要的只读答案——这一刻、光标在 (x, y)，该不该点击、该不该按住。逐段对照 `OsuModRelax.cs:79-130`：
   * 按开始时间升序扫存活物件，开始晚于 `timeMs + 12` 的就停（`:86-87`）；已判定或已过结束时刻的跳过（`:90-91`）；
   * 圆圈：光标在圆内（`HitArea.IsHovered`）且 `CanBeHit(timeMs − 开始)` ⇒ 要点击（`:124-131`）；
   * 滑条：头没判定先按圆圈处理（`:101-102`，「2B」谱面），光标在跟随圈内（已跟踪时是放大后的圈）⇒ 要按住（`:104`，`IsMouseInFollowArea`）；
   * 转盘：`SpinsRequired > 0` ⇒ 要按住（`:108`）。滑条头在 `circles` 里也有一份，这里只经滑条处理一次。
   * 不改任何状态；状态机（先松再按、左右轮流、50 ms）在 `osuRelax.ts`。
   * #158：`perfectTiming` 非空时是 Perfect Timing（tag 2026.1204.0-tachyon 的 `OsuModRelax.cs:132-151`、`:110`）——圆圈（含滑条头）只在
   * `lastProcessTime < 开始 ≤ timeMs` 时要点击，不看光标在不在圆内、也不看 `CanBeHit`；滑条只要过了上面的扫描条件就要按住，不看跟随圈。
   */
  relaxProbe(timeMs: number, x: number, y: number, perfectTiming: { readonly lastProcessTimeMs: number } | null = null): { requiresHit: boolean; requiresHold: boolean } {
    let requiresHit = false
    let requiresHold = false
    const hitCircle = (c: OsuCircleState): void => {
      if (perfectTiming !== null) {
        // 官方 `:136-140`：「Trigger a click only when crossing the start time value.」
        if (perfectTiming.lastProcessTimeMs < c.time && timeMs >= c.time) requiresHit = true
        return
      }
      const dx = x - c.x
      const dy = y - c.y
      if (dx * dx + dy * dy > c.radius * c.radius) return
      if (canBeHit(timeMs - c.time, c.windows)) requiresHit = true
    }
    for (const c of this.circles) {
      if (timeMs < c.time - RELAX_LENIENCY_MS) break
      if (c.sliderRef || c.judged) continue
      hitCircle(c)
    }
    for (const s of this.sliders) {
      if (timeMs < s.startTime - RELAX_LENIENCY_MS) break
      if (timeMs > s.endTime || (s.head.judged && s.nested.every((n) => n.judged))) continue
      if (!s.head.judged) hitCircle(s.head)
      if (perfectTiming !== null) {
        requiresHold = true
        continue
      }
      const ball = this.ballPositionAt(s, timeMs)
      const radius = s.tracking ? s.followRadius : s.radius
      const dx = x - ball.x
      const dy = y - ball.y
      if (dx * dx + dy * dy <= radius * radius) requiresHold = true
    }
    for (const sp of this.spinners) {
      if (timeMs < sp.startTime - RELAX_LENIENCY_MS) break
      if (sp.judged || timeMs > sp.endTime) continue
      if (sp.spinsRequired > 0) requiresHold = true
    }
    return { requiresHit, requiresHold }
  }

  /** 官方 `SliderInputManager.IsMouseInFollowArea` + `updateTracking` 的合并简化版：是否处于
   *  按下状态、且光标落在跟随圈内。不检查头是否已判定——那是嵌套物件解析判定的独立前置条件
   *  （官方同样如此，Tracking 本身与头判定与否无关，见文件头注释）。「按下状态」24e 号票起改读
   *  `isValidTrackingKeyAt`（打头键规则），不再是单纯的 `cursor.isDownAt`。
   *  `expanded` 是官方 `getFollowRadius(expanded)`（`SliderInputManager.cs:202-210`）：已在追踪时用 2.4× 的跟随区，
   *  没在追踪时用 1× 球半径（`:75` `IsMouseInFollowArea(Tracking)`，51 R1 / P1-37）。
   *  54：下界是滑条出现的时刻 StartTime − TimePreempt（`DrawableOsuHitObject.cs:124` 的 InitialLifetimeOffset；出现以后
   *  `SliderInputManager.Update` 每帧都更新，`:72-76`），不是开始时刻——跟随点的进度夹到 0（`:191`），开始之前就是头；`Tracking`
   *  的条件（`:263-270`）里没有开始时刻门。开始前的追踪只在两个消费方另加时间门：滑动循环音（`advanceSlider`，`DrawableSlider.cs:245`）
   *  与跟随圈动画的起点（渲染器取 max(切换时刻, StartTime)，`FollowCircle.cs:39`）。上界（结束之后 `!AllJudged` 的延续）不在 54 的范围。
   *  180：`pastEnd` 只给「被卡住、到结束之后才放行」的嵌套物件用——官方结束之后只要还没判完，Tracking 照常更新
   *  （`SliderInputManager.cs:263-266` 的 `!slider.AllJudged || Time.Current <= EndTime`），跟随点夹在结尾（`:191`）。 */
  private isTrackingAt(slider: OsuSliderState, timeMs: number, expanded: boolean, pastEnd = false): boolean {
    if (timeMs < slider.startTime - slider.preemptMs || (timeMs > slider.endTime && !pastEnd)) return false
    if (!this.isValidTrackingKeyAt(slider, timeMs)) return false
    // 181：判定按 1 ms 网格采样后这里每毫秒每条滑条调一次，用不分配的版本。
    const pos = this.trackingCursorScratch
    if (!this.cursor.positionAtInto(timeMs, pos)) return false
    const ball = this.ballPositionAt(slider, timeMs)
    const dx = pos.x - ball.x
    const dy = pos.y - ball.y
    const radius = expanded ? slider.followRadius : slider.radius
    return dx * dx + dy * dy <= radius * radius
  }

  /** 17b S1 裁定 1d：只在值真的变化时记一次切换时刻（同值的重复求值不记）。 */
  private setTracking(slider: OsuSliderState, tracking: boolean, timeMs: number): void {
    if (tracking !== slider.tracking) slider.trackingTransitions.push({ timeMs, tracking })
    slider.tracking = tracking
  }

  /** `emitLoop`：181 的网格补采样（`samplePassiveBefore`）传 false，循环音只在 advance 自己的时刻重新断言。 */
  private advanceSlider(slider: OsuSliderState, trackTimeMs: number, exclusive = false, emitLoop = true): void {
    // 迟滞（P1-37）：本次求值（含下面到期的嵌套物件）都以上一次求值的追踪状态选半径，对应官方每帧
    // `updateTracking(IsMouseInFollowArea(Tracking))` 读的是上一帧的 `Tracking`。
    const wasTracking = slider.tracking
    this.setTracking(slider, this.isTrackingAt(slider, trackTimeMs, wasTracking), trackTimeMs)
    // 28b-fix 号：`DrawableSlider.Update()` 每帧重新断言"现在该不该在响"（不是边缘触发）——
    // `soundListener` 缺席（未装配/已卸载）时不做无意义的位置计算。
    // 54：开始之前也可能在追踪（见 `isTrackingAt`），循环音另有开始时刻门（`DrawableSlider.cs:245`
    // `Tracking.Value && Time.Current >= HitObject.StartTime`）。
    if (emitLoop && this.soundListener) {
      const ball = this.ballPositionAt(slider, trackTimeMs)
      this.soundListener({
        kind: 'loop',
        loopId: `slider-${slider.index}`,
        active: slider.tracking && trackTimeMs >= slider.startTime,
        samples: slider.slidingSamples,
        position: clamp01(ball.x / 512),
      })
    }
    if (trackTimeMs < slider.startTime) return

    const nested = slider.nested
    // 176：头若是本批里刚被动 miss 的，被它卡住的嵌套物件排在它之后；尾排在本批里先判的 tick / 折返之后。
    const headSlot = this.batchHeadSlots.get(slider.head)
    // 180：上一次采样时已经到期却没判的嵌套物件，是被卡住、这次才放行的（tick / 折返只会被头卡住；尾到了结束时刻之后只会被头或前面的
    // tick / 折返卡住）。官方放行那次更新读的是这次更新算出的 Tracking（`SliderInputManager.cs:72-76,171-177`），不是它自己时刻的跟踪。
    const prevSample = this.prevPassiveSampleMs
    const lateBefore = prevSample !== null && prevSample < trackTimeMs ? prevSample : -Infinity // 到期时刻不晚于它的，就是被卡住、这次才放行的
    let priorSlot: PassiveSlot | undefined
    for (let i = 0; i < nested.length; i++) {
      const n = nested[i]!
      if (n.judged) continue

      if (n.kind === 'tick' || n.kind === 'repeat') {
        const timeOffset = trackTimeMs - n.time
        if (exclusive ? timeOffset <= 0 : timeOffset < 0) break // 后续条目按时间升序排列，还没到期，直接停止扫描
        if (!slider.head.judged) break // 头还没判定：等下一帧（官方同样如此）
        const late = n.time <= lateBefore
        const hit = late ? this.trackingAtRelease(slider, trackTimeMs, wasTracking) : this.isTrackingAt(slider, Math.min(n.time, trackTimeMs), wasTracking)
        priorSlot = this.nestedPassiveSlot(slider, n, late ? trackTimeMs : n.time, headSlot, undefined)
        this.judgeSliderNested(slider, n, hit ? HitResult.LargeTickHit : HitResult.LargeTickMiss, timeOffset, 0, priorSlot, trackTimeMs)
      } else {
        // tail：允许提前 TAIL_LENIENCY_MS 命中，但不提前 miss（见 SliderEventGenerator.TAIL_LENIENCY 注释）。
        const timeOffset = trackTimeMs - n.time
        if (exclusive ? timeOffset <= TAIL_LENIENCY_MS : timeOffset < TAIL_LENIENCY_MS) break
        let priorUnjudged = false
        for (let j = 0; j < i && !priorUnjudged; j++) priorUnjudged = !nested[j]!.judged
        if (priorUnjudged) break // 前面的 tick/repeat 必须先判定，官方 TryJudgeNestedObject 同款约束
        if (!slider.head.judged) break
        const evalTime = Math.min(n.time, trackTimeMs)
        if (trackTimeMs > n.time && n.time <= lateBefore) {
          // 180：结束时刻之后才放行的尾，读放行这次的跟踪（结束之后还没判完，Tracking 照常更新，`SliderInputManager.cs:263-266`）。
          const hit = this.trackingAtRelease(slider, trackTimeMs, wasTracking)
          const result = hit ? HitResult.SliderTailHit : defaultMinResultFor(HitResult.SliderTailHit)
          this.judgeSliderNested(slider, n, result, timeOffset, hit ? TAIL_LENIENCY_MS : 0, this.nestedPassiveSlot(slider, n, trackTimeMs, headSlot, priorSlot), trackTimeMs)
        } else if (this.isTrackingAt(slider, evalTime, wasTracking)) {
          // 176：上一次求值时已在跟踪，就按一直跟踪到宽限窗开头算（规范时刻 End − 36）；上一次没在跟踪，进圈发生在两次求值之间，
          // 本仓只在 evalTime 看到它，就记在 evalTime。官方每次更新都看（`SliderInputManager.cs:72-76`），尾在进圈的那次更新判。
          const ownMs = wasTracking ? n.time + TAIL_LENIENCY_MS : evalTime
          this.judgeSliderNested(slider, n, HitResult.SliderTailHit, timeOffset, TAIL_LENIENCY_MS, this.nestedPassiveSlot(slider, n, ownMs, headSlot, priorSlot), trackTimeMs)
        } else if (timeOffset >= 0) {
          this.judgeSliderNested(slider, n, defaultMinResultFor(HitResult.SliderTailHit), timeOffset, 0, this.nestedPassiveSlot(slider, n, n.time, headSlot, priorSlot), trackTimeMs)
        }
        // 否则：仍在宽限窗内且未跟踪——本帧不判，等下一帧再试。
      }
    }
  }

  /** 180：放行那次采样的跟踪——结束之前就是刚算出的 `slider.tracking`；结束之后还没判完，照官方继续按夹在结尾的跟随点算（`isTrackingAt` 的 `pastEnd`）。 */
  private trackingAtRelease(slider: OsuSliderState, trackTimeMs: number, wasTracking: boolean): boolean {
    return trackTimeMs <= slider.endTime ? slider.tracking : this.isTrackingAt(slider, trackTimeMs, wasTracking, true)
  }

  /** 官方 `SliderInputManager.PostProcessHeadJudgement`：头被晚按（命中时已经过了一些 tick/repeat/
   *  tail 的到期时刻）时，按"命中瞬间光标是否落在每一个已到期未判定嵌套物件的跟随区域内"批量
   *  追认（全部命中）或批量宣判（全部 miss）——不是逐个各自判定。
   *
   *  **26 号票在这里定义批量追认的入栈顺序**（票面点名的"spec 未回答的问题"）：按嵌套物件本身的
   *  时间升序处理（tick/repeat 在前、tail 最后），逐字对照官方
   *  `SliderInputManager.PostProcessHeadJudgement` 的两个 `foreach (var nested in
   *  slider.NestedHitObjects.OfType<DrawableOsuHitObject>())`——`NestedHitObjects` 本身按时间升序
   *  构建，官方在同一个 `Time.Current` 下逐个同步调用 `HitForcefully()/MissForcefully()`，也是
   *  升序。这个顺序决定的是 `judgementStack` 的**入栈顺序**（=LIFO 回退时的出栈顺序），不是
   *  "谁的 `judgedAtMs` 更靠前"——本方法对批内每个物件的 `timeOffsetMs` 都以同一个 `hitTimeMs`
   *  为基准换算（见下方循环），因此整批的 `judgedAtMs`（=`endTimeMs+timeOffsetMs`）精确相等，
   *  都等于头被点击的那一刻——与官方 `RawTime = Time.Current` 对同一帧内多次 `ApplyResult` 调用
   *  赋同一个值完全一致（`judgementStack.ts` 头注释）。这保证了 `popAbove()` 用时间阈值判断"要不要
   *  弹"时，这一批物件永远整体弹出或整体保留，不会被从中间劈开。
   *
   *  **"头先入栈、批量整体后入栈"这条相对顺序也逐字核对过**（上一版这里只证明了"批内谁先谁后"，
   *  没有证明"头 vs 批量谁先入栈"——2026-09-13 复核补上）：`git show pinned-b11b274d:osu.Game.
   *  Rulesets.Osu/Objects/Drawables/DrawableSliderHead.cs` 的 `CheckForResult(bool, double)`
   *  逐字为 `base.CheckForResult(userTriggered, timeOffset); DrawableSlider.SliderInputManager.
   *  PostProcessHeadJudgement(this);`——`base.CheckForResult`（继承自 `DrawableHitCircle`→
   *  `DrawableHitObject`）内部同步触发头自己的 `ApplyResult`/`OnNewResult`（→`Playfield.
   *  onNewResult` push），全部跑完、`CheckForResult` 这一行语句结束之后，**下一行**才调用
   *  `PostProcessHeadJudgement` 产生批量嵌套判定（→批量 push）。C# 语句顺序执行，没有异步/事件
   *  队列插队的余地，所以头必然先于整批入栈——本文件 `judgeCircle()` 里 `this.applyAndTrack(...)`
   *  （头，见上方）严格在 `this.postProcessHeadJudgement(...)`（批量，717 行）之前调用，逐语句
   *  对齐官方顺序。LIFO 顺序（回退时先撤 tail 再撤 tick、最后撤头）由此成立：批量整体后入栈→
   *  整体先出栈（tail/tick 在批内按上面确认的升序入栈，出栈自然反过来是 tail 先、tick 后）,头
   *  最后出栈,与 apply 时 Health→Score 的调用序天然对称。测试见 `OsuRuleset.seek.test.mts`
   *  「seek：滑条头批量追认…整体回退，不会被从中间劈开」。
   *
   *  引用：
   *  - `osu.Game.Rulesets.Osu/Objects/Drawables/DrawableSliderHead.cs` `CheckForResult`
   *    （`base.CheckForResult(...)` 与 `PostProcessHeadJudgement(this)` 的先后两行）
   *  - `osu.Game.Rulesets.Osu/Objects/Drawables/SliderInputManager.cs:78 PostProcessHeadJudgement` */
  private postProcessHeadJudgement(slider: OsuSliderState, clickPos: { x: number; y: number }, hitTimeMs: number): void {
    const r2 = slider.followRadius * slider.followRadius
    const ball = this.ballPositionAt(slider, hitTimeMs)
    const dxBall = clickPos.x - ball.x
    const dyBall = clickPos.y - ball.y
    if (dxBall * dxBall + dyBall * dyBall > r2) return

    const due = slider.nested.filter((n) => !n.judged && n.time <= hitTimeMs)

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
        this.judgeSliderNested(slider, n, n.kind === 'tail' ? HitResult.SliderTailHit : HitResult.LargeTickHit, timeOffsetMs, n.kind === 'tail' ? TAIL_LENIENCY_MS : 0)
      } else {
        this.judgeSliderNested(slider, n, n.kind === 'tail' ? defaultMinResultFor(HitResult.SliderTailHit) : HitResult.LargeTickMiss, timeOffsetMs, 0)
      }
    }

    // `SliderInputManager.cs:136-139` `updateTracking(allTicksInRange || IsMouseInFollowArea(false))`：到期的都在跟随区内
    // （或没有到期的）⇒ 按 2.4× 判（上面已确认在内）；否则只有光标在 1× 球半径内才开始追踪（51 R1 / P1-37）。
    // 切换时刻记在头的判定时刻（投递键），与判定栈同一把钥匙，`seekTo()` 按它过滤。
    this.setTracking(slider, this.isTrackingAt(slider, hitTimeMs, allInRange), slider.head.judgedAtMs ?? hitTimeMs)
  }

  /**
   * 176：滑条嵌套物件的被动判定在批里的位置。`ownMs` 是它自己条件满足的时刻；卡住它的判定若也在本批里，它不能早于它们：
   * - 头：官方头在 tick / 折返 / 尾之后更新（`DrawableSlider.cs:100-121`），头被动 miss 的那次更新里它们还在等头（`SliderInputManager.cs:171-172`），
   *   下一次更新才判，所以排在头之后（`deferredUpdates` 加一）；
   * - 前面的 tick / 折返（只对尾）：官方尾等最后一个 tick / 折返判完（`SliderInputManager.cs:153-163`），尾容器在它们之后更新，同一次更新里紧随其后。
   */
  private nestedPassiveSlot(slider: OsuSliderState, n: OsuSliderNestedState, ownMs: number, headSlot: PassiveSlot | undefined, priorSlot: PassiveSlot | undefined): PassiveSlot {
    let atMs = ownMs
    let deferredUpdates = 0
    if (headSlot && headSlot.atMs >= atMs) {
      atMs = headSlot.atMs
      deferredUpdates = headSlot.order.deferredUpdates + 1
    }
    if (priorSlot && (priorSlot.atMs > atMs || (priorSlot.atMs === atMs && priorSlot.order.deferredUpdates > deferredUpdates))) {
      atMs = priorSlot.atMs
      deferredUpdates = priorSlot.order.deferredUpdates
    }
    return { atMs, order: { deferredUpdates, ownerStartMs: slider.startTime, ownerOrder: slider.beatmapOrder, rank: PASSIVE_RANK[n.kind] } }
  }

  private judgeSliderNested(
    slider: OsuSliderState,
    n: OsuSliderNestedState,
    result: HitResult,
    timeOffsetMs: number,
    passiveThresholdMs?: number,
    passiveSlot?: PassiveSlot,
    detectedAtMs?: number,
  ): void {
    // 334 号票：被动判定的记账键取检测时刻 `detectedAtMs`（主动不传，照旧），不取 `n.time + timeOffsetMs`（减加舍入，见 `judgeCircle`）。
    const judgedAtMs = this.deliveryKeyMs(detectedAtMs ?? n.time + timeOffsetMs)
    this.judgementStack.checkMonotonic(judgedAtMs)

    n.judged = true
    n.result = result
    n.judgedAtMs = judgedAtMs
    this.judgedCount++

    const maxResult = n.kind === 'tail' ? HitResult.SliderTailHit : HitResult.LargeTickHit
    const jr = createJudgementResult({
      type: result,
      maxResult,
      timeOffsetMs,
      endTimeMs: n.time,
      // 官方 SliderTick.cs:34 与 SliderEndCircle.cs:47 为 HitWindows.Empty，MaximumJudgementOffset 默认 WindowFor(Miss) ?? 0 即 0。
      maxJudgementOffsetMs: 0,
      // 被动阈值（仅被动判定传入）：tick/repeat 为 0（SliderInputManager.cs:142-147，timeOffset < 0 不判，到点即判）；
      // tail 命中为 TAIL_LENIENCY_MS（tail 在 timeOffset >= -36 时即可命中，SliderEventGenerator.cs:24，故判定时刻可早于 End），未命中为 0。
      passiveThresholdMs,
      gameplayRate: this.getGameplayRate(),
      hitObject: n,
      hasHitWindows: false,
      osuSliderPart: n.kind === 'tick' ? 'tick' : 'end',
      osuComboGroup: NESTED_COMBO_GROUP,
      // `OsuHealthProcessor.cs:47-49`：没接住的滑条尾把这一组至多降到 Good。
      osuIsUnhitSliderTail: n.kind === 'tail' && !isHit(result),
      // 尾判完时头与全部 tick / 折返都已判完，滑条容器的判定（任一嵌套物件命中即 IgnoreHit，`DrawableSlider.cs:317-324`）此刻已定。
      osuSliderContainer:
        n.kind === 'tail'
          ? { ...this.comboGroupOf(slider), isHit: (slider.head.result !== null && isHit(slider.head.result)) || slider.nested.some((x) => x.result !== null && isHit(x.result)) }
          : undefined,
    })
    this.applyAndTrack(
      jr,
      judgedAtMs,
      () => {
        n.judged = false
        n.result = null
        n.judgedAtMs = null
        this.judgedCount--
      },
      { samples: isHit(result) ? n.samples : [], positionX: n.x },
      undefined,
      passiveSlot,
    )
  }

  // ---------------------------------------------------------------------------------------------
  // 转盘：旋转累积 / RPM / tick
  // ---------------------------------------------------------------------------------------------

  /** 28c-A 号：`SpinnerRotationTracker.cs:82` 的逐字等价——`IsSpinnableTime &&
   *  Math.Abs(currentRotation - Rotation) > 10f`。**不是**"按着键就算在转"（28b-fix 号那份注释
   *  声称"偏差量级在一帧以内"是假的,opus 核实用 Node 探针实测：光标完全不动、`totalRotation=0`
   *  时,旧实现仍会连续 62 帧发出 `active:true`——一整个转盘期间循环音持续在响,不是"提前一帧"
   *  这种量级）。`currentRotationDeg`（`AddRotation` 的原始累积,不做 360° 折叠）与
   *  `dampedRotationDeg`（每帧用 `Interpolation.Damp` 追赶）的差值必须真的超过 10°才算"在转"——
   *  必须在**同一帧**里先用本帧新增的旋转量更新 `currentRotationDeg`（`advanceSpinner` 调用点
   *  已经保证顺序），再算这个差值,顺序对应官方 `SpinnerRotationTracker.Update()`：先
   *  `AddRotation(delta)`,再 `IsSpinning.Value=...`（用尚未 damp 的旧 `Rotation`),最后才
   *  `Rotation = Damp(...)`——本函数把"判定 IsSpinning"与"推进 Damp"合并成一次调用,返回值是前者,
   *  副作用是后者，调用方每帧只应该调用一次。 */
  private updateSpinnerRotationTracker(spinner: OsuSpinnerState, trackTimeMs: number): boolean {
    const isSpinnableTime = trackTimeMs >= spinner.startTime && trackTimeMs < spinner.endTime
    const elapsedMs = spinner.lastDampAtMs === null ? 0 : trackTimeMs - spinner.lastDampAtMs
    const spinning = isSpinnableTime && Math.abs(spinner.currentRotationDeg - spinner.dampedRotationDeg) > SPINNER_IS_SPINNING_THRESHOLD_DEG
    spinner.dampedRotationDeg = dampRotationDeg(spinner.dampedRotationDeg, spinner.currentRotationDeg, elapsedMs)
    spinner.lastDampAtMs = trackTimeMs
    return spinning
  }

  private advanceSpinner(spinner: OsuSpinnerState, trackTimeMs: number): void {
    // 28c-A 号：把"消费本帧新光标采样、累积旋转量"挪到 IsSpinning 判据之前——`currentRotationDeg`
    // 必须先吃到这一帧的增量,`updateSpinnerRotationTracker` 才能用"最新的原始旋转量 vs 上一帧
    // 阻尼后的旧视觉旋转量"这个正确的时序算差值（同官方 `AddRotation` 先于 `IsSpinning.Value=`
    // 赋值的顺序）。采样处理仍然只在未判定时进行——官方 `Tracking`（`!Result.HasResult`）同理。
    if (!spinner.judged) {
      const upTo = Math.min(trackTimeMs, spinner.endTime)
      // 采样按"还没消费过"取，时间只用来划上界——**不要把这个条件退回成 `upTo > processedUntilMs`**：
      // 那样会漏掉"时间没往前走、但期间又落了新采样"这一格（回放通路每一帧都是这种形状）。
      const samples = this.cursor.samplesAfterSeq(spinner.consumedCursorSeq, spinner.startTime, upTo)
      if (samples.length > 0 || upTo > spinner.processedUntilMs) {
        // 22g：SO 不吃玩家输入（`OsuModSpunOut.cs:30` `HandleUserInput = false`），旋转量只由时间决定——
        // 每个谱面毫秒转 1.01 × SpinsRequired × 360° / Duration（`:50-52`；官方按墙钟时间算、`AddRotation` 再乘游玩速率，
        // 对谱面时间就是这个式子，所以整段累计恒为 1.01 × SpinsRequired 圈，与 DT / HT 无关）。采样照常消费（只是不计旋转）。
        const synthetic = this.spunOut ? this.spunOutDeltaDeg(spinner, upTo) : 0
        if (synthetic !== 0) {
          this.reportSpinnerDelta(spinner, synthetic, trackTimeMs, upTo, Math.max(spinner.processedUntilMs, spinner.startTime))
          spinner.currentRotationDeg += synthetic
        }
        // 47v：`SpinnerRotationTracker.AddRotation`（`:106-107`）把归一化后的增量乘 |GetTrueGameplayRate()| 再进两个累加器。
        // 真实游玩速率是 mod 的频率 × 节奏（`GameplayClockExtensions.cs:14-23`），不含用户回放倍速——就是 `getGameplayRate()`
        // （`HitEvent.gameplayRate` 的同一来源；用户倍速只进 `AudioClock.setUserRate`）。本仓的 ruleset 不倒着跑（回退是重新积分），
        // 方向符号恒为正。一帧内消费的采样共用这一帧的速率，与官方每帧一次 `Update` 同粒度。
        if (!this.spunOut) this.consumeSpinnerSamples(spinner, samples, trackTimeMs)
        if (this.spunOut && samples.length > 0) spinner.consumedCursorSeq = samples[samples.length - 1]!.seq
        spinner.processedUntilMs = Math.max(spinner.processedUntilMs, upTo)
        spinner.rpm = this.computeSpinnerRpm(spinner, upTo)
      }
    }

    const spinning = this.updateSpinnerRotationTracker(spinner, trackTimeMs)
    // 17b S1 裁定 1f：开始转的时刻。官方 `DrawableSpinner.cs:322-323`（UpdateAfterChildren：
    // `Result.TimeStarted == null && RotationTracker.Tracking` 时写 `Time.Current`）；`Tracking` 的本仓等价式是
    // 转盘时间窗内、未判定、此刻有按键（`cursor.isDownAt`，与上面累积旋转量的门一致）。
    if (
      spinner.timeStartedMs === null &&
      !spinner.judged &&
      trackTimeMs >= spinner.startTime &&
      trackTimeMs < spinner.endTime &&
      (this.spunOut || this.cursor.isDownAt(trackTimeMs))
    ) {
      spinner.timeStartedMs = trackTimeMs
    }
    // 17b S1 裁定 1f：转够的时刻。官方 `DrawableSpinner.cs:251-252`（CheckForResult：`:249` 起点之前不记，
    // `Progress >= 1` 时 `Result.TimeCompleted ??= Time.Current`）。
    if (spinner.completedAtMs === null && !spinner.judged && trackTimeMs >= spinner.startTime && this.spinnerProgress(spinner) >= 1) {
      spinner.completedAtMs = trackTimeMs
    }
    // 28b-fix 号：循环音状态在 `judged` 早退之前无条件 emit——一旦 `judged` 提前 return,
    // `SamplePlayer.setLoopState` 就再也收不到这个 id 的"停"信号,循环音会永久卡在播放状态
    // （见 `setLoopState` 头注释"幂等"设计,依赖调用方每帧持续 emit 才能在状态变化时停下来）。
    // 28c-A 号补：`frequencyRatio`/`fadeInMs`/`fadeOutMs`——`DrawableSpinner.cs:286-288`（latest-20261126）
    // `Frequency.Value = min(max, base + progressUnclamped × ratio)`（`spinnerFrequencyModulate` 为假时恒为 1；
    // 用不夹的进度，超额转继续升调；起播初值 20000/44100 即完成度 0 时的值）与
    // `updateSpinningSample`（:152-165）的 300ms/240ms 音量包络。选项的皮肤接线在 39f 段 C。
    if (this.soundListener && spinner.spinningSample) {
      this.soundListener({
        kind: 'loop',
        loopId: `spinner-${spinner.index}`,
        active: spinning,
        samples: [spinner.spinningSample],
        position: 0.5,
        frequencyRatio: spinningSampleFrequency(this.spinnerProgressUnclamped(spinner), this.spinnerFrequencyModulate),
        fadeInMs: SPINNER_VOLUME_FADE_IN_MS,
        fadeOutMs: SPINNER_VOLUME_FADE_OUT_MS,
      })
    }
    if (spinner.judged) return

    if (trackTimeMs < spinner.endTime) return

    for (const t of spinner.ticks) {
      if (t.judged) continue
      const maxResult = t.kind === 'bonus' ? HitResult.LargeBonus : HitResult.SmallBonus
      this.judgeSpinnerTick(t, defaultMinResultFor(maxResult), trackTimeMs - t.nominalTime, spinner.endTime - t.nominalTime, undefined, trackTimeMs)
    }

    const progress = this.spinnerProgress(spinner)
    let result: HitResult
    if (progress >= 1) result = HitResult.Great
    else if (progress > 0.9) result = HitResult.Ok
    else if (progress > 0.75) result = HitResult.Meh
    else result = defaultMinResultFor(HitResult.Great)
    this.judgeSpinner(spinner, result, trackTimeMs - spinner.endTime, 0, trackTimeMs)
  }

  /** 手转的光标采样逐个换成旋转量（`advanceSpinner` 与输入前的扫除共用）。 */
  private consumeSpinnerSamples(spinner: OsuSpinnerState, samples: readonly CursorSample[], trackTimeMs: number): void {
    const rate = Math.abs(this.getGameplayRate())
    for (const s of samples) {
      const angleDeg = -Math.atan2(s.x - spinner.x, s.y - spinner.y) * (180 / Math.PI)
      if (spinner.lastAngleDeg !== null) {
        let delta = angleDeg - spinner.lastAngleDeg
        if (delta > 180) delta -= 360
        if (delta < -180) delta += 360
        if (this.cursor.isDownAt(s.timeMs)) {
          delta *= rate
          this.reportSpinnerDelta(spinner, delta, trackTimeMs, s.timeMs)
          // 28c-A 号：`SpinnerRotationTracker.currentRotation`——与 `reportSpinnerDelta` 累积的
          // `totalRotationDeg`（判定/进度用,按 360° 折叠）是两套独立累加器,共用同一个（已乘速率的）
          // `delta`,互不影响。
          spinner.currentRotationDeg += delta
        }
      }
      spinner.lastAngleDeg = angleDeg
      spinner.consumedCursorSeq = s.seq
    }
  }

  /** 22g：SO 在 `(processedUntilMs, upTo]` 这一段该转的角度（`OsuModSpunOut.cs:50-52`）；转盘开始之前、零时长都是 0。 */
  private spunOutDeltaDeg(spinner: OsuSpinnerState, upTo: number): number {
    const duration = spinner.endTime - spinner.startTime
    const from = Math.max(spinner.processedUntilMs, spinner.startTime)
    if (duration <= 0 || upTo <= from) return 0
    return (1.01 * spinner.spinsRequired * 360 * (upTo - from)) / duration
  }

  /** 官方 `SpinnerSpinHistory.ReportDelta`：累积绝对旋转量，每凑满 360° 记一整圈（方向由这一整
   *  圈内的净位移符号决定），反向旋转不会倒扣已经计入的整圈数（只影响"当前这一圈"的进度）。
   *
   *  26b 号票：`trackTimeMs` 是检测到这次整圈完成的那次 `advance()` 调用的真实谱面时间——
   *  `onSpinnerSpinCompleted` 用它换算 tick 判定的真实 `timeOffsetMs`，不再恒传 0（见该方法
   *  头注释与本票报告"osu 转盘 tick"一条：`judgedAtMs` 之前钉死在 tick 名义时刻，倒放到"整圈刚
   *  完成之后、下一个采样之前"的任意时刻都弹不出这条判定,与"从零只播放到那个时刻"不符）。光标
   *  采样本身的 `s.timeMs` 不是这次判定的真实发生时刻——官方每帧只在 `Time.Current`（=
   *  `trackTimeMs`）处理一次输入并检测整圈是否完成，见本方法调用点 `advanceSpinner`。 */
  // 39f 段 A：`sampleTimeMs` 是跨过整圈边界的那个光标采样的谱面时刻，写进 `lastFullSpinChangeMs`（见字段注释）。
  // 180：`spanFromMs` 只有 SO 传——SO 的旋转量在 (spanFromMs, sampleTimeMs] 里随时间线性增长，整圈完成的实际时刻按比例插出来
  // （官方每次更新都加一点，`OsuModSpunOut.cs:50-52`，转满在跨过整圈的那次更新入账）；手转的整圈完成于跨过边界的那个光标采样。
  private reportSpinnerDelta(spinner: OsuSpinnerState, delta: number, trackTimeMs: number, sampleTimeMs: number, spanFromMs?: number): void {
    if (delta === 0) return
    const before = spinner.accumulatedRotationSinceCompletion
    spinner.accumulatedRotationSinceCompletion += delta
    spinner.maxAbsRotationSinceCompletion = Math.max(spinner.maxAbsRotationSinceCompletion, Math.abs(spinner.accumulatedRotationSinceCompletion))

    let spinsInThisDelta = 0
    while (spinner.maxAbsRotationSinceCompletion >= 360) {
      const direction = Math.sign(spinner.accumulatedRotationSinceCompletion) || 1
      spinner.completedFullSpins += 1
      spinner.lastFullSpinChangeMs = sampleTimeMs
      spinner.fullSpinTimesMs.push(sampleTimeMs)
      spinner.accumulatedRotationSinceCompletion -= direction * 360
      spinner.maxAbsRotationSinceCompletion = Math.abs(spinner.accumulatedRotationSinceCompletion)
      spinsInThisDelta++
      const completedAtMs =
        spanFromMs === undefined ? sampleTimeMs : spanFromMs + clamp01((360 * spinsInThisDelta - before) / delta) * (sampleTimeMs - spanFromMs)
      this.onSpinnerSpinCompleted(spinner, trackTimeMs, completedAtMs)
    }

    spinner.totalRotationDeg = 360 * spinner.completedFullSpins + spinner.maxAbsRotationSinceCompletion
  }

  /** 官方 `DrawableSpinner.updateBonusScore`：每凑满一整圈，触发**这一圈对应的那个** tick 为
   *  命中；超出 tick 总数的额外整圈只播提示音（无更多判定对象），这里直接忽略（无判定副作用）。
   *
   * 26 号票：改成按 `completedFullSpins` 下标直接定位（原先是 `ticks.find(t => !t.judged)`
   * "找第一个未判定的"）——两种写法在**从未回退过**的前向单调路径上等价（tick 严格按下标
   * 0,1,2,... 顺序被判定,"第一个未判定的"与"第 completedFullSpins-1 个"永远指向同一个对象），
   * 但只有下标版本在 `seekTo()` 之后的重新积分里仍然正确：回退保留了 `judgedAtMs<=targetMs`
   * 的前缀 tick 为已判定，若沿用"找第一个未判定的"，重新积分时第一次整圈完成会把已保留的
   * 那批之后的第一个未判定 tick 提前命中，跳过中间应该真正对应的那几个整圈。
   *
   * 26b 号票：`timeOffsetMs` 改成 `trackTimeMs - tick.nominalTime`（真实完成时刻相对 tick 名义
   * 时刻的偏移），不再恒传 0——见 `reportSpinnerDelta` 参数注释与本票报告。`endTimeMs` 仍然是
   * `tick.nominalTime`（`DrainingHealthProcessor` 拟合与 UI 排序继续按名义时间,不受这处修正
   * 影响），`judgedAtMs`（=`endTimeMs+timeOffsetMs`）因此精确等于 `trackTimeMs`。
   *
   * 180：入账不再立即生效，进本批、按整圈实际完成的时刻 `completedAtMs` 与同一段时间里的被动判定排先后（官方在转动所在那次更新的
   * `DrawableSpinner.UpdateAfterChildren` → `updateBonusScore` 当场入账，`DrawableSpinner.cs:318-361`；同一次更新里排在转盘自己的
   * `CheckForResult`（`base.UpdateAfterChildren()`，`:320`）之后，所以树序 rank 在转盘之后）。 */
  private onSpinnerSpinCompleted(spinner: OsuSpinnerState, trackTimeMs: number, completedAtMs: number): void {
    const tick = spinner.ticks[spinner.completedFullSpins - 1]
    if (!tick) {
      // 28c-A 号：`DrawableSpinner.updateBonusScore` 的 `tick==null` 分支——`completedFullSpins`
      // 超出了生成的 tick 池（`ticks.FirstOrDefault(t => !t.Result.HasResult)` 为 null),官方仍
      // 继续播一次"满"加成音（`maxBonusSample.Play()`,`DrawableSpinner.cs:358`）,只是没有更多
      // 判定对象可用。这里没有判定副作用（与 26 号票之前的行为一致）,只补一次性发声。
      if (this.soundListener && spinner.bonusMaxSample) {
        this.soundListener({ kind: 'oneshot', samples: [spinner.bonusMaxSample], position: 0.5 })
      }
      return
    }
    if (tick.judged) return
    const maxResult = tick.kind === 'bonus' ? HitResult.LargeBonus : HitResult.SmallBonus
    const slot: PassiveSlot = { atMs: completedAtMs, order: { ...this.spinnerPassiveSlot(spinner, PASSIVE_RANK.spinnerSpin).order } }
    this.judgeSpinnerTick(tick, maxResult, trackTimeMs - tick.nominalTime, undefined, slot, trackTimeMs)
  }

  /** 17b S1 裁定 1g：`SpinnerSpmCalculator.SetRotation` 逐行移植（`osu.Game.Rulesets.Osu/Skinning/Default/SpinnerSpmCalculator.cs:37-57`）。
   *  - `:40-41` 时间倒退：清空记录，`rpm` 数值保持（官方不改 `result.Value`）。
   *  - `:44-45` 与队尾（即 `lastRecord`，队列非空时二者相同）同一时刻（`Precision.AlmostEquals`，eps 1e-7，`fw-Precision`）：不重算、不入队。
   *  - `:47-54` 窗口：`record` 初值取队首，每次队首超过 595 ms 就出队并把它记为 `record`（破坏性出队，出队的记录不再参与之后的计算）；
   *    `rpm = (累积旋转 − record.rotation) / (now − record.time) · 1000 · 60 / 360`。队列在循环后为空也照算（用最后出队的那条）。
   *  - `:56` 无论如何都入队 `{ rotation, time: now }`。
   *  纯 HUD 展示值，不参与任何判定。 */
  private computeSpinnerRpm(spinner: OsuSpinnerState, atTimeMs: number): number {
    const records = spinner.rpmRecords
    if (records.length > 0 && atTimeMs < records[records.length - 1]!.time) records.length = 0
    if (records.length > 0 && Math.abs(atTimeMs - records[records.length - 1]!.time) <= SPM_SAME_INSTANT_EPS_MS) return spinner.rpm
    if (records.length > 0) {
      let record = records[0]!
      while (records.length > 0 && atTimeMs - records[0]!.time > RPM_WINDOW_MS) record = records.shift()!
      spinner.rpm = ((spinner.totalRotationDeg - record.rotation) / (atTimeMs - record.time)) * 1000 * 60 / 360
    }
    records.push({ rotation: spinner.totalRotationDeg, time: atTimeMs })
    return spinner.rpm
  }

  /** 官方 `Progress`（`DrawableSpinner.cs:256`，夹到 0..1）：判定、完成时刻、HUD 都用它。 */
  private spinnerProgress(spinner: OsuSpinnerState): number {
    return clamp01(this.spinnerProgressUnclamped(spinner))
  }

  /** 官方 `progressUnclamped`（`DrawableSpinner.cs:258-272`）：不夹，只给转盘循环音的变调用（超额转继续升调）。 */
  private spinnerProgressUnclamped(spinner: OsuSpinnerState): number {
    if (spinner.spinsRequired === 0) return 1
    return spinner.totalRotationDeg / 360 / spinner.spinsRequired
  }

  private judgeSpinnerTick(t: OsuSpinnerTickState, result: HitResult, timeOffsetMs: number, passiveThresholdMs?: number, spinSlot?: PassiveSlot, detectedAtMs?: number): void {
    // 334 号票：被动判定的记账键取检测时刻 `detectedAtMs`（主动不传，照旧），不取 `t.nominalTime + timeOffsetMs`（减加舍入，见 `judgeCircle`）。
    const judgedAtMs = this.deliveryKeyMs(detectedAtMs ?? t.nominalTime + timeOffsetMs)
    this.judgementStack.checkMonotonic(judgedAtMs)

    t.judged = true
    t.result = result
    this.judgedCount++
    const maxResult = t.kind === 'bonus' ? HitResult.LargeBonus : HitResult.SmallBonus
    // 官方 `SpinnerTick.MaximumJudgementOffset => SpinnerDuration`（SpinnerTick.cs:21，SpinnerBonusTick 继承）；
    // SpinnerDuration 即 Spinner.Duration（Spinner.cs:37），本地为 endTime − startTime。没有对应转盘时不钳位（不会发生：每个 tick 都登记过）。
    const tickSpinner = this.tickToSpinner.get(t) ?? null
    const jr = createJudgementResult({
      type: result,
      maxResult,
      timeOffsetMs,
      endTimeMs: t.nominalTime,
      maxJudgementOffsetMs: tickSpinner ? tickSpinner.endTime - tickSpinner.startTime : undefined,
      // 被动阈值（仅转盘结束时对未判定 tick 的 TriggerResult(false) 传入，DrawableSpinner.cs:257-259）：确定时刻即 spinner.endTime。
      passiveThresholdMs,
      gameplayRate: this.getGameplayRate(),
      hitObject: t,
      hasHitWindows: false,
      osuComboGroup: NESTED_COMBO_GROUP,
    })
    // 28c-A 号更正：28b-fix 号那份"官方 SpinnerTick/SpinnerBonusTick 从未被赋值 Samples"的注释
    // 与源码矛盾——官方 `Spinner.cs:92-94` 明确给 `SpinnerBonusTick`（`kind==='bonus'`）赋了
    // `Samples = new[] { CreateHitSampleInfo("spinnerbonus") }`,`DrawableSpinnerBonusTick` 没有
    // 覆写 `PlaySamples`/`LoadSamples`,基类 `DrawableHitObject.cs:493-494` 进入 Hit 状态时调用
    // `PlaySamples()`,`:612-618` 真正播放——所以官方每个加分 tick **命中**都会响 `spinnerbonus`
    // （`isHit(result)` 挡掉 miss,同 `judgeCircle` 的 `samples: isHit(result) ? ... : []`）。
    // 必需的 `SpinnerTick`（`kind==='normal'`）确实从未被赋值 `Samples`,继续保持不发声——只有
    // "加分"这一半错标成了"官方从不发声"。
    const spinner = this.tickToSpinner.get(t) ?? null
    const bonusSamples = t.kind === 'bonus' && isHit(result) && spinner?.bonusSample ? [spinner.bonusSample] : []
    this.applyAndTrack(
      jr,
      judgedAtMs,
      () => {
        t.judged = false
        t.result = null
        this.judgedCount--
      },
      { samples: bonusSamples, positionX: 256 },
      undefined,
      spinSlot ?? (spinner ? this.spinnerPassiveSlot(spinner, PASSIVE_RANK.spinnerTick) : undefined),
    )
  }

  /** 176：转盘结束时的被动判定（剩下的 tick 与转盘自己）都在 `endTime`，同一次更新里先 tick 后转盘（`DrawableSpinner.cs:257-272`）。 */
  private spinnerPassiveSlot(spinner: OsuSpinnerState, rank: number): PassiveSlot {
    return { atMs: spinner.endTime, order: { deferredUpdates: 0, ownerStartMs: spinner.startTime, ownerOrder: spinner.beatmapOrder, rank } }
  }

  private judgeSpinner(spinner: OsuSpinnerState, result: HitResult, timeOffsetMs: number, passiveThresholdMs?: number, detectedAtMs?: number): void {
    // 334 号票：被动判定的记账键取检测时刻 `detectedAtMs`（主动不传，照旧），不取 `spinner.endTime + timeOffsetMs`（减加舍入，见 `judgeCircle`）。
    const judgedAtMs = this.deliveryKeyMs(detectedAtMs ?? spinner.endTime + timeOffsetMs)
    this.judgementStack.checkMonotonic(judgedAtMs)

    spinner.judged = true
    spinner.result = result
    this.judgedCount++
    const jr = createJudgementResult({
      type: result,
      maxResult: HitResult.Great,
      timeOffsetMs,
      endTimeMs: spinner.endTime,
      // 官方 Spinner.cs:100 为 HitWindows.Empty，MaximumJudgementOffset = 0。
      maxJudgementOffsetMs: 0,
      // 被动阈值（DrawableSpinner.cs:247-256，Time.Current < EndTime 不判，到点即判）：0。
      passiveThresholdMs,
      gameplayRate: this.getGameplayRate(),
      hitObject: spinner,
      hasHitWindows: false,
      osuComboGroup: this.comboGroupOf(spinner),
    })
    this.applyAndTrack(
      jr,
      judgedAtMs,
      () => {
        spinner.judged = false
        spinner.result = null
        this.judgedCount--
      },
      { samples: isHit(result) ? spinner.samples : [], positionX: spinner.x },
      undefined,
      this.spinnerPassiveSlot(spinner, PASSIVE_RANK.spinner),
    )
  }
}
