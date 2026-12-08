// catch 的判定核心：纯逻辑，不 import pixi/DOM（`CatchRuleset.test.mts` 要在 Node 里直接加载它）。
// 渲染是另一个模块（`CatchPlayfieldRenderer.ts`）的职责，两者只通过 `objectStates`/`catcherX` 这类
// 只读快照打交道——结构镜像 `src/modes/osu/OsuRuleset.ts`（16 号票样板）。
//
// 判定语义逐字对照官方三处源码（`git show pinned-b11b274d:<path>` 只读核对）：
//   - `osu.Game.Rulesets.Catch/UI/Catcher.cs`（`Speed`/`CanCatch`/`SetHyperDashState`/`Update` 的
//     越界收位修正）
//   - `osu.Game.Rulesets.Catch/UI/CatcherArea.cs`（`Update()` 的位置积分、`OnPressed`/`OnReleased`
//     的 `currentDirection` 累加模型——本实现简化成"每个动作一个布尔按下状态"，不复刻官方
//     "同一动作绑定多个键会重复计数方向"的边缘行为，见类头"有意的范围缩减"）
//   - `osu.Game/Rulesets/Scoring/DrainingHealthProcessor.cs`（`Update()` 的被动掉血：
//     `health -= drainRate * (clamp(t,drainStart,gameplayEnd) - clamp(lastT,drainStart,gameplayEnd))`，
//     `CatchHealthProcessor`/`LegacyDrainingHealthProcessor` 的拟合搜索已经在 `src/scoring/
//     healthProcessor.ts`（11 号票）建好，本文件只负责在 `advance()` 里按帧调用这一步——
//     `OsuRuleset.ts` 没有实现这一步（16 号票范围缩减，留给 21 号票），本模块是本仓库第一个
//     真正把被动掉血接进 `advance()` 循环的 ruleset，见 19 号票验收条第 5 条）。
//
// **有意的范围缩减**（未做的部分，供后续票或复核参考，镜像 `OsuRuleset.ts` 头注释的写法）：
//   - ~~Q12 判定回退栈~~ **已于 26 号票补上**（`seekTo()`，见该方法头注释）：判定/计分/血量/
//     hyperdash 状态走 `JudgementStack`（与 `OsuRuleset`/`TaikoRuleset` 同一份基础设施），回退到
//     任意 M 与"从零只播放到 M"完全一致。**`catcherXState`（接盘连续位置）不在快照范围内**——
//     它是纯粹由 `applyInput` 的按键状态经 `advance()` 逐帧积分出来的连续物理量,不是判定驱动的
//     离散事件，与 `OsuRuleset` 把光标位置的回放责任留给调用方（"27 号票的回放/输入重放"）是
//     同一条架构边界：`seekTo()` 之后若要让 `catcherX` 精确等于"从零只播放到 M"，调用方需要
//     重新喂 (从谱面开始, M] 区间的 `moveLeft`/`moveRight`/`dash` 按键历史再 `advance()` 追上去，
//     而不是指望 `seekTo()` 自己重放——那正是归档"从零重建整局"陷阱的反面（票面原话）。
//   - Relax mod / Autoplay 观战场景的"外部连续坐标源"（`getCursorPosition`/
//     `setExternalCursorPosition`，`03-catch.md` §2.5）不在本票范围——`applyInput` 只认离散的
//     `moveLeft`/`moveRight`/`dash` 三个动作。
//   - `Catcher.OnNewResult` 里"同一帧内两个 hyperdash 判定互相打架"的特判（`lastHyperDashStartTime
//     != Time.Current`，`Catcher.cs:243-259`）已实现（19i 段 C1，D395）：守卫字段
//     `lastHyperDashStartMsState`，写入只经 `setHyperDashState()`，在 `judge()` 与
//     `resyncCatcherPosition()` 里各判一次，见两处注释。「同一帧」= 同一次 `advance(trackTimeMs)`。
//   - ~~`NoFail` 等价否决（`addFailVeto(() => false)`）~~ **已于 21 号票移除**——那是曳光弹阶段
//     的占位，失败流程落地后血量归零必须真的失败。原注释保留于此说明为什么曾经有它：避免真实血量归零后
//     `ScoreProcessor.applyResultInternal` 因为 `failedAtJudgement` 提前 return 而卡分；真正的
//     失败流程属于 21 号票。
//   - ~~break 期间跳过被动掉血用的是字面 `beatmap.breaks` 区间~~ **已于 26b-fix 号票收口**：
//     `loadBeatmap()` 现在把 `legacyDrainObjects`（真实顶层物件起止时间）当 `topLevelObjects`
//     传给 `healthProcessor.applyBeatmap()`，`DrainingHealthProcessor` 内部的 `computeNoDrainPeriod`
//     （`healthProcessor.ts` 头注释）据此把每个 break 展宽成"break 前最后一个顶层物件结束时间 ~
//     break 后第一个顶层物件开始时间"——与官方 `noDrainPeriodTracker` 逐字一致，不再是字面区间的
//     近似简化（此前这条注释描述的是修之前的状态,已过时）。

import type { Beatmap } from '../../beatmap/types.ts'
import { HitResult, defaultMinResultFor, isHit } from '../../scoring/hitResult.ts'
import { attachFailMods } from '../../mods/failMods.ts'
import { modsWithSettings } from '../../mods/modSettings.ts'
import { CatchScoreProcessor } from '../../scoring/scoreProcessor.ts'
import { CatchHealthProcessor } from '../../scoring/healthProcessor.ts'
import { createJudgementResult, judgementProcessedTimeMs, type JudgementDescriptor, type JudgementResult, type JudgementResultInit } from '../../scoring/judgementResult.ts'
import type { LoadBeatmapOptions, ModeRuleset, ModeRulesetScoreState, RulesetInputListener, RulesetSoundListener } from '../types.ts'
import { CatchScoreMultiplierCalculator } from '../../scoring/modScoreMultiplier.ts'
import { JudgementStack, mergeRevertSteps } from '../judgementStack.ts'
import { convertBeatmapToCatchObjects, type CatchGameplayObject } from './convert.ts'
import { catchHardRockOffsetsForMods } from '../../mods/catchHardRockOffset.ts'
import { mirrorCatchObjects } from './catchMirror.ts'
import { catchSynesthesiaTint } from '../shared/synesthesia.ts'
import { BASE_WALK_SPEED, BASE_DASH_SPEED, PLAYFIELD_WIDTH, catchHalfWidth, clampCatcherX, hyperDashFractionAt } from './geometry.ts'
import { catchFallModel, type CatchFallModel } from './catchFall.ts'

export type CatchAction = 'moveLeft' | 'moveRight' | 'dash'

/** 一次离散按键输入：`applyInput` 只认这个形状——catch 是"输入自挂"模式（见 `input.ts` 头注释），
 *  这里保留 `applyInput` 只是为了满足 `ModeRuleset` 接缝契约、并让测试能不经过真实 DOM 直接驱动。 */
/** 22g：Relax（RX）的「用鼠标控制接盘」——鼠标横坐标换算成的接盘位置（0–512，官方 `CatchModRelax.cs:62-65` 的 `SetCatcherPosition`），
 *  与按键事件走同一条 `applyInput` 通道（实况、录制、回放一视同仁）。 */
export interface CatchPositionEvent {
  action: 'position'
  x: number
  timeMs: number
  /** 249：这一帧之后的下一个位置关键帧（官方回放帧自带绝对位置，`CatchFramedReplayInputHandler.CollectReplayInputs` 在相邻两帧之间
   *  按时间线性插值接盘位置，`CatchFramedReplayInputHandler.cs:24`）。带它时，接盘位置从 (`x`, `timeMs`) 匀速滑向 (`glideTo.x`, `glideTo.timeMs`)，
   *  到点后停住，直到下一个 `position` 事件接手；`advance()` 在每个分段点（物件时刻、帧时刻）读这条线。不带它（Relax 的鼠标位置、
   *  旧回放里的位置事件）就是原来的「设一次位置，之后留在原地」。 */
  glideTo?: { x: number; timeMs: number }
}

/** 249：`CatchPositionEvent.glideTo` 展开后的一段线性滑动（接盘位置的位置源）。 */
interface CatchGlide {
  readonly x0: number
  readonly t0: number
  readonly x1: number
  readonly t1: number
}

/** 官方 `Interpolation.ValueAt`（`osu-framework/Utils/Interpolation.cs:334-350`，无缓动）：起点相同取起点，时刻不晚于起点取起点，不早于终点取终点，其余线性。 */
function glideXAt(g: CatchGlide, timeMs: number): number {
  if (g.x0 === g.x1) return g.x0
  const current = timeMs - g.t0
  const duration = g.t1 - g.t0
  if (current <= 0) return g.x0
  if (duration <= 0 || current >= duration) return g.x1
  return g.x0 + (g.x1 - g.x0) * (current / duration)
}

function glideOf(input: CatchPositionEvent): CatchGlide | null {
  return input.glideTo ? { x0: input.x, t0: input.timeMs, x1: input.glideTo.x, t1: input.glideTo.timeMs } : null
}

export interface CatchInputEvent {
  action: CatchAction
  pressed: boolean
  /** 这次按键实际发生的谱面时间——本票暂不消费（移动积分只读 `advance()` 传入的帧时间戳，
   *  不做"按键发生在两帧之间"的子步插值），保留字段只为让调用方不必为 catch 特判事件形状。 */
  timeMs: number
}

/** 39c 修复轮 2：官方 `CatcherAnimationState`（`CatcherAnimationState.cs`）——接盘贴图三态，
 *  由 `judge()` 镜像官方 `Catcher.OnNewResult` 驱动，供 `CatchPlayfieldRenderer.ts` 选贴图。 */
export type CatcherAnimationState = 'idle' | 'fail' | 'kiai'

