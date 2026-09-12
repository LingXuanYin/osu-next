// taiko 的判定核心：纯逻辑，不 import pixi/DOM——渲染是 `TaikoPlayfieldRenderer.ts` 的职责，
// 两者只通过 `objectStates` 这类只读快照打交道（镜像 `OsuRuleset.ts` 的既有分层）。
//
// 判定语义逐字对照官方三处源码（`git show pinned-b11b274d:<path>` 只读核对）：
//   - `osu.Game.Rulesets.Taiko/Objects/Drawables/DrawableHit.cs`（含内部类 `StrongNestedHit`）
//   - `osu.Game.Rulesets.Taiko/Objects/Drawables/DrawableDrumRollTick.cs`
//   - `osu.Game.Rulesets.Taiko/Objects/Drawables/DrawableSwell.cs`
// 与 `osu.Game.Rulesets.Taiko/Scoring/TaikoHitWindows.cs`（经 `hitWindows.ts` 单一来源）。
//
// **一处与 `.scratch/rebuild/drafts/02-taiko.md` 故事 1 的字面表述不同、但已直接核对官方源码
// 确认的行为**：`DrawableHit.CheckForResult` 里，`result = HitWindows.ResultFor(timeOffset)`
// 先按纯时间算出一个非 None 的结果，随后才检查 `validActionPressed`——为 false（敲错类型）时
// 调用 `ApplyMinResult()`，即**在命中窗口内敲错类型会被立即判 Miss（消耗这次判定），不是"不消耗、
// 可以再等下一个音符"**。草稿的措辞在这一点上与源码不完全一致，本实现以直接核对的源码为准
// （CLAUDE.md：票 > spec > 草稿；这条不属于任何票面裁定，按"直接核实的原始来源"处理）。
// 只有当按键发生在该物件命中窗口**之外**（`ResultFor` 返回 None）时才真的"什么都不发生，
// 等下一个音符"。
//
// 有意的范围缩减（未做的部分，供后续票或复核参考）：
//   - Q12 的判定回退栈（seek 时逐物件撤销/恢复）不在本票范围——16 号票的 `OsuRuleset` 本身也
//     没有这条能力（`Gameplay.svelte` 目前只会单向 `advance()`，不支持倒放），本模块与既有
//     基线保持一致，不是本票引入的新缺口。
//   - mod 系统未接入（Single Tap/Relax/Swap/Constant Speed/Random 等）——`swellMustAlternate`
//     字段留了一个供未来 Relax 消费的公开开关位，但没有 mod 面板接线它。
//   - 摇铃只对整个物件产出一条 `JudgementResult`（LargeBonus/IgnoreMiss），不对每个
//     `SwellTick` 单独产出结果——`healthProcessor.test.mts` 的 `TestSwellOnly`/`TestDrumRollOnly`
//     本身就是这样简化的（"简化成 N 个 tick + 1 个容器判定"），SwellTick 官方走 `IgnoreJudgement`
//     恒不影响分数/HP，只影响 `judgedHits` 计数的绝对值，不影响"是否等于 maxHits"这个相对判断，
//     两种计数口径在数值上等价。

import type { Beatmap } from '../../beatmap/types.ts'
import { convertTaikoBeatmap, type TaikoObjectDef, type TaikoHitType } from './convert.ts'
import { odToTaikoHitWindows, SECOND_HIT_WINDOW_MS, type TaikoHitWindowsMs } from './hitWindows.ts'
import { computeTaikoMaxPreemptMs } from './layout.ts'
import { HitResult, isHit } from '../../scoring/hitResult.ts'
import { TaikoScoreProcessor } from '../../scoring/scoreProcessor.ts'
import { TaikoHealthProcessor } from '../../scoring/healthProcessor.ts'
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

export type TaikoAction = 'centreLeft' | 'centreRight' | 'rimLeft' | 'rimRight'

export interface TaikoInputEvent {
  readonly type: 'press' | 'release'
  readonly action: TaikoAction
  readonly timeMs: number
}

