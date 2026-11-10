// 17f：内置转盘（Argon，没导入皮肤时画的那一套）的逐帧动画与时间线（纯状态机 / 纯函数，不 import Pixi、不碰 DOM；渲染层只做映射）。
//
// 出处（`pinned-b11b274d`，`osu.Game.Rulesets.Osu/Skinning/Argon/`，`git show` 回源核过）：
//   环弧 `ArgonSpinnerRingArc.cs`；进度弧 `ArgonSpinnerProgressArc.cs`；圆盘 `ArgonSpinnerDisc.cs`；bonus 读数 `ArgonSpinner.cs:84-110`。
//   逐帧逼近的两个公式（`osu.Framework/Utils/Interpolation.cs`）：
//     `Damp(start, final, base, exponent)` = `Lerp(start, final, 1 − base^exponent)`（`:27-33`）；
//     `DampContinuously(current, target, halfTime, elapsed)` = `Damp(current, target, 0.5, elapsed / halfTime)`（`:47-51`）。
//   环弧与进度弧用后者（半衰期 40 ms），圆盘的追踪插值用前者（base 0.985，指数是 `|ElapsedFrameTime|` 毫秒），填充圆缩放是夹在 100 ms 内的 `Lerp`。
//
// 单位：时间毫秒（谱面时间）；几何一律是官方的相对量或 osu!px，渲染层乘画布比例。
// 「帧时间」取相邻两次 `step` 的谱面时间差的绝对值（官方的 `Time.Elapsed` 在游戏时钟下也是这个量；暂停时为 0，回退时官方取 `Math.Abs`）。

import { lerpColourViaLinearRgb, tweenValue } from './osuFeedbackCurves.ts'

// framework `Easing` 枚举序号（`storyboard/easing.ts` 头注释）
const EASE_NONE = 0
const EASE_OUT = 1
const EASE_IN = 2
const EASE_OUT_QUINT = 13
const EASE_OUT_EXPO = 19

/** 盘的直径（osu!px）：`DrawableSpinner` 里的 `AspectContainer`（`RelativeSizeAxes = Y`）取游玩区的高 384，`ArgonSpinnerDisc` 是它的 Both 相对尺寸。 */
export const ARGON_SPINNER_SIZE = 384
/** 填充圆 / 刻度 / 环弧所在容器的内边距（`ArgonSpinnerDisc.cs:62`、`:117` `Padding = 8`）。 */
export const ARGON_SPINNER_PADDING = 8
/** 环弧、进度弧的官方常数（`ArgonSpinnerRingArc.cs:17-20`、`ArgonSpinnerProgressArc.cs:16-17`）。 */
export const ARGON_RING_ARC_FILL = 0.31
export const ARGON_RING_ARC_FILL_COMPLETE = 0.5
export const ARGON_RING_ARC_RADIUS = 0.02
export const ARGON_RING_ARC_RADIUS_COMPLETE = 0.02 * 2.2
export const ARGON_PROGRESS_ARC_FILL = 0.15
export const ARGON_PROGRESS_ARC_RADIUS = 0.12
/** 圆盘的常数（`ArgonSpinnerDisc.cs:25-30`）。 */
const IDLE_ALPHA = 0.2
const TRACKING_ALPHA = 0.4
const IDLE_CENTRE_SIZE = 80
const TRACKING_CENTRE_SIZE = 40
const INITIAL_FILL_SCALE = 0.1
const COMPLETE_FILL_SCALE = 0.98
/** 追踪插值的 base（`ArgonSpinnerDisc.cs:204` `0.985f`）。 */
const TRACKING_DAMP_BASE = 0.985
/** 环弧 / 进度弧的半衰期（毫秒，`DampContinuously(…, 40f, …)`）。 */
const ARC_HALF_TIME_MS = 40
/** 完成后每多转满一整圈填充圆的闪（`ArgonSpinnerDisc.cs:196-199`）：60 ms OutExpo 到 0.6，250 ms OutQuint 回 0.4。 */
const FLASH_PEAK_ALPHA = TRACKING_ALPHA + 0.2
const FLASH_RISE_MS = 60
const FLASH_FALL_MS = 250

export interface ArgonSpinnerFrameInput {
  /** `DrawableSpinner.Progress`：0..1。 */
  readonly progress: number
  /** `RotationTracker.Tracking`。 */
  readonly tracking: boolean
  /** `Time.Current >= Result.TimeCompleted`（没转够时为 false）。 */
  readonly complete: boolean
  /** `(int)(Result.TotalRotation / 360)`。 */
  readonly wholeRotations: number
}

