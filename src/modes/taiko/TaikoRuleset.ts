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

import type { Beatmap, HitSample, HitSampleName } from '../../beatmap/types.ts'
import { convertTaikoBeatmap, type TaikoObjectDef, type TaikoHitType, type TaikoBarLineDef } from './convert.ts'
import { applyTaikoSwap } from './taikoSwap.ts'
import { applyTaikoRandom } from './taikoRandom.ts'
import { DotNetRandom } from '../../mods/dotnetRandom.ts'
import { randomSeedOf } from '../../mods/modSettingsConsumers.ts'
import { ControlPointInfo } from '../../beatmap/controlPoints.ts'
import { odToTaikoHitWindows, SECOND_HIT_WINDOW_MS, type TaikoHitWindowsMs } from './hitWindows.ts'
import { createMostValidObjectState, getMostValidObjectIndex, resetMostValidObjectState, type MostValidObjectState } from '../../audio/mostValidObject.ts'
import { HitResult, isHit } from '../../scoring/hitResult.ts'
import { attachFailMods } from '../../mods/failMods.ts'
import { modsWithSettings } from '../../mods/modSettings.ts'
import { TaikoScoreProcessor } from '../../scoring/scoreProcessor.ts'
import { TaikoHealthProcessor } from '../../scoring/healthProcessor.ts'
import { PassiveJudgementBatch } from '../../scoring/healthProcessor.ts'
import { createJudgementResult, judgementProcessedTimeMs, type JudgementDescriptor, type JudgementResult, type JudgementResultInit } from '../../scoring/judgementResult.ts'
import type { LoadBeatmapOptions, HitSamplePlayback, ModeRuleset, ModeRulesetScoreState, RulesetInputListener, RulesetSoundListener } from '../types.ts'
import { TaikoScoreMultiplierCalculator } from '../../scoring/modScoreMultiplier.ts'
import { JudgementStack } from '../judgementStack.ts'
import {
  createAdaptiveSpeedState,
  getRelativeRateChange,
  pushHitResult,
  revertHitResult,
  stepFrame,
  computePrecedingEndTimes,
  type AdaptiveSpeedState,
} from '../../mods/adaptiveSpeedRate.ts'

export type TaikoAction = 'centreLeft' | 'centreRight' | 'rimLeft' | 'rimRight'

/** 39j：旧版摇铃的完成音（`LegacySwell.cs:109`）。 */
const SWELL_CLEAR_SAMPLE: HitSamplePlayback = { name: 'spinner-osu', normalSet: 'normal', index: 0, volume: 100, filename: '', lookupNames: ['spinner-osu'], isHitsound: false }
export interface TaikoInputEvent {
  readonly type: 'press' | 'release'
  readonly action: TaikoAction
  readonly timeMs: number
  /** 25e：这次按下被 Single Tap 门拦下（渲染器的 `attachInput` 标的）。只通知（按键计数器要数），不判定、不发声；
   *  录制与回放照样带着它——官方回放录制器与计数触发器直接加在 `KeyBindingContainer` 上、排在 `content` 里的拦截器之前
   *  （`RulesetInputManager.cs:40-55`、`:174-184`，`TaikoModSingleTap.cs:56`），被拦下的按下照样录进回放、重放时照样计数。仅对 `press` 有意义。 */
  readonly blocked?: true
}

function isCentreAction(action: TaikoAction): boolean {
  return action === 'centreLeft' || action === 'centreRight'
}

/** `DrumSamplePlayer.checkStrongValidity` 的"同类型对侧"判断（`LeftCentre`↔`RightCentre`、
 *  `LeftRim`↔`RightRim`）。 */
function isOppositeDrumSide(a: TaikoAction, b: TaikoAction): boolean {
  if (a === 'centreLeft') return b === 'centreRight'
  if (a === 'centreRight') return b === 'centreLeft'
  if (a === 'rimLeft') return b === 'rimRight'
  if (a === 'rimRight') return b === 'rimLeft'
  return false
}

/**
 * `HitObject.CreateHitSampleInfo`（`osu.Game/Rulesets/Objects/HitObject.cs:229`）的等价实现——
 * `name!=='hitnormal'` 时优先复用"已存在的非 normal 采样"的 bank/volume/index/filename
 * （逐字 `existingAddition.With(newName: sampleName)`）,否则退回 hitnormal 采样的设置
 * （`existingNormal.With(...)`），再否则给一份默认值（`new HitSampleInfo(sampleName)`
 * ——bank='normal'、volume=100、index=0、无自带文件）。 */
export function deriveTaikoDrumSample(samples: readonly HitSample[], name: HitSampleName): HitSample {
  if (name !== 'hitnormal') {
    const addition = samples.find((s) => s.name !== 'hitnormal')
    if (addition) return { ...addition, name }
  }
  const normal = samples.find((s) => s.name === 'hitnormal')
  if (normal) return { ...normal, name }
  return { name, normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '' }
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
  /** 18b 块 A：判定时刻（谱面时间，毫秒），判定之后的视觉（命中变换、爆炸、判定文字）从它起算。
   *  主动命中 = 真实按下时刻（`applyInput` 的 `timeMs`），不是投递键 `deliveryKeyMs()`（那个只为判定栈单调）；
   *  被动漏判 = 检测到它的那一帧，再夹到 `S + 漏判窗`（官方 `JudgementResult.cs:55`）。撤销判定时清回 null。
   *  声明为可选，只是为了不必改动清单外的测试夹具字面量；本类内的写入点恒给出 number 或 null。 */
  judgedAtMs?: number | null
  /** 18b 块 A：大音符第二击的判定时刻（官方 TimeAbsolute：真实按下时刻夹到 S，见 `resolveStrong`），撤销时清回 null。
   *  只有第二击命中（`strongResult === LargeBonus`）时它才有视觉意义；可选理由同 `judgedAtMs`。 */
  strongJudgedAtMs?: number | null
  /** 第一次命中主音符时按下的那个键，松开前视为"仍持有"——`OnReleased` 语义。 */
  heldAction: TaikoAction | null
  /** 第一次命中的实际按键时刻（毫秒，谱面时间）——第二击的 30ms 窗口以此为基准。 */
  firstHitTimeMs: number | null
  /** 28b 号票：这个 hit 自己的原始采样组——鼓面反馈音（`DrumSampleTriggerSource`）与判定结果
   *  无关地读它，见 `TaikoRuleset.triggerDrumFeedback`。 */
  readonly samples: readonly HitSample[]
}