function isCentreAction(action: TaikoAction): boolean {
  return action === 'centreLeft' || action === 'centreRight'
}

export interface TaikoHitState {
  readonly kind: 'hit'
  readonly index: number
  readonly time: number
  readonly hitType: TaikoHitType
  readonly isStrong: boolean
  readonly scrollPxPerMs: number
  judged: boolean
  result: HitResult | null
  /** 强击子判定是否已定型——非大音符恒为 true（没有第二击要等）。 */
  strongJudged: boolean
  strongResult: HitResult | null
  /** 第一次命中主音符时按下的那个键，松开前视为"仍持有"——`OnReleased` 语义。 */
  heldAction: TaikoAction | null
  /** 第一次命中的实际按键时刻（毫秒，谱面时间）——第二击的 30ms 窗口以此为基准。 */
  firstHitTimeMs: number | null
}

export interface TaikoDrumRollTickState {
  readonly time: number
  /** `DrumRollTick.HitWindow = TickSpacing / 2`。 */
  readonly hitWindowMs: number
  judged: boolean
  result: HitResult | null
}

export interface TaikoDrumRollState {
  readonly kind: 'drumroll'
  readonly index: number
  readonly time: number
  readonly endTime: number
  readonly isStrong: boolean
  readonly scrollPxPerMs: number
  readonly ticks: TaikoDrumRollTickState[]
  containerJudged: boolean
}

export interface TaikoSwellState {
  readonly kind: 'swell'
  readonly index: number
  readonly time: number
  readonly endTime: number
  readonly requiredHits: number
  readonly scrollPxPerMs: number
  hitsSoFar: number
  lastWasCentre: boolean | null
  judged: boolean
  result: HitResult | null
}

export type TaikoObjectState = TaikoHitState | TaikoDrumRollState | TaikoSwellState

function isFullyResolved(obj: TaikoObjectState): boolean {
  switch (obj.kind) {
    case 'hit':
      return obj.judged && obj.strongJudged
    case 'drumroll':
      return obj.containerJudged
    case 'swell':
      return obj.judged
  }
}

/** `TaikoHitWindows`/`HitWindows.ResultFor`：Great→Ok→Miss 由紧到松逐档尝试，都够不上则 None
 *  （taiko 没有 Meh 档，`IsHitResultAllowed` 只放行 Great/Ok/Miss）。 */
function resultFor(timeOffsetMs: number, windows: TaikoHitWindowsMs): HitResult {
  const t = Math.abs(timeOffsetMs)
  if (t <= windows.great) return HitResult.Great
  if (t <= windows.ok) return HitResult.Ok
  if (t <= windows.miss) return HitResult.Miss
  return HitResult.None
}

export class TaikoRuleset implements ModeRuleset {
  private objects: TaikoObjectState[] = []
  private windows: TaikoHitWindowsMs = odToTaikoHitWindows(5)
  private scoreProcessor = new TaikoScoreProcessor()
  private healthProcessor = new TaikoHealthProcessor()
  /** 供未来 Relax mod 消费的开关位（2.9 节）：本票没有 mod 接线，恒为 true。 */
  swellMustAlternate = true
  /** 23b 号票：`setGameplayRate` 推入的当前速率，见 `OsuRuleset.ts` 同名字段注释。 */
  private externalGameplayRate = 1
  private adaptiveSpeedState: AdaptiveSpeedState | null = null
  private lastAdvanceTimeMs: number | null = null
  /** 对应官方 `ModAdaptiveSpeed.precedingEndTimes`——只有 `taikoObjectKind:'normal'` 的普通音符
   *  参与（唯一 `hasHitWindows:true` 的判定来源，见 `buildDescriptors`），键是 `TaikoHitState`
   *  引用本身。 */
  private adaptivePrecedingEndTimes: Map<TaikoHitState, number> = new Map()