export interface CatchObjectState extends CatchGameplayObject {
  judged: boolean
  result: HitResult | null
  /** 26c 号票：这次判定真实发生的谱面时间（=检测到它的那次 `advance()` 的 `trackTimeMs`，
   *  与判定栈键同一个值，334 号票起直接取 `trackTimeMs`），`null` 表示尚未判定。`seekTo()` 的判定栈
   *  撤销按它弹出；接盘重建的排序键不用它，用 `catchAtMs`（27-2 第二阶段 c，根因 C）。 */
  judgedAtMs: number | null
  /** 27-2 第二阶段 c（根因 C，裁定 1）：`advance()` 为这次判定把接盘积分推进到的那个时刻（=`max(o.time, 上一个分段点)`），
   *  `null` 表示尚未判定。接盘在它之前已经按这个分段点积分过，所以"接住"事件排在它上面，而不是 `judgedAtMs`（帧末）；
   *  首帧与 seek 之后的第一帧，它不是物件时刻。判定撤销时随 `judged` 一起清回 `null`。 */
  catchAtMs: number | null
  /** 19e 号票：官方 `JudgementResult.ComboAtJudgement`（`JudgementResult.cs:62-65`，"The combo prior to
   *  this JudgementResult occurring"），由 ScoreProcessor 在加连击**之前**写入（官方
   *  `ScoreProcessor.cs:241`；本仓 `scoreProcessor.ts:134` 同序）。唯一消费方是打击发光：Argon 的
   *  `tallExplosion` 竖条高度按 `clamp(ComboAtJudgement / 200, 0.35, 1.125)` 缩放
   *  （`ArgonHitExplosion.cs:102`）。`null` 表示尚未判定；判定撤销（seek 回退）时随 `judged` 一起清回 `null`。 */
  comboAtJudgement: number | null
  /** 22l：Synesthesia（SY）开着时这个物件的强调色（0xRRGGBB）：果实按开始时刻的节拍分数、水滴与小水滴固定 LightGreen（`CatchModSynesthesia.cs:40-49`），
   *  载入谱面时算好。`null` = 沿用物件自己的取色：不开 SY，或者香蕉（SY 不染香蕉）。官方 SY 每帧把 `AccentColour` 覆盖成它（`:52-57`），
   *  所有读 `AccentColour` 的部件（果实、水滴、打击发光、盘上堆叠、连击数）都跟着它。 */
  accentTint: number | null
  /** #158：判定那一刻的接盘位置（`judge()` 写入，判定撤销时清回 `null`）。Rotten Fruits 在接住（= 漏接）的那一刻、在这个位置留一个 Fail 态的残影
   *  （官方 `CatchModRottenFruits.cs:65-68` 用 `catcherArea.Catcher.X`），渲染器读它；未判定为 `null`。 */
  catcherXAtJudgement: number | null
}

export class CatchRuleset implements ModeRuleset {
  private objects: CatchObjectState[] = []
  private judgedCount = 0
  private circleSize = 5
  private catchWidthHalf = catchHalfWidth(5)
  /** 19h-a：下落模型（T / P / L），`loadBeatmap` 里按**改后**的 AR 算一次，渲染器每帧读 `fallModelForRender`。初值是 AR 5（官方默认难度）。 */
  private fall: CatchFallModel = catchFallModel(5)

  private scoreProcessor = new CatchScoreProcessor()
  private healthProcessor = new CatchHealthProcessor(0, 0)
  /** 27-2/AC：每次判定提交后调用（两个 applyResult 都跑完之后）；见 LoadBeatmapOptions.onJudgementCommitted。 */
  private onJudgementCommitted: ((processedTimeMs: number) => void) | null = null
  /** #87：判定施加之前调用（`LoadBeatmapOptions.tagJudgement`）；见那里的注释。 */
  private tagJudgement: ((result: JudgementResult) => void) | null = null
  /** 27-2/AC：Accuracy Challenge 命中时经 HP 闩锁失败（同一道回放门）。 */
  triggerAccuracyFailure(processedAtMs: number): void {
    this.healthProcessor.triggerFailure(processedAtMs)
  }
  private drainStartTimeMs = 0

  /** 23b 号票：`setGameplayRate` 推入的当前速率——catch 没有时间判定窗（`hasHitWindows` 恒
   *  false），永不生成 `hitEvents`（见类头注释），这个字段因此没有可观察效果，但接口要求四个模式
   *  都实现，为了不让 catch 悄悄停留在"硬编码 1"而保留（票面明确点名 catch 的 2 处）。catch 官方
   *  也没有注册 Adaptive Speed，不需要 `enableAdaptiveSpeed`。 */
  private externalGameplayRate = 1
  private catcherXState = PLAYFIELD_WIDTH / 2
  /** 39c 修复轮 6：官方 `Catcher.VisualDirection`（`Catcher.cs:112`，默认 `Direction.Right`）——
   *  `1`=朝右（不镜像，官方默认），`-1`=朝左（水平镜像）。`CatcherArea.SetCatcherPosition`
   *  （`CatcherArea.cs:122-133`）只在接盘这一帧**真的发生了位移**时才改写：位移方向为正 ⇒ 1，
   *  为负 ⇒ -1，位移恰好为 0（贴着边界或没按键）⇒ 保持上一次的朝向，不回落默认值——是粘滞状态，
   *  不是"没按键就归右"。与 `catcherXState` 同一类连续物理量（不是判定驱动的离散状态），因此不进
   *  判定栈快照，而是与 `catcherXState` 一起在 `resyncCatcherPosition()` 里从头重放。 */
  private catcherVisualDirectionState: 1 | -1 = 1
  private moveLeftPressed = false
  private moveRightPressed = false
  private dashPressed = false
  /** 249：当前生效的位置滑动（回放 / autoplay 的相邻两帧之间线性插值，见 `CatchPositionEvent.glideTo`）；`null` = 接盘位置由按键积分或最近一次 `position` 事件决定。
   *  与 `catcherXState` 同类（连续物理量，不进判定栈），由 `moveInputLog` 里的 `position` 记录在 `resyncCatcherPosition()` 里重放。 */
  private glide: CatchGlide | null = null
  private hyperDashModifier = 1
  private hyperDashDirection = 0
  private hyperDashTargetPosition = -1
  /** 19i 段 C1（D395）：官方 `Catcher.lastHyperDashStartTime`（`Catcher.cs:125`）。最近一次 `setHyperDashState()` 若为
   *  「开始」，记下它的时刻（官方 `:308` `= Time.Current`，本仓 = 那次 `advance()` 的 `trackTimeMs`）；若为「清除」，为 null
   *  （官方 `:297`）。`judge()` 与 `resyncCatcherPosition()` 里 `lastHyperDashStartMsState === 当前帧` 时整段跳过
   *  （官方 `:247`）：同一帧已经有超级水果开始过冲刺，后判的这一个不开始、也不清除。与 hyperDash 三兄弟同一组：
   *  只经 `setHyperDashState()` 写入，判定栈 `undo()` 回退；seek 时再由 `resyncCatcherPosition()` 写回（D398）。 */
  private lastHyperDashStartMsState: number | null = null
  /** 39c 修复轮 6：官方 `Catcher.cs:333-335` `runHyperDashStateTransition`——`HyperDashing`
   *  （`hyperDashModifier !== 1`）状态**改变**的那一刻记录当时的 `trackTimeMs`，渲染层用它 +
   *  `HYPER_DASH_TRANSITION_DURATION_MS`（180ms）+ `Easing.OutQuint` 算出当前应显示的过渡色
   *  （`CatchPlayfieldRenderer.ts` 的 `hyperDashCatcherTint`）。`null` = 从未切换过（游戏刚开始，
   *  接盘恒为白色，不需要过渡）。与 `hyperDashModifier`/`hyperDashDirection`/`hyperDashTargetPosition`
   *  同一组："由 `setHyperDashState()` 唯一写入、判定栈 `undo()` 负责回退、seek 时由 `resyncCatcherPosition()` 写回（D398）"的既有快照体系，见
   *  `judge()` 里的 `previousHyperDashTransitionStartMs`。 */
  private hyperDashTransitionStartMsState: number | null = null
  /** 39c 修复轮 7：`hyperDashTransitionStartMsState` 这一刻的渐变**起点分数**（0=纯白，
   *  1=hyperColour，皮肤无关——见 `geometry.ts` `hyperDashFractionAt` 头注释）。`setHyperDashState`
   *  在覆写 `hyperDashTransitionStartMsState` 之前，先用**旧的**起点/目标/起始时刻算出"切换这一刻
   *  实际已经走到的分数"存进来，取代恒为 0/1 的端点——链式 hyperdash 因此从真实进度接着渐变，不会
   *  在每一节之间闪一次纯白/纯色。与 `hyperDashTransitionStartMsState` 同一组：`setHyperDashState()`
   *  唯一写入、判定栈 `undo()` 负责回退；seek 时由 `resyncCatcherPosition()` 写回（D398）。 */
  private hyperDashTransitionStartFractionState = 0
  /** 39c 修复轮 2：接盘动画态——官方 `Catcher.CurrentState`，只在 `judge()` 里按官方
   *  `OnNewResult` 的规则改写（见该方法），不逐帧重算；`seekTo()` 靠判定栈的 `undo()` 回退，
   *  与 `hyperDashModifier` 三兄弟同一条既有架构，不另起一套。 */
  private catcherState: CatcherAnimationState = 'idle'

  private lastTrackTimeMs: number | null = null

  /** 26 号票：判定栈——见 `judgementStack.ts` 头注释。 */
  private judgementStack = new JudgementStack()
  /** 28b 号票：打击音事件监听器——见 `types.ts` `RulesetSoundListener` 文档。 */
  private soundListener: RulesetSoundListener | null = null
  /** 25e 段 0：输入事件监听器（视觉用）——见 `types.ts` `RulesetInputListener` 文档。 */
  private inputListener: RulesetInputListener<CatchAction> | null = null

  setSoundListener(listener: RulesetSoundListener | null): void {
    this.soundListener = listener
  }

  /** 25e 段 0：见 `types.ts` `ModeRuleset.setInputListener`。 */
  setInputListener(listener: RulesetInputListener<CatchAction> | null): void {
    this.inputListener = listener
  }

