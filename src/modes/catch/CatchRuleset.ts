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
//   - Q12 判定回退栈（`03-catch.md` §2.3 提到的"逐物件判定回退"架构要求）不在本票的验收条列表
//     里（票面 5 条验收条无一提及回退/seek），样板 `OsuRuleset` 同样没有实现——`advance()`/
//     `applyInput` 都假设时间单调不减，向后 seek 时 `advance()` 会静默跳过移动积分（`dt<0` 保护），
//     不会产生错误状态，但也不会把已判定物件"倒放"回未判定。真正的 seek/回放支持留给后续票。
//   - Relax mod / Autoplay 观战场景的"外部连续坐标源"（`getCursorPosition`/
//     `setExternalCursorPosition`，`03-catch.md` §2.5）不在本票范围——`applyInput` 只认离散的
//     `moveLeft`/`moveRight`/`dash` 三个动作。
//   - `Catcher.OnNewResult` 里"同一帧内两个 hyperdash 判定互相打架"的特判（`lastHyperDashStartTime
//     !== Time.Current` 那个分支）未实现——本仓库的 `advance()` 是离散帧推进而不是逐物件事件
//     驱动，这个边缘情况（同一谱面时间点有两个物件同时判定）概率极低，未覆盖。
//   - ~~`NoFail` 等价否决（`addFailVeto(() => false)`）~~ **已于 21 号票移除**——那是曳光弹阶段
//     的占位，失败流程落地后血量归零必须真的失败。原注释保留于此说明为什么曾经有它：避免真实血量归零后
//     `ScoreProcessor.applyResultInternal` 因为 `failedAtJudgement` 提前 return 而卡分；真正的
//     失败流程属于 21 号票。
//   - break 期间跳过被动掉血用的是字面 `beatmap.breaks` 区间，不是官方 `DrainingHealthProcessor.
//     ApplyBeatmap` 里那个基于"break 前最后一个物件结束时间 ~ break 后第一个物件开始时间"展宽过的
//     `PeriodTracker`——两者数值上非常接近（后者只是把免掉血区间往两侧展宽到最近的物件边界），
//     本票用字面区间是已知的近似简化，不是逐字移植。

import type { Beatmap } from '../../beatmap/types.ts'
import { HitResult, defaultMinResultFor } from '../../scoring/hitResult.ts'
import { CatchScoreProcessor } from '../../scoring/scoreProcessor.ts'
import { CatchHealthProcessor } from '../../scoring/healthProcessor.ts'
import { createJudgementResult, type JudgementDescriptor, type JudgementResult, type JudgementResultInit } from '../../scoring/judgementResult.ts'
import type { ModeRuleset, ModeRulesetScoreState } from '../types.ts'
import { convertBeatmapToCatchObjects, type CatchGameplayObject } from './convert.ts'
import { BASE_WALK_SPEED, BASE_DASH_SPEED, PLAYFIELD_WIDTH, catchHalfWidth, clampCatcherX } from './geometry.ts'
import { arToPreemptMs } from '../../difficulty/difficultyRanges.ts'

export type CatchAction = 'moveLeft' | 'moveRight' | 'dash'

/** 一次离散按键输入：`applyInput` 只认这个形状——catch 是"输入自挂"模式（见 `input.ts` 头注释），
 *  这里保留 `applyInput` 只是为了满足 `ModeRuleset` 接缝契约、并让测试能不经过真实 DOM 直接驱动。 */
export interface CatchInputEvent {
  action: CatchAction
  pressed: boolean
  /** 这次按键实际发生的谱面时间——本票暂不消费（移动积分只读 `advance()` 传入的帧时间戳，
   *  不做"按键发生在两帧之间"的子步插值），保留字段只为让调用方不必为 catch 特判事件形状。 */
  timeMs: number
}

export interface CatchObjectState extends CatchGameplayObject {
  judged: boolean
  result: HitResult | null
}

export class CatchRuleset implements ModeRuleset {
  private objects: CatchObjectState[] = []
  private judgedCount = 0
  private circleSize = 5
  private catchWidthHalf = catchHalfWidth(5)
  private preemptMs = arToPreemptMs(5)

  private scoreProcessor = new CatchScoreProcessor()
  private healthProcessor = new CatchHealthProcessor(0, 0)
  private drainStartTimeMs = 0
  private gameplayEndTimeMs = 0
  private breaks: readonly { startTime: number; endTime: number }[] = []

  /** 23b 号票：`setGameplayRate` 推入的当前速率——catch 没有时间判定窗（`hasHitWindows` 恒
   *  false），永不生成 `hitEvents`（见类头注释），这个字段因此没有可观察效果，但接口要求四个模式
   *  都实现，为了不让 catch 悄悄停留在"硬编码 1"而保留（票面明确点名 catch 的 2 处）。catch 官方
   *  也没有注册 Adaptive Speed，不需要 `enableAdaptiveSpeed`。 */
  private externalGameplayRate = 1
  private catcherXState = PLAYFIELD_WIDTH / 2
  private moveLeftPressed = false
  private moveRightPressed = false
  private dashPressed = false
  private hyperDashModifier = 1
  private hyperDashDirection = 0
  private hyperDashTargetPosition = -1