  loadBeatmap(beatmap: Beatmap): void {
    this.windows = odToTaikoHitWindows(beatmap.difficulty.overallDifficulty)
    const converted = convertTaikoBeatmap(beatmap)

    const objects: TaikoObjectState[] = []
    const descriptors: JudgementDescriptor[] = []
    let index = 0

    for (const def of converted.objects) {
      if (def.kind === 'hit') {
        objects.push({
          kind: 'hit',
          index: index++,
          time: def.time,
          hitType: def.hitType,
          isStrong: def.isStrong,
          scrollPxPerMs: def.scrollPxPerMs,
          judged: false,
          result: null,
          strongJudged: !def.isStrong,
          strongResult: null,
          heldAction: null,
          firstHitTimeMs: null,
        })
        descriptors.push({ maxResult: HitResult.Great, hasHitWindows: true, endTimeMs: def.time, gameplayRate: 1, taikoObjectKind: 'normal' })
        if (def.isStrong) {
          descriptors.push({
            maxResult: HitResult.LargeBonus,
            hasHitWindows: false,
            endTimeMs: def.time,
            gameplayRate: 1,
            taikoObjectKind: 'strong',
            taikoStrongParentIsDrumRollTick: false,
          })
        }
      } else if (def.kind === 'drumroll') {
        objects.push({
          kind: 'drumroll',
          index: index++,
          time: def.time,
          endTime: def.endTime,
          isStrong: def.isStrong,
          scrollPxPerMs: def.scrollPxPerMs,
          ticks: def.ticks.map((t) => ({ time: t.time, hitWindowMs: t.hitWindowMs, judged: false, result: null })),
          containerJudged: false,
        })
        for (const tick of def.ticks) {
          descriptors.push({ maxResult: HitResult.SmallBonus, hasHitWindows: false, endTimeMs: tick.time, gameplayRate: 1, taikoObjectKind: 'drumRollTick' })
          if (def.isStrong) {
            descriptors.push({
              maxResult: HitResult.LargeBonus,
              hasHitWindows: false,
              endTimeMs: tick.time,
              gameplayRate: 1,
              taikoObjectKind: 'strong',
              taikoStrongParentIsDrumRollTick: true,
            })
          }
        }
        descriptors.push({ maxResult: HitResult.IgnoreHit, hasHitWindows: false, endTimeMs: def.endTime, gameplayRate: 1, taikoObjectKind: 'ignore' })
      } else {
        objects.push({
          kind: 'swell',
          index: index++,
          time: def.time,
          endTime: def.endTime,
          requiredHits: def.requiredHits,
          scrollPxPerMs: def.scrollPxPerMs,
          hitsSoFar: 0,
          lastWasCentre: null,
          judged: false,
          result: null,
        })
        descriptors.push({ maxResult: HitResult.LargeBonus, hasHitWindows: false, endTimeMs: def.endTime, gameplayRate: 1, taikoObjectKind: 'swell' })
      }
    }

    this.objects = objects

    // Adaptive Speed：只有普通音符（`taikoObjectKind:'normal'`，唯一 `hasHitWindows:true` 来源）
    // 参与，对应官方 `getAllApplicableHitObjects` 的 `HitWindows != Empty` 过滤。
    const adaptiveApplicable = objects.filter((o): o is TaikoHitState => o.kind === 'hit')
    this.adaptivePrecedingEndTimes = computePrecedingEndTimes(adaptiveApplicable.map((o) => ({ hitObject: o, endTimeMs: o.time })))
    this.adaptiveSpeedState = null
    this.lastAdvanceTimeMs = null
    this.externalGameplayRate = 1

    this.scoreProcessor = new TaikoScoreProcessor()
    this.scoreProcessor.applyBeatmap(descriptors)

    this.healthProcessor = new TaikoHealthProcessor()
    // **与 `OsuRuleset.ts` 故意不同**：那边给 `addFailVeto` 恒返回 false 是因为
    // `DrainingHealthProcessor` 可能在歌曲中途任意一点触发失败，而没有真正的失败流程/结算页
    // （21 号票范围）时，若不否决，`ScoreProcessor.applyResultInternal` 会在 `failedAtJudgement`
    // 为真后对后续几百个物件提前 return、卡死分数展示。taiko 的 `AccumulatingHealthProcessor`
    // 恒在"最后一个物件判完的那一刻"才检查一次（`judgedHits===maxHits`），此时已经没有"后续物件"
    // 会被卡分——本票验收条件明确要求"只在最后检查失败"这条机制本身要成立，否决它会让
    // `hasFailed` 永远读不出真实结果，直接违反验收条件，所以这里不加否决。
    this.healthProcessor.applyBeatmapWithDifficulty(descriptors, beatmap.difficulty.hpDrainRate)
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

  /** 见 `OsuRuleset.feedAdaptiveSpeed` 同名方法注释——只有登记在 `adaptivePrecedingEndTimes`
   *  里的物件才参与，其余调用是 no-op。 */
  private feedAdaptiveSpeed(hitObject: TaikoHitState, endTimeMs: number, timeOffsetMs: number, result: HitResult): void {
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

  /** 纯逻辑层不知道真实画布宽高比（taiko 的预判提前量随宽高比变化，见 `layout.ts` 头注释），
   *  用 `MAXIMUM_ASPECT` 算出的安全上界保证起播时间足够早——渲染器用真实宽高比另算一份精确值
   *  摆放坐标，两者不需要相等。 */
  getRecommendedStartTimeMs(): number {
    const first = this.objects[0]
    if (!first) return 0
    return Math.min(0, first.time - computeTaikoMaxPreemptMs())
  }

  advance(trackTimeMs: number): void {
    if (this.adaptiveSpeedState) {
      const elapsedMs = this.lastAdvanceTimeMs === null ? 0 : trackTimeMs - this.lastAdvanceTimeMs
      this.adaptiveSpeedState = stepFrame(this.adaptiveSpeedState, elapsedMs)
    }
    this.lastAdvanceTimeMs = trackTimeMs

    for (const obj of this.objects) {
      if (obj.kind === 'hit') {
        if (!obj.judged) {
          const timeOffsetMs = trackTimeMs - obj.time
          // `HitWindows.CanBeHit`：taiko 的 `LowestSuccessfulHitResult` 是 Ok（Great/Ok/Miss 里
          // 第一个 IsHit===true 的，按枚举升序找），所以被动过期检查用 ok 窗口而不是 miss 窗口——
          // 结果恒为 Miss，两个窗口对 taiko（只有 Great/Ok/Miss 三档）殊途同归。
          if (timeOffsetMs > this.windows.ok) this.resolveHit(obj, HitResult.Miss, timeOffsetMs, null)
        } else if (obj.isStrong && !obj.strongJudged && obj.firstHitTimeMs !== null) {
          if (trackTimeMs - obj.firstHitTimeMs > SECOND_HIT_WINDOW_MS) this.resolveStrong(obj, false)
        }
      } else if (obj.kind === 'drumroll') {
        for (const tick of obj.ticks) {
          if (!tick.judged && trackTimeMs - tick.time > tick.hitWindowMs) this.resolveTick(obj, tick, false)
        }
        if (!obj.containerJudged && trackTimeMs > obj.endTime && obj.ticks.every((t) => t.judged)) {
          obj.containerJudged = true
          this.judge(HitResult.IgnoreHit, HitResult.IgnoreHit, 0, { taikoObjectKind: 'ignore', hasHitWindows: false })
        }
      } else {
        if (!obj.judged && trackTimeMs >= obj.endTime) this.finalizeSwell(obj, obj.hitsSoFar >= obj.requiredHits)
      }
    }
  }

  applyInput(input: TaikoInputEvent): void {
    if (input.type === 'release') {
      for (const obj of this.objects) {
        if (obj.kind === 'hit' && obj.heldAction === input.action) obj.heldAction = null
      }
      return
    }

    const { action, timeMs } = input
    const isCentre = isCentreAction(action)

    // 1) 大音符第二击：任何仍持有中、类型匹配、落在 30ms 窗口内的强击立刻升级。同一次按键
    //    只能触发一次升级——官方"同一帧内其余按键一律视为已处理"，这里用 return 达到同等效果。
    for (const obj of this.objects) {
      if (obj.kind !== 'hit' || !obj.isStrong || obj.strongJudged) continue
      if (obj.heldAction === null || obj.firstHitTimeMs === null) continue
      if (isCentre !== (obj.hitType === 'centre')) continue
      if (Math.abs(timeMs - obj.firstHitTimeMs) > SECOND_HIT_WINDOW_MS) continue
      this.resolveStrong(obj, true)
      return
    }

    // 2) 摇铃：当前时间落在某个未完成摇铃的持续区间内，交给它处理（任意合法键，交替校验）。
    for (const obj of this.objects) {
      if (obj.kind !== 'swell' || obj.judged) continue
      if (timeMs < obj.time || timeMs >= obj.endTime) continue
      this.handleSwellPress(obj, isCentre)
      return
    }

    // 3) 鼓卷 tick：任意按键都能命中（`DrawableDrumRollTick.OnPressed` 不检查类型），取最早一个
    //    仍未判定、落在其命中窗内的 tick。
    for (const obj of this.objects) {
      if (obj.kind !== 'drumroll' || obj.containerJudged) continue
      if (timeMs < obj.time - 1) continue
      const tick = obj.ticks.find((t) => !t.judged && Math.abs(timeMs - t.time) <= t.hitWindowMs)
      if (!tick) continue
      this.resolveTick(obj, tick, true)
      return
    }

    // 4) 普通咚/咔：取最早一个仍未判定、|timeOffset|<=miss 窗口的 Hit。
    let target: TaikoHitState | null = null
    for (const obj of this.objects) {
      if (obj.kind !== 'hit' || obj.judged) continue
      if (Math.abs(timeMs - obj.time) > this.windows.miss) continue
      target = obj
      break
    }
    if (!target) return

    const timeOffsetMs = timeMs - target.time
    const validType = (target.hitType === 'centre') === isCentre
    // 敲错类型：官方在命中窗口内先算出非 None 的 ResultFor，再因 `validActionPressed===false`
    // 强制 ApplyMinResult（=Miss）——不是"什么都不发生"，见类头注释。
    const result = validType ? resultFor(timeOffsetMs, this.windows) : HitResult.Miss
    if (result === HitResult.None) return
    this.resolveHit(target, result, timeOffsetMs, action)
  }

  getScoreState(): ModeRulesetScoreState {
    let judgedCount = 0
    for (const obj of this.objects) if (isFullyResolved(obj)) judgedCount++
    return {
      totalScore: this.scoreProcessor.totalScore,
      accuracy: this.scoreProcessor.accuracy,
      maximumAccuracy: this.scoreProcessor.maximumAccuracy,
      combo: this.scoreProcessor.combo,
      highestCombo: this.scoreProcessor.highestCombo,
      health: this.healthProcessor.health,
      hasFailed: this.healthProcessor.hasFailed,
      rank: this.scoreProcessor.getRank(),
      judgedCount,
      totalCount: this.objects.length,
      // 结算页用的三样，直接透传 ScoreProcessor 已经维护的状态（不是这里新算的）。
      scoreResultCounts: this.scoreProcessor.scoreResultCounts,
      maximumResultCounts: this.scoreProcessor.maximumResultCounts,
      hitEvents: this.scoreProcessor.hitEvents,
    }
  }

  isComplete(): boolean {
    if (this.objects.length === 0) return true
    return this.objects.every(isFullyResolved)
  }

  dispose(): void {
    this.objects = []
    this.adaptiveSpeedState = null
    this.adaptivePrecedingEndTimes = new Map()
    this.lastAdvanceTimeMs = null
    this.externalGameplayRate = 1
  }

  /** 渲染器只读消费——数组本身在 `loadBeatmap` 时整份替换，元素是 mutable 的（各 `resolve*`
   *  方法原地更新），渲染器每帧读一次即可看到最新值。 */
  get objectStates(): readonly TaikoObjectState[] {
    return this.objects
  }

  private resolveHit(target: TaikoHitState, result: HitResult, timeOffsetMs: number, action: TaikoAction | null): void {
    target.judged = true
    target.result = result
    this.judge(result, HitResult.Great, timeOffsetMs, { taikoObjectKind: 'normal', hasHitWindows: true, endTimeMs: target.time, hitObject: target })

    if (!target.isStrong) {
      target.strongJudged = true
      return
    }
    if (isHit(result) && action !== null) {
      target.heldAction = action
      target.firstHitTimeMs = target.time + timeOffsetMs
    } else {
      // 主音符没命中（Miss，或被 advance() 自动判定）：强击机会作废，立刻定型为失败。
      this.resolveStrong(target, false)
    }
  }

  private resolveStrong(target: TaikoHitState, success: boolean): void {
    if (target.strongJudged) return
    target.strongJudged = true
    target.heldAction = null
    const result = success ? HitResult.LargeBonus : HitResult.IgnoreMiss
    target.strongResult = result
    this.judge(result, HitResult.LargeBonus, 0, { taikoObjectKind: 'strong', taikoStrongParentIsDrumRollTick: false, hasHitWindows: false, endTimeMs: target.time })
  }

  private resolveTick(obj: TaikoDrumRollState, tick: TaikoDrumRollTickState, success: boolean): void {
    tick.judged = true
    const result = success ? HitResult.SmallBonus : HitResult.IgnoreMiss
    tick.result = result
    this.judge(result, HitResult.SmallBonus, 0, { taikoObjectKind: 'drumRollTick', hasHitWindows: false, endTimeMs: tick.time })
    if (obj.isStrong) {
      const strongResult = success ? HitResult.LargeBonus : HitResult.IgnoreMiss
      this.judge(strongResult, HitResult.LargeBonus, 0, { taikoObjectKind: 'strong', taikoStrongParentIsDrumRollTick: true, hasHitWindows: false, endTimeMs: tick.time })
    }
  }

  private handleSwellPress(obj: TaikoSwellState, isCentre: boolean): void {
    if (obj.lastWasCentre !== null && obj.lastWasCentre === isCentre && this.swellMustAlternate) return
    obj.lastWasCentre = isCentre
    obj.hitsSoFar++
    if (obj.hitsSoFar >= obj.requiredHits) this.finalizeSwell(obj, true)
  }

  private finalizeSwell(obj: TaikoSwellState, success: boolean): void {
    if (obj.judged) return
    obj.judged = true
    const result = success ? HitResult.LargeBonus : HitResult.IgnoreMiss
    obj.result = result
    this.judge(result, HitResult.LargeBonus, 0, { taikoObjectKind: 'swell', hasHitWindows: false, endTimeMs: obj.endTime })
  }

  private judge(type: HitResult, maxResult: HitResult, timeOffsetMs: number, extra: Partial<JudgementResultInit>): void {
    const init: JudgementResultInit = { type, maxResult, timeOffsetMs, gameplayRate: this.getGameplayRate(), ...extra }
    const jr = createJudgementResult(init)
    // 固定顺序，对照官方 Player.cs：HealthProcessor 先跑（ScoreProcessor 要读它写入的
    // failedAtJudgement），见 src/scoring/scoreProcessor.ts 头注释与 OsuRuleset.ts 同款调用序。
    this.healthProcessor.applyResult(jr)
    this.scoreProcessor.applyResult(jr)
    // Adaptive Speed：只有普通音符（`hasHitWindows:true`，`hitObject` 已经在 `resolveHit` 传入）
    // 会命中 `adaptivePrecedingEndTimes` 里的键，其余调用是 no-op——见 `feedAdaptiveSpeed` 注释。
    if (init.hasHitWindows && init.hitObject) {
      this.feedAdaptiveSpeed(init.hitObject as TaikoHitState, init.endTimeMs ?? 0, timeOffsetMs, type)
    }
  }
}