  /** 26b 号票：每一次真实移动/冲刺按键的原始记录（含按下与松开），镜像 `TaikoRuleset.pressLog`/
   *  `ManiaRuleset.holdInputLog` 同一个理由——`catcherXState`/`moveLeftPressed`/`moveRightPressed`/
   *  `dashPressed` 是纯粹由按键历史经 `advance()` 逐帧物理积分出的连续状态，不受 `JudgementStack`
   *  管辖。26d 号票重写：`seekTo()` 先用 `resyncCatcherPosition` 把 `catcherXState` 重新积分到
   *  `drainReferenceTimeMs`（=F0，弹栈后剩下的最新真实 `advance()` 时刻，不是 `targetMs`/M——
   *  理由见 `seekTo()` 方法头注释），再从 F0 起按 `1000/60ms` 分步调用 `advance()`，每步之前把
   *  `(F0,targetMs]` 里到期的 `moveInputLog` 记录写回三个按下布尔量——成本随按键次数+物件数+
   *  (targetMs-F0)/16.67ms 步数变化，不是归档那种"从零重放整局判定/计分"。
   *
   *  26c 号票：`deliveredAtMs` 取代原始 `timeMs` 当截断/重放排序键——修"旁路输入日志与判定栈用
   *  的时间键不一致"一条（catch 810.5/304、356/352 复现）。`advance()` 里 `moveCatcher(dt)`
   *  只在每次 `advance()` 调用时读取"当前"的按下布尔量整体积分一段：无论 `applyInput` 带着多早
   *  （回溯修正）或多晚的 `input.timeMs`,这次按键真正开始影响物理积分的时刻都是"这次 `applyInput`
   *  被调用时、下一次 `advance()` 之前的那一刻"——也就是当前的 `lastTrackTimeMs`（从未 `advance()`
   *  过时取 0，等价"游戏刚开始，还没有任何一帧发生过"）。`timeMs` 仍然保留在记录里（没有别的
   *  消费方，纯粹诚实记录"这次按键真实发生在哪一刻"）。 */
  private moveInputLog: Array<{ timeMs: number; deliveredAtMs: number; action: CatchAction | 'position'; pressed: boolean; x?: number; glide?: CatchGlide | null }> = []
  /** 22g：Relax 开着（`CatchModRelax`）——接盘位置由鼠标给（`position` 事件），键盘不再动它（`input.ts` 在这个开关下不派发）。`loadBeatmap` 按 mods 写入。 */
  private relaxMouseControl = false
  /** #158：Rotten Fruits（`CatchModRottenFruits`，tag 2026.1204.0-tachyon）开着——判定结果取反（接住 = 漏接，躲开 = 命中），冲刺目标在载入时清空。`loadBeatmap` 按 mods 写入。 */
  private rottenFruitsOn = false

  /** 19i 段 B：产生当前状态的那串 `advance()` 调用时刻（去重，按调用顺序）。直播是逐帧积分接盘的（float 每帧舍入，
   *  见 `moveCatcher`），重放如果只在按键与判定事件处分段，同一段按住的移动会被一次性舍入，与直播差几个 float ulp。
   *  `resyncCatcherPosition` 把它们当作积分分段点。`seekTo(M)` 截断到 F0（= `drainReferenceTimeMs`，M 之前最后一次
   *  `advance()`）：(F0, M] 里没有 `advance()` 过的直播帧（依据见 `seekTo()` 方法头注释），由 `seekTo()` 的分步尾巴
   *  重新 `advance()` 生成，并照常记入。之后的 seek 因此重放的就是这条实际路径。 */
  private frameTimesMs: number[] = []

  loadBeatmap(beatmap: Beatmap, options?: LoadBeatmapOptions): void {
    this.circleSize = beatmap.difficulty.circleSize
    this.catchWidthHalf = catchHalfWidth(this.circleSize)
    this.fall = catchFallModel(beatmap.difficulty.approachRate)
    const mods = options?.mods ?? []
    this.relaxMouseControl = mods.includes('RX')
    this.rottenFruitsOn = mods.includes('RF')

    // 22b/U9 号：`CatchModHardRock.ApplyToBeatmapProcessor` 把 `catchProcessor.HardRockOffsets`
    // 置 true（`CatchModHardRock.cs:13-16`），转换链据此启用位置扰动（`convert.ts` 里已经实现，
    // 只差调用点没传这个开关）。22c 号票：判定改由 `catchHardRockOffsetsForMods` 单一出处给出，
    // 难度计算（`src/difficulty/catch/calculator.ts`）读同一个函数。
    const converted = convertBeatmapToCatchObjects(beatmap, { hardRockOffsets: catchHardRockOffsetsForMods(mods, options?.modSettings) })
    const { legacyDrainObjects } = converted
    // 22f：MR 是 `IApplicableToBeatmap`（`CatchModMirror.cs:20-29`），在 HR 偏移（PostProcess）之后镜像；掉血用的顶层起止时间只有时刻，不随位置变。
    const mirrored = mods.includes('MR') ? mirrorCatchObjects(converted.objects) : converted.objects
    // #158：RF 是 `IApplicableToBeatmap`（`CatchModRottenFruits.cs:34-40`、`:104-118`）：每个可接物件（含嵌套）`HyperDashTarget = null`——游玩里没有超级冲刺。
    // 同时写的 `DistanceToHyperDash = 206` 只有难度计算读（游玩不读它），见 `src/difficulty/catch/calculator.ts`。与 MR 互不影响，先后无关。
    const objects = this.rottenFruitsOn ? mirrored.map((o) => ({ ...o, hyperDashTarget: null })) : mirrored
    const syControlPoints = mods.includes('SY') ? beatmap.controlPoints : null
    this.objects = objects.map((o) => ({ ...o, judged: false, result: null, judgedAtMs: null, catchAtMs: null, comboAtJudgement: null, accentTint: syControlPoints ? catchSynesthesiaTint(o.kind, o.time, syControlPoints) : null, catcherXAtJudgement: null }))
    this.judgedCount = 0
    this.judgementStack = new JudgementStack()

    this.catcherXState = PLAYFIELD_WIDTH / 2
    this.catcherVisualDirectionState = 1
    this.moveLeftPressed = false
    this.moveRightPressed = false
    this.dashPressed = false
    this.glide = null
    this.hyperDashModifier = 1
    this.hyperDashDirection = 0
    this.hyperDashTargetPosition = -1
    this.hyperDashTransitionStartMsState = null
    this.hyperDashTransitionStartFractionState = 0
    this.lastHyperDashStartMsState = null
    this.catcherState = 'idle'
    this.lastTrackTimeMs = null
    this.moveInputLog = []
    this.frameTimesMs = []

    const descriptors: JudgementDescriptor[] = this.objects.map((o) => ({
      maxResult: o.maxResult,
      hasHitWindows: false,
      endTimeMs: o.time,
      gameplayRate: 1,
    }))

    this.scoreProcessor = new CatchScoreProcessor()
    // 26 号票：`trackHitEvents` 改回默认 true——`ScoreProcessor.revertResult()` 在
    // `trackHitEvents=false` 时无条件抛错（见 `scoreProcessor.ts` 头注释），`seekTo()` 需要它。
    // 这不影响"命中事件恒为空"这条对外契约（19 号票验收条第 3 条）：`get hitEvents()`（下方）仍然
    // 硬编码返回 `[]`,那是 catch 专属的、面向"命中误差条/热力图"消费方的语义化空值——`Results.svelte`
    // 也用 `mode === 'catch'` 直接跳过时间类统计（`showTimingStats`），不读 `getScoreState().
    // hitEvents` 的长度来判断"有没有命中窗口"，所以 `scoreProcessor.hitEvents` 内部从空数组变成
    // 会被 push/pop 的数组（`timeOffsetMs` 恒 0，语义上没有意义,只用于让 `revertResult` 有东西可弹）
    // 不是一次可观察的行为回归。
    this.scoreProcessor.applyBeatmap(descriptors)
    // 22b 号票：见 `OsuRuleset.loadBeatmap` 同一处注释——分数倍率的官方上下文用未烤 HR/EZ 的
    // 原始难度。
    {
      const rawDifficulty = options?.rawDifficulty ?? beatmap.difficulty
      const calculator = new CatchScoreMultiplierCalculator({
        difficultyWithoutMods: {
          circleSize: rawDifficulty.circleSize,
          approachRate: rawDifficulty.approachRate,
          overallDifficulty: rawDifficulty.overallDifficulty,
          drainRate: rawDifficulty.hpDrainRate,
        },
      })
      this.scoreProcessor.setScoreMultiplier(calculator.calculateFor(modsWithSettings('catch', mods, options?.modSettings)))
    }

    this.drainStartTimeMs = this.objects.length > 0 ? this.objects[0]!.time : 0

    this.healthProcessor = new CatchHealthProcessor(this.drainStartTimeMs, 0)
    this.healthProcessor.applyBeatmap(descriptors, {
      hpSetting: beatmap.difficulty.hpDrainRate,
      breaks: beatmap.breaks.map((b) => ({ startTime: b.startTime, endTime: b.endTime })),
      topLevelObjects: legacyDrainObjects,
    })
    // 27-2：回放的失败门（见 `OsuRuleset.loadBeatmap`）。实况与 autoplay 不传。
    attachFailMods(this.healthProcessor, options?.mods ?? [], 'catch', { replayFailVeto: options?.failVeto, modSettings: options?.modSettings })
    this.onJudgementCommitted = options?.onJudgementCommitted ?? null
    this.tagJudgement = options?.tagJudgement ?? null
  }

  advance(trackTimeMs: number): void {
    // 19i 段 B：同一时刻的重复调用（dt 为 0）不重复记入帧日志（resync 的零长度分段没有意义）。
    const frames = this.frameTimesMs
    if (frames.length === 0 || frames[frames.length - 1] !== trackTimeMs) frames.push(trackTimeMs)
    // 根因 A（27-2 第一阶段 c）：首帧的掉血起点取 drainStartTime，不取本帧（DrainingHealthProcessor.cs:93）。
    const drainFromMs = this.lastTrackTimeMs === null ? this.healthProcessor.drainStartTimeMs : this.lastTrackTimeMs
    if (this.lastTrackTimeMs === null) this.lastTrackTimeMs = trackTimeMs
    // 27-2 第二阶段（接盘按物件时刻）：接盘积分与掉血一样按物件时刻分段推进（见下方循环），判定读到的是
    // 物件时刻的接盘位置，不是帧末位置。整帧先积分到帧末再判定时，同一个水果在 16 ms 网格下会比 1 ms 网格下
    // 多接住或漏接几次（边缘水果：接盘以 0.5 px/ms 移动，帧内漂移最多 8 px）。
    let moveCursor = this.lastTrackTimeMs
    // 26b 号票：改调 `DrainingHealthProcessor.updateDrain()`（官方 `Update()` 的共享可回退移植，
    // 见 `healthProcessor.ts` 头注释）——旧版本在这里直接改 `healthProcessor.health` 字段，不产生
    // 任何可回退记录,`seekTo()` 只能靠"最早弹栈条目的 healthAtJudgement"近似回退,永远追不回
    // "两次判定之间纯靠被动掉血流失的那部分血量"（本票报告"catch 被动掉血"一条复现）。
    //
    // 26d 号票：改成无条件调用（不再挂在 `dt > 0` 分支里）——修 opus 核实"emptylog"一条：一个
    // 全新实例第一次 `advance()`（或 `seekTo()` 尾部第一次调用）`dt` 恒为 0，旧代码这一步完全
    // 跳过、`drainLog` 因此永远不会有第一条记录，`seekTo()` 的 `getLastDrainLogAtMs() ?? ...`
    // 兜底分支因此被错误触发。与 `OsuRuleset.advance()` 同款——`updateDrain()` 内部对 `dt<=0`
    // 天然是零长度步（`currentGameplayTime===lastGameplayTime` 时扣血量为 0），无条件调用不改变
    // 掉血结果，只是把"这一刻发生过一次真实推进"如实记进日志。
    // 根因 B（27-2 第一阶段 c）：掉血改为随判定逐个推进（见下方循环），不再整段先于全部判定生效。
    this.lastTrackTimeMs = trackTimeMs

    // `objects` 按时间升序排好（`convertBeatmapToCatchObjects` 的产出契约），一旦遇到还没到时刻的
    // 物件后面全部也没到，`break` 是安全的（不是 `OsuRuleset.advance()` 那种"任意物件都可能提前
    // 自动 miss"的场景——catch 的判定只在物件到达接盘高度那一刻发生，不存在"跳过更早物件先判后面
    // 的"情况）。
    // 根因 B（27-2 第一阶段 c）：每个物件在其规范时刻（catch 的被动阈值为 0，即物件时刻，见 judge() 的 passiveThresholdMs）之前，
    // 先把掉血推进到该时刻。物件按时间升序，游标单调；与逐帧播放的 HP 序列一致（前跳与逐帧等价）。
    const healthBeforeFrame = this.healthProcessor.health
    let drainCursor = drainFromMs
    for (const o of this.objects) {
      if (o.judged) continue
      if (o.time > trackTimeMs) break
      const at = Math.max(o.time, drainCursor)
      if (at > drainCursor) {
        this.healthProcessor.updateDrain(drainCursor, at, false)
        drainCursor = at
      }
      // 接盘积分同样推进到物件时刻，再判定（判定读的就是该时刻的接盘位置）。
      const catchAt = Math.max(o.time, moveCursor)
      if (catchAt > moveCursor) {
        this.moveCatcher(catchAt - moveCursor, catchAt)
        moveCursor = catchAt
      }
      this.judge(o, trackTimeMs, catchAt)
    }
    if (trackTimeMs > moveCursor) this.moveCatcher(trackTimeMs - moveCursor, trackTimeMs)
    this.healthProcessor.updateDrain(drainCursor, trackTimeMs, false)
    this.healthProcessor.recordDrainFrame(trackTimeMs, healthBeforeFrame)
  }