function dampContinuously(current: number, target: number, halfTimeMs: number, dtMs: number): number {
  return current + (target - current) * (1 - Math.pow(0.5, dtMs / halfTimeMs))
}

/**
 * 一个转盘的逐帧状态（环弧、进度弧、填充圆、中心环）。每帧调一次 `step`，渲染层读公开字段。池化复用：`reset` 回到官方的初值。
 * 初值照官方控件的初始值：环弧 0.31 / 0.02，进度填充透明度 1（`Drawable` 默认）、弧长 0，填充圆缩放 1，中心环 80。
 */
export class ArgonSpinnerAnimator {
  ringFill = ARGON_RING_ARC_FILL
  ringInnerRadius = ARGON_RING_ARC_RADIUS
  progressBackgroundAlpha = 1
  progressFillAlpha = 1
  progressFillArc = 0
  fillAlpha = IDLE_ALPHA
  fillScale = 1
  centreSize = IDLE_CENTRE_SIZE

  private lastMs = 0
  private trackingInterp = 0
  private fillBase = IDLE_ALPHA
  private wholeRotationCount = 0
  private flashStartMs: number | null = null
  private flashFromAlpha = 0

  /** `appearAtMs` = 物件出现的时刻（`StartTime − TimePreempt`）。第一次 `step` 的帧时间从它起算：正常出现时接近 0（从官方初值起走），中途才取到（seek、重播）则很大、直接收敛到目标。 */
  reset(appearAtMs: number): void {
    this.ringFill = ARGON_RING_ARC_FILL
    this.ringInnerRadius = ARGON_RING_ARC_RADIUS
    this.progressBackgroundAlpha = 1
    this.progressFillAlpha = 1
    this.progressFillArc = 0
    this.fillAlpha = IDLE_ALPHA
    this.fillScale = 1
    this.centreSize = IDLE_CENTRE_SIZE
    this.lastMs = appearAtMs
    this.trackingInterp = 0
    this.fillBase = IDLE_ALPHA
    this.wholeRotationCount = 0
    this.flashStartMs = null
    this.flashFromAlpha = 0
  }

  step(nowMs: number, input: ArgonSpinnerFrameInput): void {
    const dt = Math.abs(nowMs - this.lastMs)
    this.lastMs = nowMs
    const full = input.progress >= 1

    // 环弧（`ArgonSpinnerRingArc.cs:45-50`）
    this.ringFill = dampContinuously(this.ringFill, full ? ARGON_RING_ARC_FILL_COMPLETE : ARGON_RING_ARC_FILL, ARC_HALF_TIME_MS, dt)
    this.ringInnerRadius = dampContinuously(this.ringInnerRadius, full ? ARGON_RING_ARC_RADIUS_COMPLETE : ARGON_RING_ARC_RADIUS, ARC_HALF_TIME_MS, dt)

    // 进度弧（`ArgonSpinnerProgressArc.cs:64-72`）：背景立刻切换，填充经插值。
    this.progressBackgroundAlpha = full ? 0 : 1
    this.progressFillAlpha = dampContinuously(this.progressFillAlpha, input.progress > 0 && input.progress < 1 ? 1 : 0, ARC_HALF_TIME_MS, dt)
    this.progressFillArc = dampContinuously(this.progressFillArc, full ? 0 : ARGON_PROGRESS_ARC_FILL * input.progress, ARC_HALF_TIME_MS, dt)

    // 圆盘（`ArgonSpinnerDisc.cs:185-215`）
    if (input.complete) {
      if (input.wholeRotations !== this.wholeRotationCount) {
        this.wholeRotationCount = input.wholeRotations
        // `fill.FinishTransforms(false, Alpha)`：上一次的闪还没播完就先跳到它的终点值 0.4。
        this.flashFromAlpha = this.flashStartMs !== null ? TRACKING_ALPHA : this.fillBase
        this.flashStartMs = nowMs
      }
    } else {
      this.flashStartMs = null
      this.trackingInterp += ((input.tracking ? 1 : 0) - this.trackingInterp) * (1 - Math.pow(TRACKING_DAMP_BASE, dt))
      this.fillBase = this.trackingInterp * (TRACKING_ALPHA - IDLE_ALPHA) + IDLE_ALPHA
      this.centreSize = this.trackingInterp * (TRACKING_CENTRE_SIZE - IDLE_CENTRE_SIZE) + IDLE_CENTRE_SIZE
    }
    if (this.flashStartMs !== null) {
      const u = Math.max(0, nowMs - this.flashStartMs)
      this.fillAlpha =
        u < FLASH_RISE_MS
          ? tweenValue(this.flashFromAlpha, FLASH_PEAK_ALPHA, 0, FLASH_RISE_MS, EASE_OUT_EXPO, u)
          : tweenValue(FLASH_PEAK_ALPHA, TRACKING_ALPHA, FLASH_RISE_MS, FLASH_FALL_MS, EASE_OUT_QUINT, u)
    } else {
      this.fillAlpha = this.fillBase
    }

    const targetScale = INITIAL_FILL_SCALE + (COMPLETE_FILL_SCALE - INITIAL_FILL_SCALE) * input.progress
    this.fillScale += (targetScale - this.fillScale) * Math.min(1, Math.max(0, dt / 100))
  }
}

