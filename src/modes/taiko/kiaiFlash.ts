// 18b 块 B3（票面更正 3、裁定 2、裁定 8；设计 notes-05 §2 块 B3）：Argon 逐音符 kiai 闪。
//
// 纯函数，只算数。拍的来源由调用方给（最近一次触发了闪的拍），本文件不 import `beatSync.ts`（裁定 8）。
//
// 官方出处（`pinned-b11b274d`）：
//   - `osu.Game.Rulesets.Taiko/Skinning/Argon/ArgonCirclePiece.cs`:
//       :22 pre_beat_transition_time = 80；:55 EarlyActivationMilliseconds = pre_beat_transition_time（拍提前 80 ms 触发）；
//       :24 kiai_flash_opacity = 0.15f；
//       :103-106 OnNewBeat：!effectPoint.KiaiMode 直接返回，非 kiai 拍不碰变换；
//       :108-109 只在 drawableHitObject.State == ArmedState.Idle（未判定）时闪；
//       :110-113 flash.FadeTo(0.15).Then().FadeOut(timingPoint.BeatLength × 0.75, OutSine)。
//   - `osu.Game/Graphics/Containers/BeatSyncedContainer.cs`:
//       :107-113 currentTrackTime = 时钟 + EarlyActivationMilliseconds；TimingPoint / EffectPoint 取 currentTrackTime 处的点；
//       :130-136 beatIndex 与拍长由 currentTrackTime 算出；:149-150 OnNewBeat 包在 BeginDelayedSequence(−TimeSinceLastBeat) 里，
//       所以变换落在拍时刻减去 80 ms 的那一刻。拍 b_k 的闪起点 f_k = b_k − 80。
//   - 连着两拍（框架替换规则，`osu.Framework/Graphics/Transforms/TargetGroupingTransformTracker.cs`）：
//       :242-253 AddTransform 删掉同属性的后继变换；:128-143 新变换激活时，对同属性的旧变换 u.Apply(t.StartTime) 后移除
//       （非可回退时 RemoveAt，:139-147）；:153-157 新变换从当前值读起点。
//     所以新拍的 FadeTo(0.15) 在 f_new 把 alpha 直接置为 0.15，旧拍的淡出在 f_new 被截断、不回到旧曲线。
//     本文件只接收最近一拍，旧拍的曲线因此自动不再出现；单测锁死这一点。
//   - 判定之后：白闪（hitTransform.ts）接管同一个 flash 层，它的 BeginAbsoluteSequence(HitStateUpdateTime) 替换掉拍闪的尾巴（:93-97）。

import { applyEasing } from '../../storyboard/easing.ts'

/** 框架 `Easing.OutSine` 序号（easing.ts 下标 16）。 */
const EASE_OUT_SINE = 16

/** 拍提前量（ArgonCirclePiece.cs:22、:55）。 */
export const KIAI_BEAT_EARLY_MS = 80
/** kiai 闪的起始 alpha（ArgonCirclePiece.cs:24）。 */
export const KIAI_FLASH_OPACITY = 0.15
/** 淡出时长占拍长的比例（ArgonCirclePiece.cs:113 `timingPoint.BeatLength * 0.75`）。 */
export const KIAI_FLASH_FADE_BEATS = 0.75

/** 一次触发了闪的拍：`timeMs` 是拍时刻 b_k，`beatLengthMs` 取自 b_k 处的 TimingControlPoint，`kiai` 取自 b_k 处的 EffectControlPoint。 */
export interface KiaiBeat {
  readonly timeMs: number
  readonly beatLengthMs: number
  readonly kiai: boolean
}

export interface KiaiFlashInput {
  /** 当前谱面时刻。 */
  readonly trackTimeMs: number
  /** 音符开始接收拍的时刻（入场）。拍的闪起点早于它时，这一拍不闪（ArgonCirclePiece 只在活着时收到拍）。 */
  readonly appearAtMs: number
  /** 判定时刻；未判定为 null。判定后由白闪接管（hitTransform.ts）。 */
  readonly judgedAtMs: number | null
  /**
   * 最近一次触发了闪的拍，必须是 kiai 拍（非 kiai 拍不碰变换，ArgonCirclePiece.cs:105-106，所以调用方要跳过它们，
   * 否则会把仍在进行的旧拍淡出误截断）。没有时传 null。
   */
  readonly latestBeat: KiaiBeat | null
}

/** 拍的闪起点 f_k = b_k − 80（ArgonCirclePiece.cs:22、:55）。 */
export function kiaiFlashStartMs(beatTimeMs: number): number {
  return beatTimeMs - KIAI_BEAT_EARLY_MS
}

/**
 * 逐音符 kiai 闪的 alpha（Argon，未判定）。
 * alpha(τ) = 0.15 · (1 − OutSine(τ / (0.75·BL)))，τ = t − f_k，τ ∈ [0, 0.75·BL)（ArgonCirclePiece.cs:110-113）。
 * 返回 0 的情形：没有 kiai 拍；拍的闪起点早于入场；拍的时刻已判定（非 Idle）；已判定（白闪接管）；超出淡出时长。
 */
export function kiaiFlashAlpha(input: KiaiFlashInput): number {
  const beat = input.latestBeat
  if (beat === null || !beat.kiai) return 0

  const f = kiaiFlashStartMs(beat.timeMs)
  if (f < input.appearAtMs) return 0
  if (input.judgedAtMs !== null && (f >= input.judgedAtMs || input.trackTimeMs >= input.judgedAtMs)) return 0

  const tau = input.trackTimeMs - f
  if (tau < 0) return 0
  const fadeMs = KIAI_FLASH_FADE_BEATS * beat.beatLengthMs
  if (tau >= fadeMs) return 0
  return KIAI_FLASH_OPACITY * (1 - applyEasing(EASE_OUT_SINE, tau / fadeMs))
}