  private lastTrackTimeMs: number | null = null

  loadBeatmap(beatmap: Beatmap): void {
    this.circleSize = beatmap.difficulty.circleSize
    this.catchWidthHalf = catchHalfWidth(this.circleSize)
    this.preemptMs = arToPreemptMs(beatmap.difficulty.approachRate)

    const { objects, legacyDrainObjects } = convertBeatmapToCatchObjects(beatmap)
    this.objects = objects.map((o) => ({ ...o, judged: false, result: null }))
    this.judgedCount = 0

    this.catcherXState = PLAYFIELD_WIDTH / 2
    this.moveLeftPressed = false
    this.moveRightPressed = false
    this.dashPressed = false
    this.hyperDashModifier = 1
    this.hyperDashDirection = 0
    this.hyperDashTargetPosition = -1
    this.lastTrackTimeMs = null

    const descriptors: JudgementDescriptor[] = this.objects.map((o) => ({
      maxResult: o.maxResult,
      hasHitWindows: false,
      endTimeMs: o.time,
      gameplayRate: 1,
    }))

    this.scoreProcessor = new CatchScoreProcessor()
    // catch 没有时间判定窗（纯位置判定）——恒不记录 hitEvents，让"命中事件恒为空"这条数据契约
    // 在源头就成立（19 号票验收条第 3 条），而不是靠调用方每次都记得过滤。本实例永远不调用
    // `revertResult`（见类头"有意的范围缩减"：不支持 seek），所以 `trackHitEvents=false` 触发的
    // "revertResult 必须抛错"分支不会被打到。
    this.scoreProcessor.trackHitEvents = false
    this.scoreProcessor.applyBeatmap(descriptors)

    this.drainStartTimeMs = this.objects.length > 0 ? this.objects[0]!.time : 0
    this.gameplayEndTimeMs = this.objects.length > 0 ? this.objects[this.objects.length - 1]!.time : this.drainStartTimeMs
    this.breaks = beatmap.breaks.map((b) => ({ startTime: b.startTime, endTime: b.endTime }))

    this.healthProcessor = new CatchHealthProcessor(this.drainStartTimeMs, 0)
    // NoFail 等价否决——见类头注释，与 `OsuRuleset` 同理。
    this.healthProcessor.applyBeatmap(descriptors, {
      hpSetting: beatmap.difficulty.hpDrainRate,
      breaks: beatmap.breaks.map((b) => ({ startTime: b.startTime, endTime: b.endTime })),
      topLevelObjects: legacyDrainObjects,
    })
  }

  /** 第一个物件需要完整的下落时间——不早于 `firstObjectTime - preemptMs` 开始播放。catch 的
   *  preempt 纯粹是视觉概念（判定不读它，位置判定不看"提前量"），复用 `arToPreemptMs` 是因为
   *  `DifficultyRange(AR,1800,1200,450)` 这条映射本就是全模式共享的单一来源，不是重新拍板。 */
  getRecommendedStartTimeMs(): number {
    const first = this.objects[0]
    if (!first) return 0
    return Math.min(0, first.time - this.preemptMs)
  }

  advance(trackTimeMs: number): void {
    if (this.lastTrackTimeMs === null) this.lastTrackTimeMs = trackTimeMs
    const dt = trackTimeMs - this.lastTrackTimeMs

    if (dt > 0) {
      this.moveCatcher(dt)
      this.applyPassiveDrain(this.lastTrackTimeMs, trackTimeMs)
    }
    this.lastTrackTimeMs = trackTimeMs

    // `objects` 按时间升序排好（`convertBeatmapToCatchObjects` 的产出契约），一旦遇到还没到时刻的
    // 物件后面全部也没到，`break` 是安全的（不是 `OsuRuleset.advance()` 那种"任意物件都可能提前
    // 自动 miss"的场景——catch 的判定只在物件到达接盘高度那一刻发生，不存在"跳过更早物件先判后面
    // 的"情况）。
    for (const o of this.objects) {
      if (o.judged) continue
      if (o.time > trackTimeMs) break
      this.judge(o)
    }
  }