// ---------------------------------------------------------------------------------------------
// 盘与中心环的出现 / 结束、刻度的环境旋转（`ArgonSpinnerDisc.cs:221-262` 的 `updateStateTransforms`）
// ---------------------------------------------------------------------------------------------

export interface ArgonSpinnerTimes {
  readonly startMs: number
  readonly endMs: number
  readonly preemptMs: number
}

export type ArgonSpinnerEnd = 'idle' | 'hit' | 'miss'

/** 结束动画的时长（`:253`、`:258` 的 320）。 */
const END_ANIMATION_MS = 320

/** 盘缩放：出现 → 结束之前的那部分（`:236-248`）。 */
function discScaleBase(t: number, times: ArgonSpinnerTimes): number {
  const t0 = times.startMs - times.preemptMs
  const p = times.preemptMs
  if (t >= t0 + p) return tweenValue(0.2, 1, t0 + p, p / 2, EASE_OUT_QUINT, t)
  return tweenValue(0, 0.2, t0 + p / 2, p / 4, EASE_OUT_QUINT, t)
}

/** 盘（`disc`）的缩放。出现：`t0 + P/2` 起 P/4 内到 0.2，`t0 + P`（转盘开始）起 P/2 内到 1（都是 OutQuint）。结束（取转盘结束时刻为判定时刻）：Hit 320 ms `Out` 到 1.2，Miss 320 ms `In` 到 0.8，起点是那一刻的当前值。 */
export function argonDiscScaleAt(t: number, times: ArgonSpinnerTimes, end: ArgonSpinnerEnd): number {
  if (end === 'idle' || t < times.endMs) return discScaleBase(t, times)
  const from = discScaleBase(times.endMs, times)
  return end === 'hit'
    ? tweenValue(from, 1.2, times.endMs, END_ANIMATION_MS, EASE_OUT, t)
    : tweenValue(from, 0.8, times.endMs, END_ANIMATION_MS, EASE_IN, t)
}

/** 中心环（`centre`）的缩放：`t0 + P/2` 起 P/4 内到 0.3，`t0 + P` 起 P/2 内到 0.8（OutQuint）。 */
export function argonCentreScaleAt(t: number, times: ArgonSpinnerTimes): number {
  const t0 = times.startMs - times.preemptMs
  const p = times.preemptMs
  if (t >= t0 + p) return tweenValue(0.3, 0.8, t0 + p, p / 2, EASE_OUT_QUINT, t)
  return tweenValue(0, 0.3, t0 + p / 2, p / 4, EASE_OUT_QUINT, t)
}

/** 刻度容器的环境旋转（度）：`t0 + P/2` 起 `P + 持续时间` 内线性（无缓动）转到 `25 × 持续时间 / 2000`（`:230`）。 */
function ticksAmbientDeg(t: number, times: ArgonSpinnerTimes): number {
  const t0 = times.startMs - times.preemptMs
  const duration = times.endMs - times.startMs
  return tweenValue(0, (25 * duration) / 2000, t0 + times.preemptMs / 2, times.preemptMs + duration, EASE_NONE, t)
}

/** 刻度容器（`ticksContainer`）的旋转角（度）。Hit 时从结束时刻的角度起再转 180°（320 ms 线性，取代继续的环境旋转，`:252`）。不含「随转盘旋转量转」的那一份（`ticks.Rotation = RotationTracker.Rotation`），两者相加。 */
export function argonTicksRotationDeg(t: number, times: ArgonSpinnerTimes, end: ArgonSpinnerEnd): number {
  if (end !== 'hit' || t < times.endMs) return ticksAmbientDeg(t, times)
  const from = ticksAmbientDeg(times.endMs, times)
  return tweenValue(from, from + 180, times.endMs, END_ANIMATION_MS, EASE_NONE, t)
}

