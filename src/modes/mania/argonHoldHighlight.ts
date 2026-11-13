// mania 长条按住高光（Argon 形状）的透明度与颜色。纯函数，不 import Pixi。
//
// 官方依据（pinned-b11b274d，参照树只读）：osu.Game.Rulesets.Mania/Skinning/Argon/ArgonHoldNoteHittingLayer.cs
//   - :20 Additive；:21 初始 Alpha = 0。
//   - :28-31 颜色：`AccentColour` 变化时 `Colour = accent.Lighten(0.2f).Opacity(0.3f)`。
//     Lighten 是 osu.Framework/Extensions/Color4Extensions/Color4Extensions.cs:106 `Multiply(colour, 1 + amount)`，
//     落到 :120-126 `Multiply(scalar)`：每个 RGB 通道 `Math.Min(1, c × scalar)`，alpha 不动。
//     Opacity(0.3f) 是 :50 `new Color4(R, G, B, a)`，即把颜色的 alpha 置为 0.3（不是乘）；
//     最终不透明度 = 层的 Alpha × 0.3。相乘是框架常规合成（绘制合成的代码未回源核），此处为推断。
//   - :35 `animation_length = 80`；:37 IsHitting 为真时 `ClearTransforms()`。ClearTransforms 只清掉未完成的
//     变换（Transformable.cs:181-185 读到 ClearTransformsAfter(−∞)，函数体未读完），按下时 Alpha 保持，此处为推断。
//   - :42 `synchronisedOffset = 2 × 80 − Time.Current % (2 × 80)`，即 160 − (按下时刻 % 160)。
//     按下时刻正好是 160 的倍数时 offset = 160，等到下一个倍数。
//   - :44-48 `BeginDelayedSequence(offset)` 之后 `FadeTo(1, 80, OutSine).Then().FadeTo(0.5, 80, InSine).Loop()`。
//     延迟期间 Alpha 保持按下时的值（推断：依赖上面 ClearTransforms 不改 Alpha）。第一段的起始值是按下那一刻的 Alpha；
//     Transform 的起始值在激活时读取（osu.Framework/Graphics/Transforms/Transformable.cs:396-399），
//     所以每次循环的第一段从上一段的终点 0.5 起步。
//   - :51-54 IsHitting 为假：`ClearTransforms()` 后 `FadeOut(80)`，默认 `Easing.None`（线性，
//     osu.Framework/Graphics/TransformableExtensions.cs:307）。从松手那一刻的 Alpha 起淡出。
//
// 缓动：`applyEasing`（src/storyboard/easing.ts）的序号 OutSine = 16、InSine = 15（与官方 osu.Framework/Graphics/Easing.cs 枚举序号一致）。

import { Easing, applyEasing } from '../../storyboard/easing.ts'

/** 同步栅格：一段 80 ms，一个周期 160 ms（ArgonHoldNoteHittingLayer.cs:35、:42）。 */
export const ARGON_HOLD_HIT_SEGMENT_MS = 80
export const ARGON_HOLD_HIT_PERIOD_MS = 2 * ARGON_HOLD_HIT_SEGMENT_MS

/** 颜色的 alpha 系数：`Opacity(0.3f)`（ArgonHoldNoteHittingLayer.cs:30）。 */
export const ARGON_HOLD_HIT_COLOUR_ALPHA = 0.3

/** 循环的低点（InSine 段终点）：`FadeTo(0.5f, …)`（ArgonHoldNoteHittingLayer.cs:47）。 */
const LOOP_TROUGH_ALPHA = 0.5

export interface ArgonHoldHitInput {
  /** 游玩时刻（毫秒）。 */
  readonly playTime: number
  /** 按下时刻（毫秒）。`playTime < pressTime` 不在定义域内，返回 `pressAlpha`。 */
  readonly pressTime: number
  /** 松手时刻；仍按住为 `null`。 */
  readonly releaseTime: number | null
  /** 按下那一刻层的 Alpha（新建的层为 0，ArgonHoldNoteHittingLayer.cs:21）。 */
  readonly pressAlpha: number
  /** 松手那一刻层的 Alpha。仅在 `releaseTime` 非空时有意义。 */
  readonly releaseAlpha: number
}

/**
 * 层的 Alpha（0..1），不含颜色的 0.3 系数。最终不透明度 = 本函数结果 × `ARGON_HOLD_HIT_COLOUR_ALPHA`。
 *
 * 一段按住（一次按下到一次松手）对应一次调用的输入。重按时，调用方把新的 `pressAlpha` 设为
 * 上一段松手时的 Alpha：官方 :37 的 ClearTransforms 之后新的按下从当前值起步（推断，见文件头）。
 */
export function argonHoldHitAlpha(input: ArgonHoldHitInput): number {
  const { playTime, pressTime, releaseTime, pressAlpha, releaseAlpha } = input

  if (releaseTime !== null && playTime >= releaseTime) {
    // :51-54 FadeOut(80)，线性（默认 Easing.None）。
    const since = playTime - releaseTime
    return releaseAlpha * Math.max(0, 1 - since / ARGON_HOLD_HIT_SEGMENT_MS)
  }

  // :42 offset = 160 − Time.Current % 160，起点 = 按下时刻 + offset。
  // JS 的 % 与 C# 一样取被除数的符号（截断），负的游玩时刻也逐字对齐官方。
  const start = pressTime + (ARGON_HOLD_HIT_PERIOD_MS - (pressTime % ARGON_HOLD_HIT_PERIOD_MS))

  if (playTime < start) return pressAlpha

  const elapsed = playTime - start
  const segment = Math.floor(elapsed / ARGON_HOLD_HIT_SEGMENT_MS)
  const progress = (elapsed - segment * ARGON_HOLD_HIT_SEGMENT_MS) / ARGON_HOLD_HIT_SEGMENT_MS

  if (segment % 2 === 0) {
    // 升段：OutSine 从起点升到 1（OutSine 序号 16）。第 0 段起点是按下时的 Alpha，之后起点是 0.5。
    const from = segment === 0 ? pressAlpha : LOOP_TROUGH_ALPHA
    return from + (1 - from) * applyEasing(Easing.OutSine, progress)
  }
  // 降段：InSine 从 1 降到 0.5（InSine 序号 15）。
  return 1 + (LOOP_TROUGH_ALPHA - 1) * applyEasing(Easing.InSine, progress)
}

/**
 * accent 的 `Lighten(0.2)`：RGB 各通道乘 1.2 截到 1，alpha 不动（Color4Extensions.cs:106、:120-126）。
 * 输入输出都是 [0, 1] 的 RGB 三元组。官方是 float 运算（1.2f），这里是 double，差约 1e-8。
 */
export function lightenAccent(rgb: readonly [number, number, number], amount = 0.2): [number, number, number] {
  const scalar = 1 + amount
  return [Math.min(1, rgb[0] * scalar), Math.min(1, rgb[1] * scalar), Math.min(1, rgb[2] * scalar)]
}