  applyInput(input: CatchInputEvent | CatchPositionEvent): void {
    if (input.action === 'position') {
      // 22g：同样记进 `moveInputLog`（`seekTo()` 重放要用），但不是按下 / 松开，不发视觉通知。
      const glide = glideOf(input)
      this.glide = glide
      this.setCatcherPosition(input.x)
      this.moveInputLog.push({ timeMs: input.timeMs, deliveredAtMs: this.lastTrackTimeMs ?? 0, action: 'position', pressed: false, x: input.x, glide })
      return
    }
    if (input.action === 'moveLeft') this.moveLeftPressed = input.pressed
    else if (input.action === 'moveRight') this.moveRightPressed = input.pressed
    else if (input.action === 'dash') this.dashPressed = input.pressed
    // 26b/26c 号票：记进 `moveInputLog`——`seekTo()` 的 `resyncCatcherPosition` 用它重新推导
    // `catcherXState`/三个按下布尔量，见该字段与方法头注释。`deliveredAtMs` 取
    // `this.lastTrackTimeMs`（从未 `advance()` 过时取 0）——不是 `input.timeMs`。
    this.moveInputLog.push({ timeMs: input.timeMs, deliveredAtMs: this.lastTrackTimeMs ?? 0, action: input.action, pressed: input.pressed })
    // 25e 段 0：catch 的 applyInput 对三种动作都没有早退，走到这里就是"已施加"，发视觉通知。
    this.inputListener?.({ type: input.pressed ? 'press' : 'release', action: input.action, timeMs: input.timeMs })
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
      // 含 tinyDroplet/banana——进度条/"是否打完"用的是"全部会产生判定的物件"这个恒等语义，
      // 与结算页 `hitCounts`"只记录果实 great/miss"是两个不同的统计口径（19 号票正文第 2 段），
      // 后者不属于 `ModeRuleset` 接缝，属于结算页自己的职责。
      totalCount: this.objects.length,
      // 结算页用的三样，直接透传 ScoreProcessor 已经维护的状态（不是这里新算的）。
      scoreResultCounts: this.scoreProcessor.scoreResultCounts,
      maximumResultCounts: this.scoreProcessor.maximumResultCounts,
      hitEvents: this.scoreProcessor.hitEvents,
    }
  }

  isComplete(): boolean {
    if (this.objects.length === 0) return true
    return this.objects[this.objects.length - 1]!.judged
  }

  dispose(): void {
    this.objects = []
    this.judgedCount = 0
    this.externalGameplayRate = 1
    this.judgementStack.clear()
    this.moveInputLog = []
  }

  /**
   * 26b 号票：seek——设计与 `OsuRuleset.seekTo`/`TaikoRuleset.seekTo` 同款（判定栈 LIFO 弹出 +
   * `advance()` 单次重新推导，成本只随弹出条目数变化，不随 `targetMs` 在整曲里的绝对位置变化）。
   *
   * **`catcherXState`/移动按下布尔量现在参与回退**（26 号票遗留的范围缩减在这一票收口，见
   * `moveInputLog` 字段注释与 `resyncCatcherPosition` 头注释）：`seekTo()` 自己重新推导，调用方
   * 不再需要额外重新喂按键历史。hyperdash 状态（`hyperDashModifier`/`hyperDashDirection`/
   * `hyperDashTargetPosition`、守卫、过渡起点）由 `resyncCatcherPosition` 从重放里推出并写回真实字段
   * （19i 段 C1b，D398，见下方"D398"段）；判定栈的 `undo()` 仍回退它们，但 `seekTo()` 的结果不再依赖那次回退。
   *
   * 被动掉血的信号回退：`healthProcessor.updateDrain()` 是官方 `Update()` 的可回退移植（见
   * `healthProcessor.ts` 头注释），用**有符号**的时间差实现"倒放自然回血"——参考时刻取"最早被
   * 弹栈的判定条目的 `judgedAtMs`"（该判定发生时的 `health` 快照已经通过 `revertResultInternal`
   * 正确恢复，且 `judgedAtMs` 现在等于检测到它的那次 `advance()` 的真实 `trackTimeMs`，与当时的
   * 掉血进度标记（`lastTrackTimeMs`）完全对齐,见 `judge()` 头注释）；没有任何条目被弹栈时,用
   * "本次 seek 之前的掉血进度标记"（`lastTrackTimeMs`，此时未被任何离散判定打断,直接从那里连续
   * 反推到 `targetMs` 即可）。旧实现（本票修之前）根本没有这一步显式反推——`seekTo()` 只把
   * `lastTrackTimeMs` 置空、指望"重新推进"顺带修好血量，但被动掉血从不进判定栈，无论
   * `lastTrackTimeMs` 置空与否，回退前后 (M,原进度] 这段被动流失的血量都从未被撤销（本票报告
   * "catch 被动掉血"一条复现）。
   *
   * 26d 号票：前跳（F0<targetMs）尾巴改成分步调用 `this.advance()`，不再是"resync 到 targetMs
   * 的最终位置 + 一次性 advance(targetMs)"——被 opus 核实的两个具体缺陷都出在这个旧结构：
   *   1. （B1）掉血与判定顺序：旧代码先 `stepDrainTo()` 把整段掉血做完，再靠 `advance(targetMs)`
   *      一次性判定 (F0,targetMs] 里的全部水果/水滴，与逐帧播放"每步都先掉血再判定这一步到期的
   *      物件"不等价——`catchbound`/`fwdorder.mts` 实测差异。
   *   2. （B3）接盘位置：`resyncCatcherPosition(targetMs)` 直接把 `catcherXState` 算到"targetMs
   *      时刻的最终位置"，随后 `advance(targetMs)` 用这个**已经到位的最终位置**去判定 (F0,
   *      targetMs] 里所有水果/水滴的"接住/漏接"——而这些水果本该在接盘还在半路上的时候依次判定。
   *      `catchpath.mts`实测：按住右移、seekTo(1000→2000)，旧实现给分数 0（全部 miss），逐帧
   *      给 419947（接住 4 个）。`CatchRuleset.judge()` 读的是 `judge()` 被调用那一刻的
   *      `catcherXState`（类字段/`judge()` 头注释"共同根因"），不是判定发生的名义时刻。
   *
   * 新结构：`resyncCatcherPosition` 只重放到 `drainReferenceTimeMs`（=F0，见下）——这是"最近一次
   * 真实 `advance()` 调用的时刻"。`resyncCatcherPosition(F0)` 写回的超级冲刺字段（D398，见下）与
   * `popAbove`+`undo()` 恢复的计分/血量/判定结果都对应 F0：判定栈里不存在 `judgedAtMs∈(F0,targetMs]` 的
   * 已判定物件（每条判定的 `judgedAtMs` 恒等于（334 号票起逐位相等）产生它的那次 `advance()` 调用的 `trackTimeMs`，也恒是 `drainLog`
   * 里的一条记录；`popDrainLogAbove(targetMs)` 弹出的是 `atMs>targetMs` 的记录，剩下的最大 `atMs`（=F0）因此必然
   * >= 任何保留下来的判定的 `judgedAtMs`）。随后从 F0 到 `targetMs` 分步调用 `this.advance()`（真实方法，内部会
   * `moveCatcher(dt)`+`updateDrain()`+`judge()`），让接盘物理、掉血、判定三者按同一份步进序列
   * 交替生效——(F0,targetMs] 内的按键历史（`pendingMoves`）在对应的步进点重新写回
   * `moveLeftPressed`/`moveRightPressed`/`dashPressed`，模拟"这次按键真正开始影响物理积分的
   * 时刻"（`moveInputLog` 字段注释）。
   * 19i 段 B（裁定 2）：`seekTo()` 之后帧日志截断到 F0，(F0, targetMs] 由分步尾巴重新 `advance()` 生成并记入。
   *  依据：每次 `advance()` 末尾都写一条掉血日志（`CatchRuleset.ts:318` `recordDrainFrame`，`healthProcessor.ts:320-321`，
   *  advance 内没有提前 return）；`popDrainLogAbove(targetMs)` 弹出 `atMs > targetMs` 的条目（`healthProcessor.ts:333-339`），
   *  剩下的最后一条即 F0（`getLastDrainLogAtMs`，`healthProcessor.ts:367-369`）。所以 F0 与 targetMs 之间不存在被
   *  `advance()` 过的时刻。前提是 `advance()` 收到的时刻按调用顺序单调不减（直播时钟与 seek 的调用方都满足）。
   *
   * 19i 段 C1b（D398）：超冲收位（`moveCatcher` 末尾，官方 `Catcher.Update()` 的越界吸附，`Catcher.cs:360-364`）调的
   * `setHyperDashState(1,-1,t)` 是清除，**不是判定**，不进判定栈，没有快照可撤销。判定栈 `undo()` 只能把超级冲刺字段回退到
   * "某次判定之前"的快照；若被撤销的判定是收位之后才判的（例：S 在 1000 开始冲刺、1003 收位、N 在 1010 判定），它的快照是
   * "已清除"，回退出来的就是清除态，而 `seekTo(1001)` 应得冲刺中（段 C1 探针：直播 1001 为 {x 286，冲刺中}，基线 seek 后为
   * {x 286，未冲刺}，再 advance(1002) 得 x=286.5，直播是 316）。所以超级冲刺字段（`hyperDashModifier`/`Direction`/
   * `TargetPosition`、守卫 `lastHyperDashStartMsState`、过渡起点与分数）不再依赖 `undo()`：`resyncCatcherPosition(F0)`
   * 从头重放判定历史（已判定物件按 `catchAtMs`）、按键历史与帧边界，重放里的越界吸附就是 `moveSegment` 的收位（它同样清除，
   * 并记下与 `setHyperDashState` 相同的过渡起点），重放结束时把这些字段一并写回真实字段。判定栈 `undo()` 里的同名字段回退
   * 仍在，但紧接着被这次写回覆盖。
   */
  seekTo(targetMs: number): number {
    // 26b-fix 号：被动掉血回退改用 `healthProcessor.popDrainLogAbove()` +
    // `mergeRevertSteps()` 精确重放——同 `OsuRuleset.seekTo` 同款设计,见两者头注释与
    // `judgementStack.ts` `mergeRevertSteps` 头注释。修 opus 核实 S2c：旧实现只在回退区间两端
    // 做一次 `updateDrain(reference, target)`,一次跨 noDrain 边界的大跳变不等于逐步积分的
    // 逆运算。
    const popped = this.judgementStack.popAbove(targetMs)
    const drainPopped = this.healthProcessor.popDrainLogAbove(targetMs)
    for (const step of mergeRevertSteps(popped, drainPopped)) {
      if (step.kind === 'drain') {
        this.healthProcessor.restoreHealthAbsolute(step.entry.healthBefore)
        continue
      }
      const entry = step.entry
      this.scoreProcessor.revertResult(entry.result)
      this.healthProcessor.revertResult(entry.result)
      entry.undo()
    }
    // 26c 号票：截断键改 `deliveredAtMs`（投递键），不再用原始 `timeMs`——见 `moveInputLog`
    // 字段头注释"旁路输入日志与判定栈用的时间键不一致"一条。
    this.moveInputLog = this.moveInputLog.filter((entry) => entry.deliveredAtMs <= targetMs)
    // 见方法头注释：日志为空表示"这次 seek 落到了第一次真实 updateDrain 之前"，退回
    // `drainStartTimeMs`（不是 `targetMs` 自己）——修 opus 核实"emptylog"一条，与
    // `OsuRuleset.seekTo` 同款修法。
    const drainReferenceTimeMs = Math.min(this.healthProcessor.getLastDrainLogAtMs() ?? this.drainStartTimeMs, targetMs)
    // 19i 段 B（裁定 2）：帧日志截断到 F0，不是 targetMs。(F0, targetMs] 由下面的分步尾巴重新 `advance()` 生成，并照常记入。
    this.frameTimesMs = this.frameTimesMs.filter((t) => t <= drainReferenceTimeMs)
    this.resyncCatcherPosition(drainReferenceTimeMs)
    this.lastTrackTimeMs = drainReferenceTimeMs
    // (F0, targetMs] 里还没被重放进按键布尔量的历史——分步循环推进到某一步时,先把这一步之前
    // 投递的按键事件应用上,再调用 `advance()`,复刻"applyInput 总是先于下一次 advance() 生效"
    // 这条现场直播的天然顺序（`moveInputLog` 字段注释）。
    // 19i 段 B：尾巴步长保持 1000/60。实测把它换成直播的帧时刻后，26e drainbound、26e mec2、26d emptylog 三条既有
    // seek 契约的 health 改变，所以不换。尾巴的每一步 `advance()` 照常记进 `frameTimesMs`：它们就是 (F0, targetMs] 的
    // 实际路径，之后的 seek 要按这条路径重放（裁定 2）。
    const pendingMoves = this.moveInputLog.filter((entry) => entry.deliveredAtMs > drainReferenceTimeMs)
    let moveIdx = 0
    const SIXTY_FRAME_TIME_MS = 1000 / 60
    let cur = drainReferenceTimeMs
    do {
      cur = Math.min(cur + SIXTY_FRAME_TIME_MS, targetMs)
      while (moveIdx < pendingMoves.length && pendingMoves[moveIdx]!.deliveredAtMs <= cur) {
        const entry = pendingMoves[moveIdx]!
        if (entry.action === 'position') {
          this.glide = entry.glide ?? null
          this.setCatcherPosition(entry.x!)
        } else if (entry.action === 'moveLeft') this.moveLeftPressed = entry.pressed
        else if (entry.action === 'moveRight') this.moveRightPressed = entry.pressed
        else this.dashPressed = entry.pressed
        moveIdx++
      }
      this.advance(cur)
    } while (cur < targetMs)
    return popped.length
  }

  /**
   * 26b 号票：从 `moveInputLog`（移动/冲刺按键历史）+ 已经判定过的物件（`o.judged && o.time <=
   * targetMs`，此刻已经被判定栈回退到"从零只播放到 targetMs"应有的状态——`o.result` 决定的
   * hyperdash 转移是否发生，与 `judge()` 里的 `canCatch` 分支完全对应）重新推导
   * `catcherXState`/`moveLeftPressed`/`moveRightPressed`/`dashPressed`。
   *
   * **为什么不是"直接读官方 `CatchFramedReplayInputHandler` 的插值位置"**：官方回放帧本身携带
   * 连续的绝对 `CatcherX` 采样（`Interpolation.ValueAt(CurrentTime, StartFrame.Position,
   * EndFrame.Position, ...)`——`git show pinned-b11b274d:osu.Game.Rulesets.Catch/Replays/
   * CatchFramedReplayInputHandler.cs` 已核实），本仓库的回放帧是离散的按键 press/release
   * （`src/modes/catch/input.ts` 头注释"输入自挂",`CatchInputEvent` 形状），不携带位置——这是
   * 架构差异，不是本票引入的缺口（写进了报告"最不确定的两处"）。249 起 Autoplay 的帧是官方式的位置帧
   * （`CatchPositionEvent.glideTo`，两帧之间线性插值，`glide` 字段），本方法同样重放它们（`moveSegment` 的 `glide` 分支）。本方法用"重放同一套物理模型
   * （`moveCatcherSegment`）+ 已知的历史判定结果（不重新判定）"做等价替代：对**现场直播**
   * （非回放）产生的按键历史，这个替代是**精确**的（同一套确定性物理，同样的时间切片不影响
   * 线性积分的结果）；对**真实录制的回放**，由于原始录制帧率/网络抖动导致的按键时刻本身就已经
   * 被记录进 `moveInputLog`（`patch.ts` 的录制补丁在真实 `applyInput` 调用点记录，时刻就是当时
   * 的真实谱面时间），重放同样精确。
   *
   * 成本：O(按键事件数 + 已判定的 fruit/droplet 数)——都不随 `targetMs` 在整曲里的绝对位置单独
   * 变化的"归档式从零重放判定/计分",而是与 `TaikoRuleset.recomputeSwellProgress`/
   * `ManiaRuleset.recomputeHoldingState`（同一 26 号票已经确立的先例）同一复杂度量级：只重放
   * 物理与已知结果，不重新调用 `scoreProcessor`/`healthProcessor`。
   *
   * 19i 段 C1b（D398/D399）：本方法同时重建超级冲刺的全部字段（`hyperDashModifier`/`Direction`/`TargetPosition`、守卫
   * `lastHyperDashStartMsState`、过渡起点与分数），并写回真实字段（见 `seekTo()` 头注释）。重放的判定与收位和直播一样
   * 逐段发生：每个已判定物件（含 tinyDroplet、banana）都是分段点，香蕉判定与 fruit/droplet 一样清除冲刺（官方
   * `Catcher.cs:258`，香蕉无目标），tinyDroplet 只分段（官方 `:241`）。
   */
  private resyncCatcherPosition(targetMs: number): void {
    type TimelineEvent =
      | { readonly timeMs: number; readonly kind: 'move'; readonly action: CatchAction; readonly pressed: boolean }
      | { readonly timeMs: number; readonly kind: 'position'; readonly x: number; readonly glide: CatchGlide | null }
      | { readonly timeMs: number; readonly kind: 'catch'; readonly object: CatchObjectState }
      | { readonly timeMs: number; readonly kind: 'frame' }

    const events: TimelineEvent[] = []
    // 26c 号票：这里的 `timeMs` 是重放排序/物理积分用的时间轴坐标，取 `entry.deliveredAtMs`
    // （投递键）而不是 `entry.timeMs`（原始修正时间戳）——两者在没有回溯/乱序输入时恒等，
    // 差异场景见 `moveInputLog` 字段头注释"旁路输入日志与判定栈用的时间键不一致"一条。
    for (const entry of this.moveInputLog) {
      if (entry.action === 'position') events.push({ timeMs: entry.deliveredAtMs, kind: 'position', x: entry.x!, glide: entry.glide ?? null })
      else events.push({ timeMs: entry.deliveredAtMs, kind: 'move', action: entry.action, pressed: entry.pressed })
    }
    // 19i 段 B：直播每一帧都积分一次接盘（float 每帧舍入），重放的分段点也要包括这些帧边界，否则按住一个键时
    // 整段只舍入一次，与直播差几个 float ulp（seekProperty 的网格对齐 M 就会暴露）。
    for (const t of this.frameTimesMs) if (t <= targetMs) events.push({ timeMs: t, kind: 'frame' })
    // 27-2 第二阶段 c（根因 C，裁定 1）：排序键用 `o.catchAtMs`——`advance()` 把接盘积分推进到这个分段点之后才判定，
    // "接住"发生在这个时刻的接盘位置。原来用 `o.judgedAtMs`（帧末），接盘在帧末之前已经按分段点积分过，
    // 两条路径的超冲转移因此不在同一时刻（seekProperty 种子 4018 第 33 步）。
    // `o.judged` 恒说明 `o.judgedAtMs<=targetMs`（`seekTo()` 已经用 `judgementStack.popAbove` 撤销了 judgedAtMs>targetMs 的条目），
    // 而 `catchAtMs<=judgedAtMs`（分段点不晚于帧末，即 `trackTimeMs`；334 号票起 `judgedAtMs` 就是它），所以这里的 `break` 不会漏掉已判定的物件。
    for (const o of this.objects) {
      if (!o.judged) continue
      // 19i 段 C1b（D398/D399）：每个已判定物件都是直播里的一个分段点（`advance()` 循环对每个到期物件先把接盘积分推进到
      // `catchAtMs`，再判定），tinyDroplet 与 banana 也不例外。只有 fruit/droplet/banana 改动冲刺状态，见下方循环。
      events.push({ timeMs: o.catchAtMs!, kind: 'catch', object: o })
    }
    events.sort((a, b) => a.timeMs - b.timeMs)

    this.catcherXState = PLAYFIELD_WIDTH / 2
    this.catcherVisualDirectionState = 1
    this.moveLeftPressed = false
    this.moveRightPressed = false
    this.dashPressed = false
    this.glide = null
    let hyperDashModifier = 1
    let hyperDashDirection = 0
    let hyperDashTargetPosition = -1
    // 19i 段 C1（D395）：守卫的重放副本，与直播的 `lastHyperDashStartMsState` 同一条规则（官方 `Catcher.cs:247`）。
    // 键取 `o.judgedAtMs`——直播里 `judge()` 用的就是 `trackTimeMs`，它等于 `judgedAtMs`（见 `judge()` 头注释）。
    let lastHyperDashStartMs = null as number | null
    // 19i 段 C1b（D398）：过渡起点与起点分数的重放副本，与直播 `hyperDashTransitionStartMsState`/`...FractionState` 同一套规则
    // （只在 `HyperDashing` 状态改变时记录，见 `setHyperDash` 里的同一段注释）。从 0 起重放整段历史，起点取 null/0。
    let hyperDashTransitionStartMs = null as number | null
    let hyperDashTransitionStartFraction = 0
    // 起点取 0 与"第一个事件时刻"里更早的一个——此刻按下状态恒为 false（`direction=0`），
    // `moveSegment` 是 no-op，起点具体取多早不影响结果，只需要保证不晚于第一个要重放的事件。
    let lastTimeMs = Math.min(0, events[0]?.timeMs ?? 0, targetMs)

    const setHyperDash = (modifier: number, targetPosition: number, atMs: number): void => {
      const wasHyperDashing = hyperDashModifier !== 1
      if (modifier <= 1 || this.catcherXState === targetPosition) {
        hyperDashModifier = 1
        hyperDashDirection = 0
        hyperDashTargetPosition = -1
        lastHyperDashStartMs = null
      } else {
        hyperDashModifier = modifier
        // 19i 段 B：官方 `Catcher.cs:302` `Math.Sign(targetPosition - X)`，float 减。
        hyperDashDirection = Math.sign(Math.fround(targetPosition - this.catcherXState))
        hyperDashTargetPosition = targetPosition
        lastHyperDashStartMs = atMs
      }
      // 19i 段 C1b（D398）：与 `setHyperDashState()` 同一条过渡规则（官方 `Catcher.cs:333-335`）：只在 `HyperDashing` 状态真的
      // 改变时，用旧的起点/目标/起始时刻算出切换这一刻的分数作为新起点，再记下 `atMs`。
      const isHyperDashingNow = hyperDashModifier !== 1
      if (isHyperDashingNow !== wasHyperDashing) {
        const previousTargetFraction = wasHyperDashing ? 1 : 0
        hyperDashTransitionStartFraction =
          hyperDashTransitionStartMs === null
            ? 0
            : hyperDashFractionAt(hyperDashTransitionStartFraction, previousTargetFraction, hyperDashTransitionStartMs, atMs)
        hyperDashTransitionStartMs = atMs
      }
    }

    // `endMs`：这一段的终点时刻。越界收位（`Catcher.cs:360-364`）发生在段末，记下的时刻与直播 `moveCatcher(dt, trackTimeMs)` 的
    // `trackTimeMs` 一致（那是段的终点）。
    const moveSegment = (dtMs: number, endMs: number): void => {
      if (dtMs <= 0) return
      if (this.glide) {
        // 249：位置由回放帧之间的线性滑动给出，不积分按键（与 `moveCatcher()` 同一条）。
        this.setCatcherPosition(glideXAt(this.glide, endMs))
      } else {
        const direction = (this.moveRightPressed ? 1 : 0) - (this.moveLeftPressed ? 1 : 0)
        const speed = (this.dashPressed ? BASE_DASH_SPEED : BASE_WALK_SPEED) * hyperDashModifier
        const previousCatcherX = this.catcherXState
        // 19i 段 B：与 `moveCatcher()` 同一条舍入（官方 `CatcherArea.cs:88-91`，见 `moveCatcher` 的注释）。
        this.catcherXState = Math.fround(clampCatcherX(this.catcherXState + speed * direction * dtMs))
        // 39c 修复轮 6：与 `moveCatcher()` 同一条规则重放朝向——见 `catcherVisualDirectionState`
        // 字段头注释。这是重建 `catcherXState` 的同一套物理重放，朝向与它同一类连续物理量，一起重建。
        if (this.catcherXState > previousCatcherX) this.catcherVisualDirectionState = 1
        else if (this.catcherXState < previousCatcherX) this.catcherVisualDirectionState = -1
      }
      if (
        (hyperDashDirection > 0 && hyperDashTargetPosition < this.catcherXState) ||
        (hyperDashDirection < 0 && hyperDashTargetPosition > this.catcherXState)
      ) {
        this.catcherXState = hyperDashTargetPosition
        setHyperDash(1, -1, endMs)
      }
    }

    for (const event of events) {
      if (event.timeMs > targetMs) break
      moveSegment(event.timeMs - lastTimeMs, event.timeMs)
      lastTimeMs = event.timeMs
      if (event.kind === 'position') {
        this.glide = event.glide
        this.setCatcherPosition(event.x)
      } else if (event.kind === 'move') {
        if (event.action === 'moveLeft') this.moveLeftPressed = event.pressed
        else if (event.action === 'moveRight') this.moveRightPressed = event.pressed
        else this.dashPressed = event.pressed
      } else if (event.kind === 'catch') {
        const o = event.object
        // 19i 段 C1b（D398）：tinyDroplet 只是分段点，不改超级冲刺（官方 `Catcher.cs:241` 提前返回）。它的分段点照常重放：
        // 直播在它的 `catchAtMs` 把接盘积分推进到那一刻（`advance()` 循环），越界吸附的时刻取决于这些分段点。
        if (o.kind === 'tinyDroplet') continue
        // `judge()` 只有两种结果：命中时 `o.maxResult` 本身，漏接时 `defaultMinResultFor(o.maxResult)`
        // （必然是不同的值——fruit/droplet 的 `maxResult` 是 `Great`/`LargeTickHit`，其 `MinResult`
        // 分别是 `Miss`/`LargeTickMiss`）——直接比较即可还原当时的 `canCatch`，不需要重新判定。
        const canCatch = o.result === o.maxResult
        // 19i 段 C1（D395）：守卫与直播 `judge()` 同一条规则（官方 `Catcher.cs:247`）。同一帧（`judgedAtMs`）里已经开始过
        // 冲刺的，后判的这一个不开始、也不清除。
        if (lastHyperDashStartMs !== o.judgedAtMs) {
          if (canCatch && o.hyperDashTarget) {
            const timeDifference = o.hyperDashTarget.time - o.time
            // 19i 段 B：官方 `Catcher.cs:252` `double positionDifference = target.EffectiveX - X`：float 减，结果再提升成 double。
            const positionDifference = Math.fround(o.hyperDashTarget.x - this.catcherXState)
            const velocity = positionDifference / Math.max(1.0, timeDifference - 1000 / 60)
            setHyperDash(Math.abs(velocity) / BASE_DASH_SPEED, o.hyperDashTarget.x, o.judgedAtMs!)
          } else {
            // 香蕉没有目标（官方 `CatchBeatmapProcessor.cs:214-216`），接住或漏接都清除（官方 `Catcher.cs:258`，19i 段 C1b D399）。
            setHyperDash(1, -1, o.judgedAtMs!)
          }
        }
      }
    }
    moveSegment(targetMs - lastTimeMs, targetMs)
    // 19i 段 C1b（D398）：写回真实字段。这些字段在 `seekTo()` 之后要与直播在 F0 时的值一致（见 `seekTo()` 头注释）。
    this.hyperDashModifier = hyperDashModifier
    this.hyperDashDirection = hyperDashDirection
    this.hyperDashTargetPosition = hyperDashTargetPosition
    this.lastHyperDashStartMsState = lastHyperDashStartMs
    this.hyperDashTransitionStartMsState = hyperDashTransitionStartMs
    this.hyperDashTransitionStartFractionState = hyperDashTransitionStartFraction
  }

  setGameplayRate(rate: number): void {
    this.externalGameplayRate = rate
  }

  getGameplayRate(): number {
    return this.externalGameplayRate
  }

  /** 渲染器只读消费。 */
  get objectStates(): readonly CatchObjectState[] {
    return this.objects
  }

  /** 22h-2：当前连击（`ScoreProcessor.Combo`），无分配。FL 的尺寸缩放读它；`getScoreState()` 每次返回新对象，不能每帧调用。 */
  get currentCombo(): number {
    return this.scoreProcessor.combo
  }

  get catcherX(): number {
    return this.catcherXState
  }

  /** 22g：Relax 开着——接盘由鼠标位置控制，键盘不起作用。`input.ts` 与渲染器的鼠标换算读它。 */
  get relaxMouse(): boolean {
    return this.relaxMouseControl
  }

  /** #158：Rotten Fruits 开着。渲染器读它：不放盘、不出打击发光（`CatchModRottenFruits.cs:42-53`），物件换色与判定后的弹出动画（`:76-101`），接住时的 Fail 残影（`:65-68`）。 */
  get rottenFruits(): boolean {
    return this.rottenFruitsOn
  }

  /** 39c 修复轮 6：渲染层消费——见 `catcherVisualDirectionState` 字段头注释。 */
  get catcherVisualDirection(): 1 | -1 {
    return this.catcherVisualDirectionState
  }

  get isHyperDashing(): boolean {
    return this.hyperDashModifier !== 1
  }

  /** 19b 号票：官方 `Catcher.Dashing`（`CatcherArea.cs` 的 `OnPressed`/`OnReleased` 对
   *  `CatchAction.Dash` 分支直接写入）——Dash 键原始按下状态，独立于 hyperdash 自动冲刺。
   *  渲染层（`CatchPlayfieldRenderer.ts` 的残影生成时机）消费。`dashPressed` 字段本身已经存在
   *  （由 `applyInput`/`seekTo` 的 `resyncCatcherPosition` 正确维护，含回退），这里只是新增一个
   *  只读 getter 暴露出去。 */
  get dashing(): boolean {
    return this.dashPressed
  }

  /** 39c 修复轮 6：渲染层消费——见 `hyperDashTransitionStartMsState` 字段头注释。 */
  get hyperDashTransitionStartMs(): number | null {
    return this.hyperDashTransitionStartMsState
  }

  /** 39c 修复轮 7：渲染层消费——见 `hyperDashTransitionStartFractionState` 字段头注释。 */
  get hyperDashTransitionStartFraction(): number {
    return this.hyperDashTransitionStartFractionState
  }

  /** 39c 修复轮 7c/7d：**测试专用只读钩子**，供测试在已知游戏时刻（seek/暂停之后）读出
   *  `advance()` 最近一次收到的 `trackTimeMs`，算出这一刻的预期渲染色/预期状态——**不是拿它去
   *  验证时钟本身**（时钟正确性有 `AudioClock`/24d 道自己的判定）。`grep -rn currentTrackTimeMs
   *  src/` 之外唯一的产品代码命中是 `gameplaySeek.ts`/`Gameplay.svelte` 里一个同名但无关的
   *  `RequestSeekDeps` 字段（`performSeek()` 的入参），本 getter 自己零产品调用点，只读
   *  `this.lastTrackTimeMs`（已有字段，不新增任何写入路径），不改变任何产品行为。
   *
   *  与 `hyperDashTransitionStartMs` 同一个时钟源——都来自 `Gameplay.svelte` 每帧传入
   *  `advance()` 的 `nowMs`，暂停后随 `advance()` 停调一起冻结。**不要**用测试侧独立重建的
   *  `window.__owCurrentTrackTimeMs()`（`tests/helpers/trackTime.ts`，纯 AudioContext 时间戳
   *  外推、不知道游戏暂停这件事，见该文件头注释历史踩坑）替代这个值去配 `hyperDashTransitionStartMs`
   *  算 elapsed——两个时钟没有互相校准过，混用会算出不存在的时间差（服务器实测：暂停后
   *  `__owCurrentTrackTimeMs()` 与这里的真实冻结值能差出几十 ms，足以让 `hyperDashFractionAt`
   *  算出的渐变进度整段偏离实际画面）。 */
  get currentTrackTimeMs(): number | null {
    return this.lastTrackTimeMs
  }

  /** 39c 修复轮 2：见 `catcherState` 字段头注释。 */
  get catcherAnimationState(): CatcherAnimationState {
    return this.catcherState
  }

  /** 39c 修复轮 2：接盘贴图原生尺寸换算需要 CS 本身（`catcherScale(circleSize)`），不能从
   *  `catchWidthHalfForRender` 反推——那是判定用的可捕获宽度，与贴图显示尺寸是官方两条独立的公式
   *  （`Catcher.CalculateCatchWidth` vs `Catcher.calculateScale`），只是恰好共享同一个 CS 输入。 */
  get circleSizeForRender(): number {
    return this.circleSize
  }

  /** 19h-a：渲染层消费——下落模型（T / P / L），见 `catchFall.ts`。`loadBeatmap` 之前是 AR 5 的初值。 */
  get fallModelForRender(): CatchFallModel {
    return this.fall
  }

  get catchWidthHalfForRender(): number {
    return this.catchWidthHalf
  }

  /** 19 号票验收条第 3 条："命中事件与命中窗口恒为空"——这是面向"命中误差条/UR"这类时间类
   *  消费方的语义化空值，硬编码返回 `[]`，与 `scoreProcessor.hitEvents` 内部数组是否为空无关
   *  （26 号票之后，后者为了让 `revertResult()` 能工作而不再恒为空，见 `loadBeatmap` 头注释）。
   *  不需要调用方反过来认识"catch 没有时间窗口"这件事。 */
  get hitEvents(): readonly [] {
    return []
  }

  get hitWindowsMs(): Record<string, never> {
    return {}
  }

  /** 官方 `CatcherArea.SetCatcherPosition`（`CatcherArea.cs:122-133`）：夹到 [0, 512]，位置变了才改写朝向。float 舍入同 `moveCatcher`。 */
  private setCatcherPosition(x: number): void {
    const previous = this.catcherXState
    this.catcherXState = Math.fround(clampCatcherX(x))
    if (this.catcherXState > previous) this.catcherVisualDirectionState = 1
    else if (this.catcherXState < previous) this.catcherVisualDirectionState = -1
  }

  private moveCatcher(dtMs: number, trackTimeMs: number): void {
    if (this.glide) {
      // 249：官方 `CatcherArea.cs:88-91` `replayState?.CatcherX ?? Catcher.X + Speed * dir * dt`——回放给了位置就用它，不积分按键。
      // 位置照 `SetCatcherPosition` 夹取并更新朝向；下面的超级冲刺越界收位照旧（官方 `Catcher.Update` 在 `CatcherArea.Update` 之后）。
      this.setCatcherPosition(glideXAt(this.glide, trackTimeMs))
      this.snapToHyperDashTarget(trackTimeMs)
      return
    }
    const direction = (this.moveRightPressed ? 1 : 0) - (this.moveLeftPressed ? 1 : 0)
    const speed = (this.dashPressed ? BASE_DASH_SPEED : BASE_WALK_SPEED) * this.hyperDashModifier
    const previousCatcherX = this.catcherXState
    // 19i 段 B：官方 `CatcherArea.cs:88-91` 是 `SetCatcherPosition((float)(Catcher.X + Catcher.Speed * currentDirection
    // * Clock.ElapsedFrameTime))`：`X` 是 float 字段，`Speed`（含 hyperDashModifier）与 `ElapsedFrameTime` 是 double，
    // 整个和在 double 上算完，再转 float 写回 X。夹取（`CatcherArea.cs:122-133`，`Math.Clamp` 在 float 上）与
    // 舍入的先后无关：0 与 512 都是精确的 float，夹到 [0, 512] 之后再舍入仍是原值。
    this.catcherXState = Math.fround(clampCatcherX(this.catcherXState + speed * direction * dtMs))
    // 39c 修复轮 6：官方 `CatcherArea.SetCatcherPosition`——只在这一步真的发生了位移时才改写朝向，
    // 位移为 0（贴边界/没按键）保持上一次的朝向不变（见 `catcherVisualDirectionState` 字段头注释）。
    // 只比较这一步"正常移动"前后的位置，不含下面 hyperdash 越界吸附那次修正——官方那次修正直接
    // 改 `Catcher.X`，不经过 `SetCatcherPosition`，不影响 `VisualDirection`。
    if (this.catcherXState > previousCatcherX) this.catcherVisualDirectionState = 1
    else if (this.catcherXState < previousCatcherX) this.catcherVisualDirectionState = -1

    this.snapToHyperDashTarget(trackTimeMs)
  }

  /** `Catcher.Update()` 的越界收位修正：一旦这一帧的移动跨过了 hyperdash 目标位置，直接吸附到
   *  目标并结束 hyperdash——不吸附的话，接盘会在到达目标后继续按 hyperdash 速度一路冲出目标。 */
  private snapToHyperDashTarget(trackTimeMs: number): void {
    if (
      (this.hyperDashDirection > 0 && this.hyperDashTargetPosition < this.catcherXState) ||
      (this.hyperDashDirection < 0 && this.hyperDashTargetPosition > this.catcherXState)
    ) {
      this.catcherXState = this.hyperDashTargetPosition
      this.setHyperDashState(1, -1, trackTimeMs)
    }
  }

  private setHyperDashState(modifier = 1, targetPosition = -1, atMs = this.lastTrackTimeMs ?? 0): void {
    const wasHyperDashing = this.hyperDashModifier !== 1
    if (modifier <= 1 || this.catcherXState === targetPosition) {
      this.hyperDashModifier = 1
      this.hyperDashDirection = 0
      this.hyperDashTargetPosition = -1
      // 19i 段 C1（D395）：官方 `Catcher.cs:297` `lastHyperDashStartTime = null`。
      this.lastHyperDashStartMsState = null
    } else {
      this.hyperDashModifier = modifier
      // 19i 段 B：官方 `Catcher.cs:302` `Math.Sign(targetPosition - X)`，float 减。
      this.hyperDashDirection = Math.sign(Math.fround(targetPosition - this.catcherXState))
      this.hyperDashTargetPosition = targetPosition
      // 19i 段 C1（D395）：官方 `Catcher.cs:308` `lastHyperDashStartTime = Time.Current`。
      this.lastHyperDashStartMsState = atMs
    }
    // 39c 修复轮 6：官方 `Catcher.cs:333-335` `runHyperDashStateTransition`——只在 `HyperDashing`
    // 状态真的发生改变的那一刻起播一次 180ms 渐变，不是每次调用 `setHyperDashState` 都重新起播
    // （同向的重复调用——例如连续接住多个都触发 hyperdash 的果实——不应该打断正在进行的渐变）。
    const isHyperDashingNow = this.hyperDashModifier !== 1
    if (isHyperDashingNow !== wasHyperDashing) {
      // 39c 修复轮 7：见 `hyperDashTransitionStartFractionState` 字段头注释——覆写起始时刻之前，
      // 先用**旧的**起点分数/目标分数/起始时刻，算出切换这一刻实际已经走到的分数，作为新一段的
      // 起点。`hyperDashTransitionStartMsState===null` 说明从未切换过、当前必然是静止的白色
      // （`wasHyperDashing` 那种情况下不可能为 true——`hyperDashModifier` 只有经过这个 if 分支才
      // 会变成非 1，`transitionStartMsState` 与它同一次写入），不需要经过 `hyperDashFractionAt`。
      const previousTargetFraction = wasHyperDashing ? 1 : 0
      this.hyperDashTransitionStartFractionState =
        this.hyperDashTransitionStartMsState === null
          ? 0
          : hyperDashFractionAt(this.hyperDashTransitionStartFractionState, previousTargetFraction, this.hyperDashTransitionStartMsState, atMs)
      this.hyperDashTransitionStartMsState = atMs
    }
  }

  private judge(o: CatchObjectState, trackTimeMs: number, catchAtMs: number): void {
    // 官方 `Catcher.cs:197-202` CanCatch：`X`、`halfCatchWidth`、`EffectiveX` 都是 float，比较在 float 上做。
    // 接盘位置 `catcherXState` 每一步都已舍入成 float（`moveCatcher` / `resyncCatcherPosition` 里的 fround，19i 段 B），
    // 所以这里的 `Math.fround(this.catcherXState)` 是恒等，保留它只为与官方逐运算的写法一致。
    // 物件 x 也可能是 double 算术的结果（convert.ts 的滑条、转盘偏移）；判定前统一按 float 舍入，否则边界上的物件会差一个 float ulp 而漏接（`CatchRuleset.test.mts` 的「可捕获宽度边界」）。
    const catcherX = Math.fround(this.catcherXState)
    const halfCatchWidth = Math.fround(this.catchWidthHalf)
    const objectX = Math.fround(o.x)
    const canCatch = objectX >= Math.fround(catcherX - halfCatchWidth) && objectX <= Math.fround(catcherX + halfCatchWidth)
    // #158：RF 的 `CheckPosition`（`CatchModRottenFruits.cs:59-73`）返回 `!caught`——接住给最低结果，躲开给最高结果。
    // 下面所有读结果的地方（连击、掉血、发声、接盘动画态、冲刺）都照取反之后的结果走，与官方同一个 `JudgementResult` 一致。
    const hit = this.rottenFruitsOn ? !canCatch : canCatch
    const result = hit ? o.maxResult : defaultMinResultFor(o.maxResult)

    o.judged = true
    o.result = result
    o.catcherXAtJudgement = catcherX
    this.judgedCount++

    const init: JudgementResultInit = {
      type: result,
      maxResult: o.maxResult,
      // catch 是纯位置判定，没有时间偏移概念供 UnstableRate/误差条消费——`hasHitWindows:false`
      // 已经让消费方不会读这个字段。**`judgedAtMs` 取 `trackTimeMs`（334 号票，与判定栈键同一个值），因此不能恒等于
      // `o.time`**：`judge()` 是 `advance(trackTimeMs)` 里"被动检测到物件到期"触发的（类头注释,
      // 26b 号票"共同根因"——被动判定的真实发生时刻是检测到它的那次 `advance()`，不是物件名义
      // 时刻）。`o.time` 与 `trackTimeMs` 的差距通常只有一帧的量级,但 `seekTo()` 的被动掉血回退
      // （`updateDrain`）依赖 `judgedAtMs` 精确等于当时的掉血进度标记（=那次 `advance()` 的
      // `trackTimeMs`,`advance()` 里 `applyPassiveDrain`/`lastTrackTimeMs` 更新与这里的判定循环
      // 共享同一个 `trackTimeMs`）——差一帧就会导致回退后的血量与"从零只播放到 M"对不上（`own.mts`
      // "catch drain" 复现，见本票报告）。
      timeOffsetMs: trackTimeMs - o.time,
      endTimeMs: o.time,
      // 官方 CatchHitObject.cs:184：HitWindows.Empty，MaximumJudgementOffset = 0（失败门取物件时刻）。
      maxJudgementOffsetMs: 0,
      // 被动阈值 0：catch 的判定只在 advance 到点时给出（DrawableCatchHitObject.cs:61-72，timeOffset >= 0 才 ApplyResult）。
      passiveThresholdMs: 0,
      gameplayRate: this.getGameplayRate(),
      position: { x: o.x, y: 0 },
      hitObject: o,
      hasHitWindows: false,
    }
    const judgementResult: JudgementResult = createJudgementResult(init)
    // 334 号票：`o.judgedAtMs` 与判定栈键（下方 push）取同一个检测时刻 `trackTimeMs`，不取 `judgedAtMsOf(judgementResult)`（= `o.time + (trackTimeMs - o.time)`，可能差 1 ulp）。
    o.judgedAtMs = trackTimeMs
    o.catchAtMs = catchAtMs
    // 固定顺序（对照官方 Player.cs，见 `src/scoring/scoreProcessor.ts` 头注释）：HealthProcessor
    // 先跑，ScoreProcessor 要读它写入的 failedAtJudgement。
    this.tagJudgement?.(judgementResult)
    this.healthProcessor.applyResult(judgementResult)
    this.scoreProcessor.applyResult(judgementResult)
    this.onJudgementCommitted?.(judgementProcessedTimeMs(judgementResult))
    // 19e 号票：`applyResult` 已把加连击之前的连击数写进 `judgementResult.comboAtJudgement`
    // （`scoreProcessor.ts:134`）——拷到物件状态上，供渲染器的打击发光读取（见字段头注释）。
    o.comboAtJudgement = judgementResult.comboAtJudgement
    // 28b 号票：接住时发声——`DrawableCatchHitObject` 没有覆写 `PlaySamples`，走基类
    // `DrawableHitObject.PlaySamples`（`:494/:612`，只在命中态播）,与 osu! 命中圈同一条路径。
    // `samples` 见 `CatchGameplayObject.samples` 头注释的范围缩减（JuiceStream 各节点共用同一份）。
    this.soundListener?.({ kind: 'judgement', result: judgementResult, samples: isHit(result) ? o.samples : [], position: Math.max(0, Math.min(1, o.x / 512)) })

    // 26 号票：冲刺（hyperdash）状态快照——`setHyperDashState()`（下方 `Catcher.OnNewResult` 分支）
    // 是直播路径上这三个字段唯一的写入点（seek 时由 `resyncCatcherPosition()` 整段写回，D398），回退前先把旧值闭包进 `undo()`。
    const previousModifier = this.hyperDashModifier
    const previousDirection = this.hyperDashDirection
    const previousTarget = this.hyperDashTargetPosition
    const previousHyperDashTransitionStartMs = this.hyperDashTransitionStartMsState
    const previousHyperDashTransitionStartFraction = this.hyperDashTransitionStartFractionState
    // 19i 段 C1（D395）：守卫字段的快照，与上面 hyperDash 字段同一组，闭包进 `undo()`。
    const previousLastHyperDashStartMs = this.lastHyperDashStartMsState
    // 39c 修复轮 2：接盘动画态快照——官方 `OnNewResult` 在改写 `CurrentState` **之前**先把旧值存进
    // `catchResult.CatcherAnimationState`（`Catcher.cs:196`），供 `OnRevertResult` 精确回退；
    // 这里镜像同一顺序，闭包进 `undo()`。
    const previousCatcherState = this.catcherState

    // 官方 `Catcher.OnNewResult`（`Catcher.cs:214-219`）：
    //   if (result.IsHit) CurrentState = hitObject.Kiai ? Kiai : Idle;
    //   else if (hitObject is not Banana) CurrentState = Fail;
    // （banana 的 miss——本仓恒不 miss，`defaultMinResultFor` 见下——即使发生也不会触发 Fail 态，
    // 与 Kiai/Idle 判断一样只在真正判定为"命中"时才可能切态，否则维持旧态不变。）
    if (isHit(result)) {
      this.catcherState = o.kiai ? 'kiai' : 'idle'
    } else if (o.kind !== 'banana') {
      this.catcherState = 'fail'
    }

    // `Catcher.OnNewResult`：tinyDroplet 恒不影响 hyperdash 状态（"droplet doesn't affect hyperdash
    // state" 官方注释原文特指 TinyDroplet，普通 droplet 会，官方 `Catcher.cs:241` 提前返回）。
    // banana 不开始冲刺（它没有 `hyperDashTarget`，官方 `CatchBeatmapProcessor.cs:214-216` 只给 fruit、非 tiny droplet 算目标），
    // 但每个香蕉判定，接住或漏接，都走到 `SetHyperDashState()` 清除冲刺（官方 `Catcher.cs:258`；`:212` 只对非 palpable
    // 物件提前返回，香蕉是 palpable 物件，`Objects/Banana.cs:17`）。19i 段 C1b（D399）：香蕉与 fruit/droplet 走同一支。
    //
    // 19i 段 C1（D395）：官方 `Catcher.cs:247` 守卫 `lastHyperDashStartTime != Time.Current`，包住「开始」与「清除」两支。
    // 同一帧（本次 `advance()` 的 `trackTimeMs`，即 `judgedAtMs`；`Time.Current` 在官方是同一次帧时钟读数）里已经有物件
    // 开始过冲刺，后判的这一个既不开始、也不清除。守卫为假时整段跳过，与官方一致。
    if (o.kind === 'fruit' || o.kind === 'droplet' || o.kind === 'banana') {
      if (this.lastHyperDashStartMsState !== trackTimeMs) {
        // 官方 `Catcher.cs:249` 读的是 `result.IsHit`；RF 下冲刺目标都已清空（见 `loadBeatmap`），这一支不会走到。
        if (hit && o.hyperDashTarget) {
          const timeDifference = o.hyperDashTarget.time - o.time
          // 19i 段 B：官方 `Catcher.cs:252` `double positionDifference = target.EffectiveX - X`：float 减，结果再提升成 double。
          const positionDifference = Math.fround(o.hyperDashTarget.x - this.catcherXState)
          const velocity = positionDifference / Math.max(1.0, timeDifference - 1000 / 60)
          this.setHyperDashState(Math.abs(velocity) / BASE_DASH_SPEED, o.hyperDashTarget.x, trackTimeMs)
        } else {
          this.setHyperDashState(1, -1, trackTimeMs)
        }
      }
    }

    // 334 号票：栈键取检测时刻 `trackTimeMs`，不取 `judgedAtMsOf(judgementResult)`（= `o.time + (trackTimeMs - o.time)`，浮点舍入后可能比 T 高 1 ulp；
    // 同一次 advance 里后判的整数时刻物件键恰为 T，按物件顺序入栈就倒序）。`o.judgedAtMs`（上面那一处）也取 `trackTimeMs`，与栈键逐位相同；渲染与回退的读取跟着它变（1 ulp 量级）。
    this.judgementStack.push({
      judgedAtMs: trackTimeMs,
      result: judgementResult,
      undo: () => {
        o.judged = false
        o.result = null
        o.judgedAtMs = null
        o.catchAtMs = null
        o.comboAtJudgement = null
        o.catcherXAtJudgement = null
        this.judgedCount--
        this.hyperDashModifier = previousModifier
        this.hyperDashDirection = previousDirection
        this.hyperDashTargetPosition = previousTarget
        this.hyperDashTransitionStartMsState = previousHyperDashTransitionStartMs
        this.hyperDashTransitionStartFractionState = previousHyperDashTransitionStartFraction
        // 19i 段 C1（D395）：守卫字段随判定栈复原（与上面 hyperDash 字段同一套机制，见 `seekTo()` 头注释）。
        this.lastHyperDashStartMsState = previousLastHyperDashStartMs
        this.catcherState = previousCatcherState
      },
    })
  }
}