// ---------------------------------------------------------------------------------------------
// bonus 读数（`ArgonSpinner.cs:84-110`、`DrawableSpinner.cs:55-60`）
// ---------------------------------------------------------------------------------------------

/** 一个加成 tick 的基础分：`OsuSpinnerBonusTickJudgement.MaxResult = LargeBonus`，`GetBaseScoreForResult` = 50（`scoring/scoreProcessor.ts`）。 */
const SCORE_PER_BONUS_TICK = 50
/** `Spinner.cs:52` 的 `bonus_spins_gap`：加成从需要圈数再多 2 圈起算。 */
const BONUS_SPINS_GAP = 2

/** `DrawableSpinner.CurrentBonusScore` 里的圈数部分：`clamp(整圈数 − 加成起算圈数, 0, 最大加成圈数)`。 */
export function argonBonusSpins(completedFullSpins: number, spinsRequired: number, maxBonusSpins: number): number {
  return Math.min(maxBonusSpins, Math.max(0, completedFullSpins - (spinsRequired + BONUS_SPINS_GAP)))
}

/** `DrawableSpinner.CurrentBonusScore` 与 `MaximumBonusScore`。 */
export function argonBonusScore(completedFullSpins: number, spinsRequired: number, maxBonusSpins: number): { score: number; max: number } {
  return { score: SCORE_PER_BONUS_TICK * argonBonusSpins(completedFullSpins, spinsRequired, maxBonusSpins), max: SCORE_PER_BONUS_TICK * maxBonusSpins }
}

/** 单个加成 tick 的基础分（渲染层逐帧用，不分配）。 */
export const ARGON_BONUS_SCORE_PER_TICK = SCORE_PER_BONUS_TICK

export interface ArgonBonusCounter {
  readonly text: string
  readonly scale: number
  readonly alpha: number
  /** 文字颜色（0xRRGGBB）。 */
  readonly colour: number
}

export type MutableArgonBonusCounter = { -readonly [K in keyof ArgonBonusCounter]: ArgonBonusCounter[K] }

/** 官方 `FlashColour(Colour4.FromHex("FC618F"), 400)`（`:83`）的起点色；该值写在 `osu.Game.Rulesets.Osu/*.cs` 里，可抄。 */
const BONUS_MAX_FLASH_COLOUR = 0xfc618f
const WHITE = 0xffffff

/**
 * bonus 读数（整圈数变化回调，`ArgonSpinner.cs:84-110`）。每次回调把缩放、透明度、颜色整体重置并重播，所以只看最近一次变化的时刻：
 *   - bonus 分 ≤ 0：回调直接返回，保持不可见（初值 alpha 0、缩放 1）；
 *   - 满额：文字 `MAX`，缩放 1.5 → 2.8（1000 ms OutQuint），颜色自 FC618F 400 ms 线性（线性 RGB 里）闪回白色，`FadeOutFromOne(500)`（线性）；
 *   - 否则：整数分，缩放 1.5 → 1（1000 ms OutQuint），`FadeOutFromOne(1500)`。
 */
export function argonBonusCounterAt(t: number, o: { changeMs: number | null; bonusScore: number; maxBonusScore: number }): ArgonBonusCounter {
  const out: MutableArgonBonusCounter = { text: '', scale: 1, alpha: 0, colour: WHITE }
  writeArgonBonusCounter(out, t, o.changeMs, o.bonusScore, o.maxBonusScore)
  return out
}

/** `argonBonusCounterAt` 的写入版：逐帧路径用，写进复用对象。 */
export function writeArgonBonusCounter(out: MutableArgonBonusCounter, t: number, changeMs: number | null, bonusScore: number, maxBonusScore: number): void {
  if (changeMs === null || bonusScore <= 0 || t < changeMs) {
    out.text = ''
    out.scale = 1
    out.alpha = 0
    out.colour = WHITE
    return
  }
  const u = t - changeMs
  if (bonusScore === maxBonusScore) {
    out.text = 'MAX'
    out.scale = tweenValue(1.5, 2.8, 0, 1000, EASE_OUT_QUINT, u)
    out.alpha = tweenValue(1, 0, 0, 500, EASE_NONE, u)
    out.colour = u >= 400 ? WHITE : lerpColourViaLinearRgb(BONUS_MAX_FLASH_COLOUR, WHITE, u / 400)
    return
  }
  out.text = String(bonusScore)
  out.scale = tweenValue(1.5, 1, 0, 1000, EASE_OUT_QUINT, u)
  out.alpha = tweenValue(1, 0, 0, 1500, EASE_NONE, u)
  out.colour = WHITE
}