export interface TaikoDrumRollTickState {
  readonly time: number
  /** `DrumRollTick.HitWindow = TickSpacing / 2`。 */
  readonly hitWindowMs: number
  judged: boolean
  result: HitResult | null
  /**
   * 18g（D246）：判定这个 tick 的时刻，即官方 `HitStateUpdateTime`（`DrawableHitObject.cs:482-483`，命中后的 tick 变换以它为起点）。
   * `resolveTick` 在判定处写入：命中时是那一下按键的时刻，被动判 miss 时是检测到它的那一次 `advance()` 的时刻。
   * 撤销判定（`resolveTick` 的 undo）时清回 null，与 `judged` / `result` 同步。渲染器只对命中（`SmallBonus`）读它。
   */
  judgedAtMs: number | null
  /** 18b（D341）：命中这个 tick 的按键是咚还是咔（官方 `DrawableDrumRollTick.cs:90` `JudgementType`），飞出的小音符按它定类型。漏判与撤销时为 null。声明为可选，只为不改动已有测试夹具的字面量。 */
  pressType?: TaikoHitType | null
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
  /** 18b（D240）：容器判定发生的时刻（检测到它的那一帧的轨道时间，毫秒）；鼓卷淡出从它起算（官方 `HitStateUpdateTime = Result.TimeAbsolute`）。
   *  未判定或撤销后为 null；可选理由同 `TaikoHitState.judgedAtMs`。 */
  containerJudgedAtMs?: number | null
  /** 28b 号票：同 `TaikoHitState.samples`。 */
  readonly samples: readonly HitSample[]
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
  /** 26 号票：每一次真实按键的原始记录（不含"没打中类型/时机而被拒绝"的按键，只记
   *  `handleSwellPress` 真正接受、计入 `hitsSoFar` 的那些）——`seekTo()` 用它在任意 M 重新推导
   *  `hitsSoFar`/`lastWasCentre`,这两个字段本身不受 `JudgementStack` 管辖（它们在完成判定之前
   *  持续累积，不是一次性的判定快照）。`deliveredAtMs`（26c 号票新增）是 `TaikoRuleset.
   *  deliveryKeyMs()` 算出的投递键，`timeMs` 保留原始修正时间戳（现在没有别的消费方,留着只是
   *  诚实记录"这次按键真实发生在哪一刻"）——`seekTo`/`recomputeSwellProgress` 的截断/前缀判定
   *  改用 `deliveredAtMs`，不再用 `timeMs`（修"旁路输入日志与判定栈用的时间键不一致"一条）。 */
  pressLog: Array<{ timeMs: number; deliveredAtMs: number; isCentre: boolean }>
  /** 28b 号票：同 `TaikoHitState.samples`。 */
  readonly samples: readonly HitSample[]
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
  /** 18b 块 A：小节线（`convert.ts` 的 `generateBarLines` 输出，只读，`loadBeatmap` 时整份替换）。 */
  private barLines: readonly TaikoBarLineDef[] = []
  /** 18b 块 A（裁定 11）：谱面控制点，只读；`loadBeatmap` 时取自 `beatmap.controlPoints`。 */
  private controlPoints: ControlPointInfo = new ControlPointInfo()
  private windows: TaikoHitWindowsMs = odToTaikoHitWindows(5)
  private scoreProcessor = new TaikoScoreProcessor()
  private healthProcessor = new TaikoHealthProcessor()
  /** 27-2/AC：每次判定提交后调用（两个 applyResult 都跑完之后）；见 LoadBeatmapOptions.onJudgementCommitted。 */
  private onJudgementCommitted: ((processedTimeMs: number) => void) | null = null
  /** #87：判定施加之前调用（`LoadBeatmapOptions.tagJudgement`）；见那里的注释。 */
  private tagJudgement: ((result: JudgementResult) => void) | null = null
  /** 27-2/AC：Accuracy Challenge 命中时经 HP 闩锁失败（同一道回放门）。 */
  triggerAccuracyFailure(processedAtMs: number): void {
    this.healthProcessor.triggerFailure(processedAtMs)
  }
  /** 摇铃是否要求咚咔交替（官方 `DrawableSwell.MustAlternate`，默认 true）。22g：`loadBeatmap` 在开着 RX 时置 false（`TaikoModRelax.cs:31-33`）。 */
  swellMustAlternate = true
  /** 22g：Relax（`TaikoModRelax.cs:27-29`）——任何键都能打咚与咔，`loadBeatmap` 按 mods 写入。不自动击打，时机仍由玩家掌握。 */
  private anyKeyHits = false
  /** 23b 号票：`setGameplayRate` 推入的当前速率，见 `OsuRuleset.ts` 同名字段注释。 */
  private externalGameplayRate = 1
  private adaptiveSpeedState: AdaptiveSpeedState | null = null
  private lastAdvanceTimeMs: number | null = null
  /** 26c 号票：见 `OsuRuleset.lastDeliveryKeyMs` 同名字段注释——判定栈/旁路日志共用的投递键，
   *  独立于 `lastAdvanceTimeMs`。 */
  private lastDeliveryKeyMs: number | null = null
  /** 对应官方 `ModAdaptiveSpeed.precedingEndTimes`——只有 `taikoObjectKind:'normal'` 的普通音符
   *  参与（唯一 `hasHitWindows:true` 的判定来源，见 `buildDescriptors`），键是 `TaikoHitState`
   *  引用本身。 */
  private adaptivePrecedingEndTimes: Map<TaikoHitState, number> = new Map()
  /** 26b 号票：官方 `ModAdaptiveSpeed.ratesForRewinding`——见 `OsuRuleset.adaptiveRatesForRewinding`
   *  同名字段注释,同一套设计。 */
  private adaptiveRatesForRewinding: Map<unknown, number> = new Map()
  /** 26 号票：判定栈——见 `judgementStack.ts` 头注释。 */
  private judgementStack = new JudgementStack()
  /** 28b 号票：打击音事件监听器——见 `types.ts` `RulesetSoundListener` 文档。 */
  private soundListener: RulesetSoundListener | null = null
  /**
   * 39j：摇铃打满时是否发完成音 `spinner-osu`（官方 `LegacySwell.cs:109`、`:171-178`，只有导入皮肤走旧版摇铃时才有）。渲染器知道皮肤走哪条路，每帧写进来；默认关（内置摇铃没有这个音）。
   * 它是普通 `SampleInfo`，不是 `HitSampleInfo`：不套 taiko 前缀，`lookupNames` 就是 `spinner-osu`，沿整条皮肤链找（谱面自带的也算，所以不标 `skinOnly`）。
   */
  legacySwellClearSound = false
  /** 25e 段 0：输入事件监听器（视觉用）——见 `types.ts` `RulesetInputListener` 文档。 */
  private inputListener: RulesetInputListener<TaikoAction> | null = null
  /** `GameplaySampleTriggerSource` 的缓存游标（`src/audio/mostValidObject.ts`）——taiko 只有一个
   *  全局鼓面容器（`DrumSampleTriggerSource` 逐字对照,四个方向共用同一个 `HitObjectContainer`），
   *  不像 mania 每列一份。 */
  private mostValidState: MostValidObjectState = createMostValidObjectState()
  /** `DrumSamplePlayer` 的 `lastAction`/`lastHitTime`——判定"这次按键是否构成强击第二击"
   *  （`checkStrongValidity`）。 */
  private lastDrumAction: TaikoAction | null = null
  private lastDrumHitTimeMs = -Infinity