  applyInput(input: CatchInputEvent): void {
    if (input.action === 'moveLeft') this.moveLeftPressed = input.pressed
    else if (input.action === 'moveRight') this.moveRightPressed = input.pressed
    else if (input.action === 'dash') this.dashPressed = input.pressed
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

  get catcherX(): number {
    return this.catcherXState
  }

  get isHyperDashing(): boolean {
    return this.hyperDashModifier !== 1
  }

  get catchWidthHalfForRender(): number {
    return this.catchWidthHalf
  }

  /** 19 号票验收条第 3 条："命中事件与命中窗口恒为空"——`scoreProcessor.trackHitEvents=false`
   *  已经让内部 `hitEvents` 数组恒为空数组，这里再显式暴露只读空值供未来的命中误差条组件消费，
   *  不需要它反过来认识 catch 没有时间窗口这件事。 */
  get hitEvents(): readonly [] {
    return []
  }

  get hitWindowsMs(): Record<string, never> {
    return {}
  }

  private moveCatcher(dtMs: number): void {
    const direction = (this.moveRightPressed ? 1 : 0) - (this.moveLeftPressed ? 1 : 0)
    const speed = (this.dashPressed ? BASE_DASH_SPEED : BASE_WALK_SPEED) * this.hyperDashModifier
    this.catcherXState = clampCatcherX(this.catcherXState + speed * direction * dtMs)

    // `Catcher.Update()` 的越界收位修正：一旦这一帧的移动跨过了 hyperdash 目标位置，直接吸附到
    // 目标并结束 hyperdash——不吸附的话，接盘会在到达目标后继续按 hyperdash 速度一路冲出目标。
    if (
      (this.hyperDashDirection > 0 && this.hyperDashTargetPosition < this.catcherXState) ||
      (this.hyperDashDirection < 0 && this.hyperDashTargetPosition > this.catcherXState)
    ) {
      this.catcherXState = this.hyperDashTargetPosition
      this.setHyperDashState(1, -1)
    }
  }

  private setHyperDashState(modifier = 1, targetPosition = -1): void {
    if (modifier <= 1 || this.catcherXState === targetPosition) {
      this.hyperDashModifier = 1
      this.hyperDashDirection = 0
      this.hyperDashTargetPosition = -1
    } else {
      this.hyperDashModifier = modifier
      this.hyperDashDirection = Math.sign(targetPosition - this.catcherXState)
      this.hyperDashTargetPosition = targetPosition
    }
  }

  /** `DrainingHealthProcessor.Update()`：`health -= drainRate * (clamp(cur) - clamp(last))`，
   *  两端都先夹到 `[drainStartTimeMs, gameplayEndTimeMs]`，落在字面 break 区间内的这一帧完全跳过
   *  （见类头"有意的范围缩减"最后一条——本票用字面区间近似官方展宽过的 PeriodTracker）。 */
  private applyPassiveDrain(lastTimeMs: number, currentTimeMs: number): void {
    if (this.isWithinAnyBreak(currentTimeMs)) return

    const clampToGameplay = (t: number): number => Math.min(this.gameplayEndTimeMs, Math.max(this.drainStartTimeMs, t))
    const last = clampToGameplay(lastTimeMs)
    const current = clampToGameplay(currentTimeMs)
    const drained = this.healthProcessor.drainRate * (current - last)
    this.healthProcessor.health = Math.min(1, Math.max(0, this.healthProcessor.health - drained))
  }

  private isWithinAnyBreak(t: number): boolean {
    for (const b of this.breaks) {
      if (t >= b.startTime && t <= b.endTime) return true
    }
    return false
  }

  private judge(o: CatchObjectState): void {
    const canCatch = o.x >= this.catcherXState - this.catchWidthHalf && o.x <= this.catcherXState + this.catchWidthHalf
    const result = canCatch ? o.maxResult : defaultMinResultFor(o.maxResult)

    o.judged = true
    o.result = result
    this.judgedCount++

    const init: JudgementResultInit = {
      type: result,
      maxResult: o.maxResult,
      // catch 是纯位置判定，没有时间偏移概念——恒 0，`hasHitWindows:false` 已经让消费方
      // （UnstableRate/误差条）不会读这个字段。
      timeOffsetMs: 0,
      endTimeMs: o.time,
      gameplayRate: this.getGameplayRate(),
      position: { x: o.x, y: 0 },
      hitObject: o,
      hasHitWindows: false,
    }
    const judgementResult: JudgementResult = createJudgementResult(init)
    // 固定顺序（对照官方 Player.cs，见 `src/scoring/scoreProcessor.ts` 头注释）：HealthProcessor
    // 先跑，ScoreProcessor 要读它写入的 failedAtJudgement。
    this.healthProcessor.applyResult(judgementResult)
    this.scoreProcessor.applyResult(judgementResult)

    // `Catcher.OnNewResult`：tinyDroplet 恒不影响 hyperdash 状态（"droplet doesn't affect hyperdash
    // state" 官方注释原文特指 TinyDroplet，普通 droplet 会）；banana 同样不参与（它从不携带
    // `hyperDashTarget`，`convert.ts` 的候选集只标记 fruit/droplet）。
    if (o.kind === 'fruit' || o.kind === 'droplet') {
      if (canCatch && o.hyperDashTarget) {
        const timeDifference = o.hyperDashTarget.time - o.time
        const positionDifference = o.hyperDashTarget.x - this.catcherXState
        const velocity = positionDifference / Math.max(1.0, timeDifference - 1000 / 60)
        this.setHyperDashState(Math.abs(velocity) / BASE_DASH_SPEED, o.hyperDashTarget.x)
      } else {
        this.setHyperDashState()
      }
    }
  }
}