  loadBeatmap(beatmap: Beatmap, options?: LoadBeatmapOptions): void {
    // 22c 号票（D111）：官方先转谱、后施加 HR/EZ（`WorkingBeatmap.cs:298,308-313`）。转谱阶段（鼓卷时长、
    // swell 所需击打数）读未烤 HR/EZ 的原谱难度 `rawDifficulty`；转谱之后的消费方——判定窗（下一行，
    // `HitObject.cs:161` 用 ApplyDefaults 收到的改后 OD）、HP（`TaikoHealthProcessor.cs:71-72`）、
    // 滚动速度与鼓卷 tick 间距（`convert.ts` 内部）——读 `beatmap.difficulty`（调用方已烤好的可玩谱面）。
    this.windows = odToTaikoHitWindows(beatmap.difficulty.overallDifficulty)
    // 22k：CS 是纯显示（`TaikoModConstantSpeed.cs:23-27`），转谱时把全谱滚速定成一个值；SW 是转谱之后的物件变换（`TaikoModSwap.cs:26-35`）。
    const mods = options?.mods ?? []
    this.anyKeyHits = mods.includes('RX')
    this.swellMustAlternate = !this.anyKeyHits
    const converted = convertTaikoBeatmap(beatmap, { rawDifficulty: options?.rawDifficulty ?? beatmap.difficulty, constantSpeed: mods.includes('CS') })
    // 22f：RD 与 SW 同相位（P9，`WorkingBeatmap.cs:345-349`）、互斥（`TaikoModRandom.cs:18`）：对转谱出来的顶层 Hit 各抽一次 `Next(2)`（`TaikoModRandom.cs:27-31`）。
    const convertedObjects = mods.includes('SW')
      ? applyTaikoSwap(converted.objects)
      : mods.includes('RD')
        ? applyTaikoRandom(converted.objects, new DotNetRandom(randomSeedOf('taiko', options?.modSettings ?? {})))
        : converted.objects

    const objects: TaikoObjectState[] = []
    const descriptors: JudgementDescriptor[] = []
    let index = 0

    for (const def of convertedObjects) {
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
          judgedAtMs: null,
          strongJudgedAtMs: null,
          heldAction: null,
          firstHitTimeMs: null,
          samples: def.samples,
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
          ticks: def.ticks.map((t) => ({ time: t.time, hitWindowMs: t.hitWindowMs, judged: false, result: null, judgedAtMs: null, pressType: null })),
          containerJudged: false,
          containerJudgedAtMs: null,
          samples: def.samples,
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
          pressLog: [],
          samples: def.samples,
        })
        descriptors.push({ maxResult: HitResult.LargeBonus, hasHitWindows: false, endTimeMs: def.endTime, gameplayRate: 1, taikoObjectKind: 'swell' })
      }
    }

    this.objects = objects
    this.passiveScanFrom = 0
    this.tickScanFrom.clear()
    this.barLines = converted.barLines
    this.controlPoints = beatmap.controlPoints
    this.judgementStack = new JudgementStack()
    resetMostValidObjectState(this.mostValidState)
    this.lastDrumAction = null
    this.lastDrumHitTimeMs = -Infinity

    // Adaptive Speed：只有普通音符（`taikoObjectKind:'normal'`，唯一 `hasHitWindows:true` 来源）
    // 参与，对应官方 `getAllApplicableHitObjects` 的 `HitWindows != Empty` 过滤。
    const adaptiveApplicable = objects.filter((o): o is TaikoHitState => o.kind === 'hit')
    this.adaptivePrecedingEndTimes = computePrecedingEndTimes(adaptiveApplicable.map((o) => ({ hitObject: o, endTimeMs: o.time })))
    this.adaptiveRatesForRewinding = new Map()
    this.adaptiveSpeedState = null
    this.lastAdvanceTimeMs = null
    this.lastDeliveryKeyMs = null
    this.externalGameplayRate = 1

    this.scoreProcessor = new TaikoScoreProcessor()
    this.scoreProcessor.applyBeatmap(descriptors)
    // 22b 号票：见 `OsuRuleset.loadBeatmap` 同一处注释——分数倍率的官方上下文用未烤 HR/EZ 的
    // 原始难度。
    {
      const mods = options?.mods ?? []
      const rawDifficulty = options?.rawDifficulty ?? beatmap.difficulty
      const calculator = new TaikoScoreMultiplierCalculator({
        difficultyWithoutMods: {
          circleSize: rawDifficulty.circleSize,
          approachRate: rawDifficulty.approachRate,
          overallDifficulty: rawDifficulty.overallDifficulty,
          drainRate: rawDifficulty.hpDrainRate,
        },
      })
      this.scoreProcessor.setScoreMultiplier(calculator.calculateFor(modsWithSettings('taiko', mods, options?.modSettings)))
    }

    this.healthProcessor = new TaikoHealthProcessor()
    this.healthProcessor.applyBeatmapWithDifficulty(descriptors, beatmap.difficulty.hpDrainRate)
    // 27-2：回放的失败门（见 `OsuRuleset.loadBeatmap`）。实况与 autoplay 不传，这里不挂否决；失败流程已由 21 号票落地。
    // taiko 的 `AccumulatingHealthProcessor` 只在最后一个物件判完时检查一次，门的时刻是那次判定的处理时刻。
    attachFailMods(this.healthProcessor, options?.mods ?? [], 'taiko', { replayFailVeto: options?.failVeto, modSettings: options?.modSettings })
    this.onJudgementCommitted = options?.onJudgementCommitted ?? null
    this.tagJudgement = options?.tagJudgement ?? null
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
   *  里的物件才参与，其余调用是 no-op。26b 号票：记 `dequeuedRate` 供 `revertAdaptiveSpeed` 用。 */
  private feedAdaptiveSpeed(hitObject: TaikoHitState, endTimeMs: number, timeOffsetMs: number, result: HitResult): void {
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

  /** 见 `OsuRuleset.revertAdaptiveSpeed` 同名方法注释——26b 号票。 */
  private revertAdaptiveSpeed(hitObject: unknown): void {
    if (!this.adaptiveSpeedState) return
    const dequeuedRate = this.adaptiveRatesForRewinding.get(hitObject)
    if (dequeuedRate === undefined) return
    this.adaptiveSpeedState = revertHitResult(this.adaptiveSpeedState, dequeuedRate)
    this.adaptiveRatesForRewinding.delete(hitObject)
  }

  /** 当前 advance() 帧内收集被动判定的批（根因 B，见 PassiveJudgementBatch）；非 advance 期间为 null，输入判定立即应用。 */
  private passiveBatch: PassiveJudgementBatch | null = null

  /** 328：`passivePass` 的扫描游标：`objects` 里已完全判定（`isFullyResolved`）的前缀长度，只往后走；`seekTo`、`loadBeatmap`、`dispose` 归零。 */
  private passiveScanFrom = 0
  /** 328：每条鼓卷「已判定的 tick 前缀」的长度，键是物件下标（`TaikoDrumRollState.index`）。`seekTo`、`loadBeatmap`、`dispose` 清空。 */
  private tickScanFrom = new Map<number, number>()

  advance(trackTimeMs: number): void {
    // 帧内被动判定进批，帧末按规范时刻排序应用（根因 B）。taiko 当前不掉血（AccumulatingHealthProcessor），故 drain 为 null。
    const batch = new PassiveJudgementBatch()
    this.passiveBatch = batch
    try {
      this.advanceNow(trackTimeMs)
    } finally {
      this.passiveBatch = null
    }
    batch.flush(null, trackTimeMs, trackTimeMs)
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
   * 同一套判据、同一个批，只是不推进帧级状态（自适应速度、`lastAdvanceTimeMs`）。投递键先推到 `timeMs`，与 advanceNow 开头同一做法
   * （334 号票；mania 同款见 331 号票）：批内各判定的记账键都不低于 `timeMs`。被动判定的键直接取检测时刻 `timeMs`（`resolveHit` 的
   * `detectedAtMs`），不取 `target.time + (T - target.time)`：后者浮点舍入后可能比 T 高或低 1 ulp，同批按规范时刻入栈就倒序。
   * 这次输入自己的键本来就是 `timeMs`（`applyInput` 紧接着 `deliveryKeyMs(timeMs)`）。release 输入在 `applyInput` 里于 `deliveryKeyMs`
   * 之前就返回，所以对 release 这一步是新增的推键，保证之后取到的记账键不早于 `timeMs`。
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
   * 328：被动判定的扫描（每次推进与每个输入之前各一次）。`objects` 按开始时刻升序，所以只有游标之后、开始时刻不晚于 `t + miss` 的物件才可能动作。
   * 前提在装载时不再检查，由解析器与转换保证：`objects` 按 `time` 升序（解析器按时间稳定排序，`parser.ts` 的 `stableSortByTime`；转换按 `hitObjects` 的顺序输出）；
   * 非命中物件（转盘、鼓卷）的 `endTime` 不早于 `time`（转盘的时长在解析器里钳到非负；鼓卷的时长由 `computeDrumRollTiming` 算出，距离、节拍长度与速度都是钳位后的非负值）。
   * - 游标 `passiveScanFrom` 跳过已完全判定（`isFullyResolved`）的前缀。那些物件的 `passiveObject` 是空操作；只有 seek 的判定撤销
   *   会让它们重新未判定，而 seek 会把游标归零。
   * - 上界取最大窗口 `miss` 而不是 `ok`：强击二击的过期时刻 `firstHitTimeMs + 30` 可以早于物件开始时刻（`firstHitTimeMs` 不早于 `开始 - miss`）；
   *   其余判据（点击过期、鼓卷 tick 到期、容器与转盘结束）都要求 `t` 不早于开始时刻。开始时刻晚于 `t + miss` 的物件之后也都不动作。
   * 扫描顺序与整表扫相同，只跳过空操作，判定与入账顺序不变。
   */
  private passivePass(trackTimeMs: number): void {
    const objects = this.objects
    while (this.passiveScanFrom < objects.length && isFullyResolved(objects[this.passiveScanFrom]!)) this.passiveScanFrom++
    const reach = trackTimeMs + this.windows.miss
    for (let i = this.passiveScanFrom; i < objects.length; i++) {
      const obj = objects[i]!
      if (obj.time > reach) break
      this.passiveObject(obj, trackTimeMs, obj.kind === 'drumroll' ? this.firstUnjudgedTick(obj) : 0)
    }
  }

  /** 328：鼓卷里第一个还没判定的 tick 下标。判定的前缀记在 `tickScanFrom`（按物件下标），只往后走；seek、装载、释放时清空。 */
  private firstUnjudgedTick(obj: TaikoDrumRollState): number {
    let k = this.tickScanFrom.get(obj.index) ?? 0
    while (k < obj.ticks.length && obj.ticks[k]!.judged) k++
    this.tickScanFrom.set(obj.index, k)
    return k
  }

  /**
   * 328：一个物件在 `trackTimeMs` 的被动判定（原 `passivePass` 的循环体，判定逻辑逐字不变）。`tickFrom` 是鼓卷里第一个可能还没判定的 tick 下标。
   */
  private passiveObject(obj: TaikoObjectState, trackTimeMs: number, tickFrom: number): void {
    if (obj.kind === 'hit') {
      if (!obj.judged) {
        const timeOffsetMs = trackTimeMs - obj.time
        // `HitWindows.CanBeHit`：taiko 的 `LowestSuccessfulHitResult` 是 Ok（Great/Ok/Miss 里
        // 第一个 IsHit===true 的，按枚举升序找），所以被动过期检查用 ok 窗口而不是 miss 窗口——
        // 结果恒为 Miss，两个窗口对 taiko（只有 Great/Ok/Miss 三档）殊途同归。
        if (timeOffsetMs > this.windows.ok) this.resolveHit(obj, HitResult.Miss, timeOffsetMs, null, this.windows.ok, trackTimeMs)
      } else if (obj.isStrong && !obj.strongJudged && obj.firstHitTimeMs !== null) {
        if (trackTimeMs - obj.firstHitTimeMs > SECOND_HIT_WINDOW_MS) this.resolveStrong(obj, false, trackTimeMs, obj.firstHitTimeMs - obj.time + SECOND_HIT_WINDOW_MS)
      }
    } else if (obj.kind === 'drumroll') {
      for (let j = tickFrom; j < obj.ticks.length; j++) {
        const tick = obj.ticks[j]!
        // 到期要求 `t - tick.time > hitWindowMs ≥ 0`，tick 按时间升序，所以 `tick.time >= t` 的这一个和之后的都不会到期。
        if (tick.time >= trackTimeMs) break
        if (!tick.judged && trackTimeMs - tick.time > tick.hitWindowMs) this.resolveTick(obj, tick, false, trackTimeMs, tick.hitWindowMs)
      }
      if (!obj.containerJudged && trackTimeMs > obj.endTime && obj.ticks.every((t) => t.judged)) {
        // 26 号票：`timeOffsetMs` 用"这次 `advance()` 调用的真实时刻 - `obj.endTime`"而不是
        // 恒 0——鼓卷的 tick 间距是按公式独立算出的（`convert.ts`），可能比 `endTime` 本身还晚
        // 一点点（tick 间距四舍五入的已知量级偏差，不是本票范围要修的 bug），若恒用 0 偏移，
        // 这条容器判定的 `judgedAtMs`（=`endTimeMs+timeOffsetMs`）会钉死在 `endTime`,比它依赖的
        // 最后一个 tick 自己的 `judgedAtMs` 还早——破坏判定栈"入栈顺序≈判定时刻顺序"这条前提
        // （见 `judgementStack.ts` 头注释"官方同款潜在边界情况"），回退到"最后一个 tick 之后、
        // 这次 `advance()` 之前"的时刻会因为找不到自己而弹不出这次的容器判定。`IgnoreHit`
        // 不计分不计准确率，这处修正对已有验收条（真值表/总分）没有可观察影响。
        // 334 号票：记账键直接取检测时刻 T，不取 `endTime + (T - endTime)`——那个减加浮点舍入后可能比 T 高 1 ulp。
        const judgedAtMs = this.deliveryKeyMs(trackTimeMs)
        this.judgementStack.checkMonotonic(judgedAtMs)
        obj.containerJudged = true
        obj.containerJudgedAtMs = trackTimeMs
        this.judge(
          HitResult.IgnoreHit,
          HitResult.IgnoreHit,
          trackTimeMs - obj.endTime,
          { taikoObjectKind: 'ignore', hasHitWindows: false, endTimeMs: obj.endTime, maxJudgementOffsetMs: 0, passiveThresholdMs: 0 }, // 官方 DrumRoll.cs:95 / Swell.cs:44：HitWindows.Empty，上限 0。
          judgedAtMs,
          () => {
            obj.containerJudged = false
            obj.containerJudgedAtMs = null
          },
        )
      }
    } else {
      if (!obj.judged && trackTimeMs >= obj.endTime) this.finalizeSwell(obj, obj.hitsSoFar >= obj.requiredHits, trackTimeMs, 0)
    }
  }

  applyInput(input: TaikoInputEvent): void {
    // 25e：被 Single Tap 拦下的按下——只通知，不判定、不发声、不推进被动判定（它对判定状态一个字节都不改，所以放在最前面）。
    if (input.type === 'press' && input.blocked) {
      this.inputListener?.({ type: 'press', action: input.action, timeMs: input.timeMs, blocked: true })
      return
    }
    this.sweepPassiveBefore(input.timeMs)
    if (input.type === 'release') {
      for (const obj of this.objects) {
        if (obj.kind === 'hit' && obj.heldAction === input.action) obj.heldAction = null
      }
      // 25e 段 0：松开已施加（上面只清按住状态，这一支没有早退），发视觉通知。
      this.inputListener?.({ type: 'release', action: input.action, timeMs: input.timeMs })
      return
    }

    const { action, timeMs } = input
    const isCentre = isCentreAction(action)
    // 26c 号票：每一次按键先经 `deliveryKeyMs()` 算出投递键——`handleSwellPress` 记进
    // `pressLog` 的就是这个值,不是原始 `timeMs`,见该字段/`recomputeSwellProgress` 注释。
    const deliveredAtMs = this.deliveryKeyMs(timeMs)

    // 28b 号票：鼓面反馈音——`DrumSampleTriggerSource.Play`/`DrumSamplePlayer.OnPressed`
    // （`osu.Game.Rulesets.Taiko/UI/DrumSamplePlayer.cs`）,与下面"这次按键到底判到了哪个物件"
    // 完全独立、无条件对每一次按下触发（`OnPressed` 恒 `return false`——不吃掉事件,判定分派是
    // 另一条独立的输入管线,这里下面几十行才是那条管线）。必须在判定分派之前调用：`triggerDrum
    // Feedback` 自己的 `lastDrumAction`/`lastDrumHitTimeMs` 游标要按"物理按键顺序"更新,不能被
    // "这次按键有没有命中什么"影响。
    this.triggerDrumFeedback(action, timeMs)
    // 25e 段 0：按下已施加（按下这一支在 applyInput 里没有早退）。视觉通知与 triggerDrumFeedback 同位，
    // 但必须独立一行：triggerDrumFeedback 第一行在没有声音监听时就返回，放进它里面视觉会整段丢失。
    this.inputListener?.({ type: 'press', action, timeMs })

    // 1) 大音符第二击：任何仍持有中、类型匹配、落在 30ms 窗口内的强击立刻升级。同一次按键
    //    只能触发一次升级——官方"同一帧内其余按键一律视为已处理"，这里用 return 达到同等效果。
    for (const obj of this.objects) {
      if (obj.kind !== 'hit' || !obj.isStrong || obj.strongJudged) continue
      if (obj.heldAction === null || obj.firstHitTimeMs === null) continue
      if (!this.anyKeyHits && isCentre !== (obj.hitType === 'centre')) continue
      if (Math.abs(timeMs - obj.firstHitTimeMs) > SECOND_HIT_WINDOW_MS) continue
      this.resolveStrong(obj, true, timeMs)
      return
    }

    // 2) 摇铃：当前时间落在某个未完成摇铃的持续区间内，交给它处理（任意合法键，交替校验）。
    for (const obj of this.objects) {
      if (obj.kind !== 'swell' || obj.judged) continue
      if (timeMs < obj.time || timeMs >= obj.endTime) continue
      this.handleSwellPress(obj, isCentre, timeMs, deliveredAtMs)
      return
    }

    // 3) 鼓卷 tick：任意按键都能命中（`DrawableDrumRollTick.OnPressed` 不检查类型），取最早一个
    //    仍未判定、落在其命中窗内的 tick。
    for (const obj of this.objects) {
      if (obj.kind !== 'drumroll' || obj.containerJudged) continue
      if (timeMs < obj.time - 1) continue
      const tick = obj.ticks.find((t) => !t.judged && Math.abs(timeMs - t.time) <= t.hitWindowMs)
      if (!tick) continue
      this.resolveTick(obj, tick, true, timeMs, undefined, isCentre ? 'centre' : 'rim')
      return
    }

    // 4) 普通咚/咔：取最早一个仍未判定、|timeOffset|<=miss 窗口的 Hit。
    // 同一帧的第二次按下（51 R1 / P1-40）：官方 `DrawableHit.OnPressed` 的 `lastPressHandleTime == Time.Current`（`DrawableHit.cs:132-133`）
    // 排在 `Judged` 检查之前，处理过这一时刻的按下的音符把同一时刻之后的按下吞掉（`:144-146`），不落到下一个音符。
    // 窗口内的按下必然判出结果（至少 Miss），所以「这一时刻处理过按下」就是「被这一时刻的按下判定」：`judgedAtMs`
    // （主动命中 = 按下时刻；被动漏判夹在 time + miss，严格早于检测时刻）。
    for (const obj of this.objects) {
      if (obj.kind === 'hit' && obj.judged && obj.judgedAtMs === timeMs) return
    }
    let target: TaikoHitState | null = null
    for (const obj of this.objects) {
      if (obj.kind !== 'hit' || obj.judged) continue
      if (Math.abs(timeMs - obj.time) > this.windows.miss) continue
      target = obj
      break
    }
    if (!target) return

    const timeOffsetMs = timeMs - target.time
    const validType = this.anyKeyHits || (target.hitType === 'centre') === isCentre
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
      failTimeMs: this.healthProcessor.failTimeMs,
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
    this.passiveScanFrom = 0
    this.tickScanFrom.clear()
    this.objects = []
    this.adaptiveSpeedState = null
    this.adaptivePrecedingEndTimes = new Map()
    this.adaptiveRatesForRewinding = new Map()
    this.lastAdvanceTimeMs = null
    this.lastDeliveryKeyMs = null
    this.externalGameplayRate = 1
    this.judgementStack.clear()
  }

  /** 22c 号票：判定窗（毫秒）的只读出口——端到端（`tests/22c-mod-composition.spec.ts`）经
   *  `__owGameplayRuleset` 读它，证明 HR 仍然按改后 OD 收紧判定窗（转谱读原谱不影响这一项）。 */
  get hitWindowsMs(): TaikoHitWindowsMs {
    return this.windows
  }

  /** 渲染器只读消费——数组本身在 `loadBeatmap` 时整份替换，元素是 mutable 的（各 `resolve*`
   *  方法原地更新），渲染器每帧读一次即可看到最新值。 */
  get objectStates(): readonly TaikoObjectState[] {
    return this.objects
  }

  /** 18b 块 A：小节线（渲染器只读消费；`loadBeatmap` 时整份替换，与 `objectStates` 同一生命周期）。 */
  get barLineStates(): readonly TaikoBarLineDef[] {
    return this.barLines
  }

  /** 18b 块 A（裁定 11）：谱面控制点的只读访问，kiai 与拍长读它（39j 2d 复用）。调用方只做查询（`timingPointAt`、
   *  `effectPointAt` 等），不 add/remove；`loadBeatmap` 时整份替换。 */
  get controlPointInfo(): ControlPointInfo {
    return this.controlPoints
  }

  /** 22h-2：当前连击（`ScoreProcessor.Combo`），无分配。FL 的尺寸缩放读它；`getScoreState()` 每次返回新对象，不能每帧调用。 */
  get currentCombo(): number {
    return this.scoreProcessor.combo
  }

  setSoundListener(listener: RulesetSoundListener | null): void {
    this.soundListener = listener
  }

  /** 25e 段 0：见 `types.ts` `ModeRuleset.setInputListener`。 */
  setInputListener(listener: RulesetInputListener<TaikoAction> | null): void {
    this.inputListener = listener
  }

  /**
   * `DrumSamplePlayer.OnPressed`（`osu.Game.Rulesets.Taiko/UI/DrumSamplePlayer.cs`）+
   * `DrumSampleTriggerSource.Play(HitType, bool)`（`osu.Game.Rulesets.Taiko/UI/
   * DrumSampleTriggerSource.cs:35`）的等价实现：
   *   1. `checkStrongValidity`——`lastAction` 非空、`0<=dt<=SECOND_HIT_WINDOW_MS`（30ms）、且
   *      新按键与上一次按键是"同类型对侧"（centreLeft/centreRight 或 rimLeft/rimRight）才算强击。
   *   2. `GetMostValidObject`（`src/audio/mostValidObject.ts`）取"这一刻最合适"的物件，
   *      派生出 `hitObject.CreateHitSampleInfo(...)` 的等价结果——`deriveTaikoDrumSample`。
   *   3. rim→hitclap／centre→hitnormal 作为基础层；strong 时追加 rim→hitwhistle／centre→hitfinish
   *      第二层（`baseSample`/`hitObject.CreateHitSampleInfo(hitType==Rim?WHISTLE:FINISH)` 那两行）。
   *
   * 28c-B 号补建（此前"不建模"的两项，见 leftUnwired）：
   *   - `SampleBalance`（`DrumSampleTriggerSource.cs:15-33`，左右鼓面固定 ±0.2 声像，强击居中）：
   *     `LeftCentre`/`LeftRim` ⇒ `position:0`（`panFor` 默认强度 0.2 时算出 -0.2，与官方常量
   *     逐字相同）；`RightCentre`/`RightRim` ⇒ `position:1`（+0.2）；强击（不论 centre/rim）⇒
   *     `position:0.5`（居中，对应 `SampleBalance.Centre`）。
   *   - `ApplySampleInfo` 的 `-0.05 + RNG.NextDouble(0.1)` 随机声像抖动：`randomPanJitter:true`
   *     叠加在上面算出的 `position` 之上（`SamplePlayer.playWhiff`/`playWhiffSamples` 的
   *     `randomPan` 依赖可注入,测试里固定）。
   *   - `DrumSamplePlayer.flushCenterTriggerSources`/`flushRimTriggerSources`
   *     （`DrumSamplePlayer.cs:83-95`）：强击命中时先打断同一类鼓面（`channel:'centre'`/
   *     `'rim'`）仍在响的普通单击一次性音——`flushChannel` 只在 `strong` 时传,非强击不 flush
   *     （官方 `OnPressed` 只有 `if (strong)` 分支才调用 flush）。normal 与 strong 命中共用
   *     同一个频道池（`channel` 只按 centre/rim 二分,不按 strong 再拆）——这样"strong flush"
   *     才能真的打断"之前那个还在响的普通单击",与官方"两者共用同一个 flush 目标集合"这层
   *     可观察行为一致；本 port 因此把官方六个物理 `DrumSampleTriggerSource` 简化成两个频道池,
   *     不逐一复刻各自独立的 `AudioContainer`，这一层简化对听感等价。
   */
  private triggerDrumFeedback(action: TaikoAction, timeMs: number): void {
    if (!this.soundListener) return
    const isCentre = isCentreAction(action)
    const channel = isCentre ? 'centre' : 'rim'
    const dt = timeMs - this.lastDrumHitTimeMs
    const strong = this.lastDrumAction !== null && dt >= 0 && dt <= SECOND_HIT_WINDOW_MS && isOppositeDrumSide(action, this.lastDrumAction)
    this.lastDrumAction = action
    this.lastDrumHitTimeMs = timeMs

    const candidates = this.objects.map((o) => ({ timeMs: o.time, allJudged: isFullyResolved(o) }))
    const index = getMostValidObjectIndex(candidates, timeMs, this.windows.miss, this.mostValidState)
    if (index === null) return
    const target = this.objects[index]!

    const position = strong ? 0.5 : action === 'centreLeft' || action === 'rimLeft' ? 0 : 1
    const flushChannel = strong ? channel : undefined

    const baseName: HitSampleName = isCentre ? 'hitnormal' : 'hitclap'
    const base = deriveTaikoDrumSample(target.samples, baseName)
    if (!strong) {
      this.soundListener?.({ kind: 'press', samples: [base], position, channel, flushChannel, randomPanJitter: true })
      return
    }
    const extraName: HitSampleName = isCentre ? 'hitfinish' : 'hitwhistle'
    const extra = deriveTaikoDrumSample(target.samples, extraName)
    this.soundListener?.({ kind: 'press', samples: [base, extra], position, channel, flushChannel, randomPanJitter: true })
  }

  private resolveHit(target: TaikoHitState, result: HitResult, timeOffsetMs: number, action: TaikoAction | null, passiveThresholdMs?: number, detectedAtMs?: number): void {
    // 26b-fix 号：原子性——先算好这次判定的记账时刻并校验，通过之前不触碰任何状态。
    // 334 号票：被动漏判的记账时刻直接取检测时刻 `detectedAtMs`（即 T），不取 `target.time + timeOffsetMs`：后者是 `time + (T - time)`，
    // 浮点舍入后可能比 T 高或低 1 ulp；同批里键恰为 T 的判定（swell、鼓卷容器、tick）排在它之后就倒序入栈。主动命中不传，照旧取 `time + timeOffsetMs`。
    const keyAtMs = detectedAtMs ?? target.time + timeOffsetMs
    const judgedAtMs = this.deliveryKeyMs(keyAtMs)
    this.judgementStack.checkMonotonic(judgedAtMs)
    // 18b 块 A：视觉用的判定时刻，不是投递键。主动命中的 timeOffsetMs 就是真实按下时刻（applyInput 的 timeMs）；
    // 被动漏判的 timeOffsetMs 是检测到它的那一帧（advance 的 trackTimeMs），再夹到 S + 漏判窗：官方
    // `JudgementResult.TimeAbsolute = min(RawTime, EndTime + MaximumJudgementOffset)`（JudgementResult.cs:55），
    // 其中 `MaximumJudgementOffset = WindowFor(Miss)`（HitObject.cs:203）。主动命中的 |timeOffset| 不超过漏判窗，夹取对它是空操作。
    const visualJudgedAtMs = Math.min(target.time + timeOffsetMs, target.time + this.windows.miss)

    target.judged = true
    target.judgedAtMs = visualJudgedAtMs
    target.result = result
    this.judge(
      result,
      HitResult.Great,
      timeOffsetMs,
      { taikoObjectKind: 'normal', hasHitWindows: true, endTimeMs: target.time, hitObject: target, maxJudgementOffsetMs: this.windows.miss, passiveThresholdMs }, // 官方 TaikoHitObject.cs:21 → TaikoHitWindows 的 miss 窗（Scoring/TaikoHitWindows.cs:37）。
      judgedAtMs,
      () => {
        target.judged = false
        target.judgedAtMs = null
        target.result = null
        // 主音符判定被撤销：LIFO 保证任何依赖它的强击子判定（`judgedAtMs` 不早于主判定）此前
        // 必然已经被弹出——这里把"是否还在等第二击"这组状态整体复位到"从未命中过"。
        target.strongJudged = !target.isStrong
        target.strongJudgedAtMs = null
        target.strongResult = null
        target.heldAction = null
        target.firstHitTimeMs = null
      },
    )

    if (!target.isStrong) {
      target.strongJudged = true
      return
    }
    if (isHit(result) && action !== null) {
      target.heldAction = action
      target.firstHitTimeMs = target.time + timeOffsetMs
    } else {
      // 主音符没命中（Miss，或被 advance() 自动判定）：强击机会作废，立刻定型为失败。
      // 官方 `StrongNestedHit.CheckForResult`：`if (!ParentHitObject.Result.IsHit)
      // ApplyMinResult();`——在主判定的 `ApplyResult` 语句结束后同一帧同步触发（`base.
      // CheckForResult` 内部同步调用 `ApplyResult`,随后 `OnNewResult` 事件同步派发,没有异步/
      // 队列插队余地），`Time.Current` 与主判定完全相同——即 `target.time + timeOffsetMs`
      // （`resolveHit` 自己的真实判定时刻，见 26b 号票"共同根因"）。
      this.resolveStrong(target, false, target.time + timeOffsetMs, passiveThresholdMs, keyAtMs)
    }
  }

  private resolveStrong(target: TaikoHitState, success: boolean, atTimeMs: number, passiveThresholdMs?: number, keyAtMs = atTimeMs): void {
    if (target.strongJudged) return
    // 26b-fix 号：原子性——先算好这次判定的记账时刻并校验，通过之前不触碰任何状态。
    // 记账时刻 `keyAtMs` 缺省为 `atTimeMs`；被动漏判的主音符由 `resolveHit` 传入自己的键（检测时刻 T，334 号票），与主判定同一个键。
    // `timeOffsetMs`（下面的 `atTimeMs - target.time`）不受影响，仍由真实判定时刻算出。
    const judgedAtMs = this.deliveryKeyMs(keyAtMs)
    this.judgementStack.checkMonotonic(judgedAtMs)

    const previousHeldAction = target.heldAction
    const previousFirstHitTimeMs = target.firstHitTimeMs
    target.strongJudged = true
    // 18b 块 A：第二击的视觉时刻 = 官方 TimeAbsolute = min(RawTime, EndTime + MaximumJudgementOffset)（JudgementResult.cs:55）。
    // 第二击的 EndTime 是主音符的 S（TaikoStrongableHitObject.cs:73 `CreateStrongNestedHit(this.GetEndTime())`），上限 0
    // （StrongNestedHitObject.cs:25 HitWindows.Empty），所以晚于 S 的按下夹回 S；早于 S 的保持真实时刻。不取投递键。
    target.strongJudgedAtMs = Math.min(atTimeMs, target.time)
    target.heldAction = null
    const result = success ? HitResult.LargeBonus : HitResult.IgnoreMiss
    target.strongResult = result
    // 26b 号票：`timeOffsetMs` 改用 `atTimeMs - target.time`（真实判定时刻，见调用点注释），不再
    // 恒传 0——旧实现让第二击（或其自动失败）的 `judgedAtMs` 恒等于 `target.time`，晚按主音符时
    // （`target.time + timeOffsetMs > target.time`）栈序会倒退：回退到"主判定之后、第二击真实
    // 时刻之前"的任意 M 找不到这条强击子判定,与"从零只播放到 M"不符（`own.mts` "taiko late
    // strong" 复现，见本票报告）。
    this.judge(
      result,
      HitResult.LargeBonus,
      atTimeMs - target.time,
      { taikoObjectKind: 'strong', taikoStrongParentIsDrumRollTick: false, hasHitWindows: false, endTimeMs: target.time, maxJudgementOffsetMs: 0, passiveThresholdMs }, // 官方 StrongNestedHitObject.cs:25：HitWindows.Empty，上限 0。
      judgedAtMs,
      () => {
        target.strongJudged = false
        target.strongJudgedAtMs = null
        target.strongResult = null
        // 只回退这一条子判定（主音符判定被保留，见 `JudgementStack` 的 LIFO 顺序保证）时，
        // "是否仍在等第二击"的状态要恢复成主判定刚发生、还没等到第二击结果时的样子。
        target.heldAction = previousHeldAction
        target.firstHitTimeMs = previousFirstHitTimeMs
      },
    )
  }

  /**
   * 26b 号票：`atTimeMs` 是这次判定真实发生的谱面时间——真实按键命中时是按键本身的 `timeMs`
   * （`applyInput` 传入），被动过期未中时是检测到它的那次 `advance()` 的 `trackTimeMs`（`advance()`
   * 传入）。`timeOffsetMs` 改用 `atTimeMs - tick.time`,不再恒传 0：旧实现里被动 miss 的
   * `judgedAtMs` 恒等于 `tick.time`,而官方 `DrawableDrumRollTick.CheckForResult` 的
   * `!userTriggered` 分支要等 `timeOffset > HitObject.HitWindow`（即 `Time.Current - tick.time >
   * hitWindowMs`）才真正判定——真实发生时刻晚于 `tick.time` 一整个 `hitWindowMs`,回退到"这个
   * 窗口之内、真正判定之前"的任意 M 会因为 `judgedAtMs` 钉死在 `tick.time` 而被错误地弹栈（`own.
   * mts` "taiko drumroll missed tick (M inside window, before real miss)" 复现,见本票报告）。
   * `endTimeMs` 仍然是 `tick.time`（HP/Score 内部拟合与展示不受影响），鼓点连打 tick 的强击附加
   * 判定与主 tick 判定同一真实时刻（官方 `StrongNestedHit.CheckForResult` 在
   * `!ParentHitObject.Judged` 检查后同步落地，无额外延迟）。
   */
  private resolveTick(obj: TaikoDrumRollState, tick: TaikoDrumRollTickState, success: boolean, atTimeMs: number, passiveThresholdMs?: number, pressType: TaikoHitType | null = null): void {
    // 26b-fix 号：原子性——先算好这次判定的记账时刻并校验，通过之前不触碰任何状态。
    // 主 tick 与强击附加判定同一真实时刻（见方法头注释），只需要算一次、检查一次。
    const judgedAtMs = this.deliveryKeyMs(atTimeMs)
    this.judgementStack.checkMonotonic(judgedAtMs)

    tick.judged = true
    const result = success ? HitResult.SmallBonus : HitResult.IgnoreMiss
    tick.result = result
    // 18g（D246）：判定时刻取真实发生的时刻（`atTimeMs`），不取投递键（`judgedAtMs`，单调夹过，只服务判定栈排序）。
    tick.judgedAtMs = atTimeMs
    tick.pressType = success ? pressType : null
    const timeOffsetMs = atTimeMs - tick.time
    this.judge(
      result,
      HitResult.SmallBonus,
      timeOffsetMs,
      { taikoObjectKind: 'drumRollTick', hasHitWindows: false, endTimeMs: tick.time, maxJudgementOffsetMs: tick.hitWindowMs, passiveThresholdMs }, // 官方 DrumRollTick.cs:39：上限即 HitWindow（TickSpacing/2）。
      judgedAtMs,
      () => {
        tick.judged = false
        tick.result = null
        tick.judgedAtMs = null
        tick.pressType = null
      },
    )
    if (obj.isStrong) {
      const strongResult = success ? HitResult.LargeBonus : HitResult.IgnoreMiss
      this.judge(
        strongResult,
        HitResult.LargeBonus,
        timeOffsetMs,
        { taikoObjectKind: 'strong', taikoStrongParentIsDrumRollTick: true, hasHitWindows: false, endTimeMs: tick.time, maxJudgementOffsetMs: 0, passiveThresholdMs }, // 官方 StrongNestedHitObject.cs:25：上限 0。
        judgedAtMs,
        () => {
          // 鼓点连打 tick 的强击附加判定没有独立于 `tick.judged` 的物件侧状态字段（两条判定共享
          // 同一个 `TaikoDrumRollTickState`），撤销它纯粹是处理器侧的事,物件侧已经被上面 tick
          // 自己的 undo 一并复位。
        },
      )
    }
  }

  private handleSwellPress(obj: TaikoSwellState, isCentre: boolean, timeMs: number, deliveredAtMs: number): void {
    if (obj.lastWasCentre !== null && obj.lastWasCentre === isCentre && this.swellMustAlternate) return
    // 同一帧的第二次按下（51 R1 / P1-40）：官方 `DrawableSwell.cs:213-217`，刻意放在交替校验之后。`pressLog` 末条就是上一次被收下的按下。
    if (obj.pressLog[obj.pressLog.length - 1]?.timeMs === timeMs) return
    obj.lastWasCentre = isCentre
    obj.hitsSoFar++
    // 26c 号票：`deliveredAtMs`（投递键）而不是 `timeMs`——修"旁路输入日志与判定栈用的时间键
    // 不一致"一条,见 `pressLog` 字段/`recomputeSwellProgress`/`seekTo` 头注释。
    obj.pressLog.push({ timeMs, deliveredAtMs, isCentre })
    if (obj.hitsSoFar >= obj.requiredHits) this.finalizeSwell(obj, true, timeMs)
  }

  private finalizeSwell(obj: TaikoSwellState, success: boolean, atTimeMs: number, passiveThresholdMs?: number): void {
    if (obj.judged) return
    // 26b-fix 号：原子性——先算好这次判定的记账时刻并校验，通过之前不触碰任何状态。
    const judgedAtMs = this.deliveryKeyMs(atTimeMs)
    this.judgementStack.checkMonotonic(judgedAtMs)

    obj.judged = true
    const result = success ? HitResult.LargeBonus : HitResult.IgnoreMiss
    obj.result = result
    // `timeOffsetMs` 相对 `obj.endTime` 算——按键提前完成摇铃时这里是负数（官方
    // `DrawableHitObject.ApplyResult` 同样用 `Time.Current - HitObject.GetEndTime()`，摇铃提前
    // 打满不是在 `endTime` 那一刻才判定的），`judgedAtMs`（=`endTimeMs+timeOffsetMs`）因此等于
    // `atTimeMs` 本身——这是 seek 判定栈排序正确性的前提：如果恒用 0 偏移，所有摇铃的 `judgedAtMs`
    // 都会钉死在 `endTime`，回退到"提前打满摇铃之后、endTime 之前"的任意时刻都会被误判为"应该
    // 撤销"，即使一个从零只播放到那个时刻的全新实例会显示摇铃已经完成。
    this.judge(
      result,
      HitResult.LargeBonus,
      atTimeMs - obj.endTime,
      { taikoObjectKind: 'swell', hasHitWindows: false, endTimeMs: obj.endTime, maxJudgementOffsetMs: 0, passiveThresholdMs }, // 官方 Swell.cs:44：HitWindows.Empty，上限 0。
      judgedAtMs,
      () => {
        obj.judged = false
        obj.result = null
        // `hitsSoFar`/`lastWasCentre`/`pressLog` 不在这里恢复——它们是持续累积的进度，不是这一次
        // 判定的快照，`seekTo()` 用 `recomputeSwellProgress` 从 `pressLog` 整体重新推导。
      },
    )
    // 39j：旧版摇铃打满时的完成音（`LegacySwell.cs:171-178`，进入 Hit 状态时响一次）。
    if (success && this.legacySwellClearSound) this.soundListener?.({ kind: 'oneshot', samples: [SWELL_CLEAR_SAMPLE], position: 0.5 })
  }

  /** 26c 号票：见 `OsuRuleset.deliveryKeyMs` 同名方法注释——运行时单调不减的"投递键"，用于取代
   *  26b-fix 号只钳到 `lastAdvanceTimeMs` 那一版（只解决"不早于上一帧"，解决不了"同一帧间隙内
   *  两次输入互相倒序"，被 opus 核实方证伪，见 26c 号票报告"帧间乱序输入"一条）。不改变
   *  `timeOffsetMs`（命中窗判定/准确率统计继续用真实时刻）。 */
  private deliveryKeyMs(rawMs: number): number {
    const key = this.lastDeliveryKeyMs === null ? rawMs : Math.max(rawMs, this.lastDeliveryKeyMs)
    this.lastDeliveryKeyMs = key
    return key
  }

  /** 26 号票：`applyResult` + 入判定栈的统一封装。26b-fix 号：`judgedAtMs` 改由调用方显式传入
   *  （调用方在自己的函数体最开头、任何状态被这次判定改动之前，已经算好并 `checkMonotonic`
   *  过这个值——见各调用点），不再内部用 `judgedAtMsOf(jr)` 反推,理由同 `OsuRuleset.
   *  applyAndTrack`：原子性要求"验证在前、改状态在后",而状态修改（`target.judged=true`等）
   *  发生在调用方、早于这个方法被调用。 */
  private judge(
    type: HitResult,
    maxResult: HitResult,
    timeOffsetMs: number,
    extra: Partial<JudgementResultInit>,
    judgedAtMs: number,
    undo: () => void,
  ): void {
    // 被动判定在 advance 帧内进批，帧末按规范时刻统一应用（根因 B）；输入判定立即应用。规范时刻 = End + 被动阈值（judgementProcessedTimeMs）。
    if (this.passiveBatch !== null && extra.passiveThresholdMs !== undefined) {
      this.passiveBatch.add((extra.endTimeMs ?? 0) + extra.passiveThresholdMs, () => this.judgeNow(type, maxResult, timeOffsetMs, extra, judgedAtMs, undo))
      return
    }
    this.judgeNow(type, maxResult, timeOffsetMs, extra, judgedAtMs, undo)
  }

  private judgeNow(
    type: HitResult,
    maxResult: HitResult,
    timeOffsetMs: number,
    extra: Partial<JudgementResultInit>,
    judgedAtMs: number,
    undo: () => void,
  ): void {
    const init: JudgementResultInit = { type, maxResult, timeOffsetMs, gameplayRate: this.getGameplayRate(), ...extra }
    const jr: JudgementResult = createJudgementResult(init)
    // 固定顺序，对照官方 Player.cs：HealthProcessor 先跑（ScoreProcessor 要读它写入的
    // failedAtJudgement），见 src/scoring/scoreProcessor.ts 头注释与 OsuRuleset.ts 同款调用序。
    this.tagJudgement?.(jr)
    this.healthProcessor.applyResult(jr)
    this.scoreProcessor.applyResult(jr)
    this.judgementStack.push({ judgedAtMs, result: jr, undo })
    this.onJudgementCommitted?.(judgementProcessedTimeMs(jr))
    // 28b 号票：taiko 的真正打击音走 `triggerDrumFeedback`（按键驱动，与判定结果无关）,这里
    // `samples:[]` 只用来让 `SamplePlayer.onJudgement` 的断连音真值表检查跑到——见
    // `RulesetSoundEvent` 文档"两种事件对应官方两条完全不同的发声路径"。
    this.soundListener?.({ kind: 'judgement', result: jr, samples: [], position: 0.5 })
    // Adaptive Speed：只有普通音符（`hasHitWindows:true`，`hitObject` 已经在 `resolveHit` 传入）
    // 会命中 `adaptivePrecedingEndTimes` 里的键，其余调用是 no-op——见 `feedAdaptiveSpeed` 注释。
    if (init.hasHitWindows && init.hitObject) {
      this.feedAdaptiveSpeed(init.hitObject as TaikoHitState, init.endTimeMs ?? 0, timeOffsetMs, type)
    }
  }

  /**
   * 26 号票：seek——见 `OsuRuleset.seekTo` 头注释同款设计（栈弹出 + `advance()` 重新推导）。
   * 摇铃是本模式特有的补充："内部进度会累积"的物件（票面原话）不能只靠判定栈——`hitsSoFar`/
   * `lastWasCentre` 在完成判定之前持续累积，`pressLog` 记录了每一次被接受的按键，回退后按
   * `timeMs<=targetMs` 重新过滤重放即可精确复现"任意历史时刻的摇铃进度"，且这一步是幂等的
   * （对未受影响的摇铃重放一遍得到完全相同的值,不需要先判断"是否受影响"）。
   *
   * 返回值同 `OsuRuleset.seekTo`：本次弹栈条目数，供成本测试使用。
   *
   * **`pressLog` 必须在这里截断，不能只在重放时过滤**（2026-09-13 review 补的修复）：调用方
   * 的约定是 `seekTo(M)` 之后重新喂 `(M, 原进度]` 区间的真实按键（`types.ts` 头注释）,这些按键
   * 会重新调用 `handleSwellPress` → 重新 `push` 进 `pressLog`——如果 `seekTo` 不先把
   * `timeMs>targetMs` 的旧记录扔掉,同一个时间点的按键会在 `pressLog` 里出现两份。往前一次的
   * `recomputeSwellProgress` 靠 `break` 提前退出还看不出问题,但只要之后再来一次回退到更早的
   * 时刻,重复记录会被重新计入交替校验,`hitsSoFar` 与 `lastWasCentre` 就会算错——这正是"来回
   * 拖动"这个 seek 本该覆盖的场景。 */
  seekTo(targetMs: number): number {
    const popped = this.judgementStack.popAbove(targetMs)
    for (const entry of popped) {
      this.scoreProcessor.revertResult(entry.result)
      this.healthProcessor.revertResult(entry.result)
      this.revertAdaptiveSpeed(entry.result.hitObject)
      entry.undo()
    }
    this.passiveScanFrom = 0
    this.tickScanFrom.clear()
    for (const obj of this.objects) {
      if (obj.kind === 'swell') {
        obj.pressLog = obj.pressLog.filter((p) => p.deliveredAtMs <= targetMs)
        this.recomputeSwellProgress(obj, targetMs)
      }
    }
    this.lastAdvanceTimeMs = null
    this.lastDeliveryKeyMs = null
    this.advance(targetMs)
    // 28b 号票（不改动上面的判定回退逻辑本身）：`GetMostValidObject` 缓存与"强击第二击"游标都是
    // 按键驱动的、判定栈管不到的旁路状态——官方靠 `IGameplayClock.IsRewinding` 在下一次
    // `GameplaySampleTriggerSource.Update()` 里清空同一份缓存,这里等价地在任意方向的 seek 之后
    // 清空,让下一次按键重新从头找"最合适的物件"，不残留 seek 之前的陈旧游标。
    resetMostValidObjectState(this.mostValidState)
    this.lastDrumAction = null
    this.lastDrumHitTimeMs = -Infinity
    return popped.length
  }

  /** 按 `pressLog` 里 `timeMs<=targetMs` 的前缀重放交替校验逻辑，重新推导 `hitsSoFar`/
   *  `lastWasCentre`——与 `handleSwellPress` 的判定逻辑保持同一份代码路径的语义（只是不产生
   *  判定副作用）。已经整体判定完成且 `judgedAtMs<=targetMs`（未被弹栈）的摇铃，其 `pressLog`
   *  天然全部满足 `timeMs<=targetMs`（完成判定的那一下按键就是 `pressLog` 最后一条），重放结果
   *  与回退前完全一致，不需要先判断"是否受影响"再决定要不要重放。调用方（`seekTo`）已经把
   *  `timeMs>targetMs` 的记录截断，这里的 `break` 只是双重保险，不依赖它。 */
  private recomputeSwellProgress(obj: TaikoSwellState, targetMs: number): void {
    obj.hitsSoFar = 0
    obj.lastWasCentre = null
    for (const press of obj.pressLog) {
      if (press.deliveredAtMs > targetMs) break // pressLog 按记录顺序即时间升序
      if (obj.lastWasCentre !== null && obj.lastWasCentre === press.isCentre && this.swellMustAlternate) continue
      obj.lastWasCentre = press.isCentre
      obj.hitsSoFar++
    }
  }
}
