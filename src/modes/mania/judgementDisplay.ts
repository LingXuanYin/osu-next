// mania 判定字的纯函数：文字、生存期、判定件的动画帧、件中心 y、Argon 的环。
//
// 照官方逐条对照（参照 pinned-b11b274d；缓动序号照 pinned-framework-2026.629.0）：
//   Argon 件 osu.Game.Rulesets.Mania/Skinning/Argon/ArgonJudgementPiece.cs
//   旧版件 osu.Game.Rulesets.Mania/Skinning/Legacy/LegacyManiaJudgementPiece.cs
// 规则表与检查点在 .scratch/rebuild/lane-reports-2026-10-01/20h-evidence/seg1/（notes-01、notes-03）。
//
// 纯 TypeScript：不 import Pixi，不碰 DOM 和 window。缓动复用 src/storyboard/easing.ts 的 applyEasing，不另写。
// 随机源由调用方注入（官方用 FW 的全局 RNG，不可复现）。

import { applyEasing } from '../../storyboard/easing.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import type { ScrollDirection } from './scrollDirection.ts'

/** 判定件的两支：Argon（内置目标外观）与旧版（皮肤有判定贴图时）。 */
export type JudgementFamily = 'argon' | 'legacy'

/**
 * 常数表。每个值旁注官方出处：行号 `:NN` 指它所在节标题里的文件（如 ArgonJudgementPiece.cs），
 * 缓动序号指 osu.Framework/Graphics/Easing.cs 的行。
 * 缓动序号是 applyEasing 的下标，与 osu.Framework/Graphics/Easing.cs 的声明顺序一一对应。
 */
export const JUDGEMENT_CONSTANTS = {
  // 缓动序号（osu.Framework/Graphics/Easing.cs:11-24；数值与 DefaultEasingFunction.cs 的分支对应）
  easeOut: 1, // Easing.cs:12，与 OutQuad 同式（DefaultEasingFunction.cs:50-52）
  easeIn: 2, // Easing.cs:13，与 InQuad 同式（DefaultEasingFunction.cs:46-48）
  easeInQuint: 12, // Easing.cs:23（DefaultEasingFunction.cs:81-82）
  easeOutQuint: 13, // Easing.cs:24（DefaultEasingFunction.cs:84-85）

  // Argon 件（ArgonJudgementPiece.cs）
  argonYOffset: 180, // :24 judgement_y_position = -180f；方向翻转见 :56-60
  argonTextScale: 1.4, // :84-86 JudgementText.ScaleTo(1.4, 1800, OutQuint)
  argonTextMs: 1800, // :86
  argonMissScaleFrom: 1.6, // :90 this.ScaleTo(1.6f)
  argonMissScaleMs: 100, // :91 this.ScaleTo(1, 100, Easing.In)
  argonMissDriftPx: 100, // :94 MoveToOffset(0, 100, 800, InQuint)：向下，不随方向
  argonMissMs: 800, // :94、:97
  argonMissRotationDeg: 40, // :97 RotateTo(40, 800, InQuint)
  argonFadeMs: 800, // :101 FadeOutFromOne(800)，线性；也是件的生存期（LifetimeEnd）
  ringTravel: 52, // :110
  ringThickness: 4, // :114
  ringSmallSize: 9, // :116
  ringLargeSize: 14, // :117
  ringTravelMeh: 0.3, // :131 travel *= 0.3f
  ringTravelOkGood: 0.6, // :137 travel *= 0.6f
  ringCountMeh: 3, // :130
  ringCountOkGood: 4, // :136
  ringCountSmallGreatPerfect: 4, // :142
  ringCountLargeGreatPerfect: 4, // :143
  ringStartRatio: 0.3, // :158 start_position_ratio
  ringFlyMs: 600, // :171 MoveTo(..., 600, OutQuint)
  ringFadeMs: 1000, // :174 FadeOutFromOne(1000, OutQuint)
  angleRangeDeg: 360, // :160 RNG.NextSingle(0, 360)，直接当弧度喂给 MathF.Cos/Sin（:164-165），照官方

  // 旧版件（LegacyManiaJudgementPiece.cs）
  legacyFieldHeight: 768, // :55 480f × POSITION_SCALE_FACTOR（LegacyManiaSkinConfiguration.cs:17 的 1.6）
  legacyFadeInMs: 20, // :73 FadeInFromZero(20, Easing.Out)
  legacyHoldMs: 160, // :74 Delay(160)，淡出于 180 ms 开始
  legacyFadeOutMs: 40, // :75 FadeOutFromOne(40, Easing.In)
  legacyLifetimeMs: 220, // :73-75，20 + 160 + 40；LifetimeEnd（notes-01 B2）
  legacyHitScaleStart: 0.8, // :90 animation.ScaleTo(0.8f)
  legacyHitScaleMid: 0.85, // :93 瞬时跳到 0.85
  legacyHitScaleSettle: 0.7, // :94 ScaleTo(0.7f, 40)
  legacyHitScaleEnd: 0.4, // :96 ScaleTo(0.4f, 40, Easing.In)
  legacyHitStepMs: 40, // :91、:94
  legacyHitHoldMs: 100, // :95 Delay(100)
  legacyHitEndMs: 40, // :96
  legacyMissScaleFrom: 1.2, // :83 animation.ScaleTo(1.2f)
  legacyMissMs: 100, // :83、:86（Easing.Out）

  // 帧长（ManiaLegacySkinTransformer.cs:198，frameLength: 1000 / 20d）
  legacyFrameMs: 1000 / 20,
} as const

const C = JUDGEMENT_CONSTANTS

/** 件的文字（不出判定字的结果返回 null）。长条本身与身体的判定（IgnoreHit、IgnoreMiss、ComboBreak）不出字。 */
export function judgementText(result: HitResult): 'PERFECT' | 'GREAT' | 'GOOD' | 'OK' | 'MEH' | 'MISS' | null {
  switch (result) {
    case HitResult.Perfect:
      return 'PERFECT'
    case HitResult.Great:
      return 'GREAT'
    case HitResult.Good:
      return 'GOOD'
    case HitResult.Ok:
      return 'OK'
    case HitResult.Meh:
      return 'MEH'
    case HitResult.Miss:
      return 'MISS'
    default:
      return null
  }
}

/** 件的生存期（相对 T0，即 judgementProcessedTimeMs；notes-01 B2）。 */
export function judgementLifetimeMs(family: JudgementFamily): number {
  return family === 'argon' ? C.argonFadeMs : C.legacyLifetimeMs
}

export interface JudgementFrame {
  /** 件的 scale。Argon Miss 从 1.6 缩到 1；其余为 1。 */
  readonly scale: number
  /** 文字或子件的 scale。Argon 命中：文字放大到 1.4；旧版：子件的分段缩放；其余为 1。 */
  readonly childScale: number
  /** 件的 alpha（乘在整件上）。 */
  readonly alpha: number
  /** 相对锚点的竖直偏移，屏幕 y 向下为正。只有 Argon Miss 漂移。 */
  readonly offsetY: number
  /** 件的旋转（度）。Miss 才转。 */
  readonly rotationDeg: number
  /** Argon 环的 alpha，与件的 alpha 相乘；其余为 0。 */
  readonly ringAlpha: number
  /** Argon 环的飞出进度：环中心 = 环的 distance × 此值（0.3 → 1）；其余为 0。 */
  readonly ringTravelFraction: number
}

/**
 * `JudgementFrame` 的可写形状：渲染器每个视觉持有一个，每帧用 `judgementFrameInto` 原地写它（不分配）。
 * 字段与 `JudgementFrame` 逐一相同，只是去掉了 readonly。
 */
export interface JudgementFrameOut {
  scale: number
  childScale: number
  alpha: number
  offsetY: number
  rotationDeg: number
  ringAlpha: number
  ringTravelFraction: number
}

/** 不出字的结果：不可见（alpha 0），七个字段全写。 */
function writeInvisible(out: JudgementFrameOut): void {
  out.scale = 1
  out.childScale = 1
  out.alpha = 0
  out.offsetY = 0
  out.rotationDeg = 0
  out.ringAlpha = 0
  out.ringTravelFraction = 0
}

/**
 * 判定件在 ageMs（相对 T0）时刻的动画状态。超过终点的时间钳在终值。
 * 不出判定字的结果返回不可见的帧（alpha 0）。每次调用分配一个新对象；每帧路径用 `judgementFrameInto`。
 */
export function judgementFrame(args: {
  result: HitResult
  family: JudgementFamily
  ageMs: number
  /** 旧版 Miss 的随机转角（度），由调用方注入。官方为 RNG.NextSingle(-5.73, 5.73)（LegacyManiaJudgementPiece.cs:86）。缺省 0。 */
  legacyMissRotationDeg?: number
}): JudgementFrame {
  const out: JudgementFrameOut = { scale: 1, childScale: 1, alpha: 0, offsetY: 0, rotationDeg: 0, ringAlpha: 0, ringTravelFraction: 0 }
  judgementFrameInto(out, args)
  return out
}

/**
 * `judgementFrame` 的原地版本：把同一份结果写进 `out`（七个字段全写），不分配。渲染器每帧用它，每个视觉持有一个 `out`。
 * 与 `judgementFrame` 逐值相同（同一个计算，只是写入的位置不同），`judgementDisplay.test.mts` 的既有断言照过。
 */
export function judgementFrameInto(
  out: JudgementFrameOut,
  args: {
    result: HitResult
    family: JudgementFamily
    ageMs: number
    legacyMissRotationDeg?: number
  },
): void {
  const { result, family } = args
  if (judgementText(result) === null) {
    writeInvisible(out)
    return
  }
  const t = Math.max(0, args.ageMs)
  const miss = result === HitResult.Miss
  if (family === 'argon') argonFrame(out, miss, t)
  else legacyFrame(out, miss, t, args.legacyMissRotationDeg ?? 0)
}


function argonFrame(out: JudgementFrameOut, miss: boolean, t: number): void {
  if (miss) {
    // scale：1.6 → 1，100 ms，In。
    const scaleK = applyEasing(C.easeIn, Math.min(t, C.argonMissScaleMs) / C.argonMissScaleMs)
    // 漂移 100 与转角 40 都是 InQuint(t/800)，不随方向。
    const k = applyEasing(C.easeInQuint, Math.min(t, C.argonMissMs) / C.argonMissMs)
    out.scale = C.argonMissScaleFrom + (1 - C.argonMissScaleFrom) * scaleK
    out.childScale = 1
    // 件 alpha：FadeOutFromOne(800)，线性。
    out.alpha = 1 - Math.min(t, C.argonFadeMs) / C.argonFadeMs
    out.offsetY = C.argonMissDriftPx * k
    out.rotationDeg = C.argonMissRotationDeg * k
    out.ringAlpha = 0
    out.ringTravelFraction = 0
    return
  }
  out.scale = 1
  // 文字：1 → 1.4，OutQuint(t/1800)。
  out.childScale = 1 + (C.argonTextScale - 1) * applyEasing(C.easeOutQuint, Math.min(t, C.argonTextMs) / C.argonTextMs)
  out.alpha = 1 - Math.min(t, C.argonFadeMs) / C.argonFadeMs
  out.offsetY = 0
  out.rotationDeg = 0
  // 环：alpha = 1 − OutQuint(t/1000)；位置比例 = 0.3 → 1，OutQuint(min(t,600)/600)。
  out.ringAlpha = 1 - applyEasing(C.easeOutQuint, Math.min(t, C.ringFadeMs) / C.ringFadeMs)
  out.ringTravelFraction = C.ringStartRatio + (1 - C.ringStartRatio) * applyEasing(C.easeOutQuint, Math.min(t, C.ringFlyMs) / C.ringFlyMs)
}

function legacyFrame(out: JudgementFrameOut, miss: boolean, t: number, missRotationDeg: number): void {
  out.scale = 1
  out.alpha = legacyAlpha(t)
  out.offsetY = 0
  out.ringAlpha = 0
  out.ringTravelFraction = 0
  if (miss) {
    // 子件 scale 1.2 → 1，转角 R × Out(t/100)（同一条 Out 曲线，LegacyManiaJudgementPiece.cs:83、:86）。
    const k = applyEasing(C.easeOut, Math.min(t, C.legacyMissMs) / C.legacyMissMs)
    out.childScale = C.legacyMissScaleFrom + (1 - C.legacyMissScaleFrom) * k
    out.rotationDeg = missRotationDeg * k
    return
  }
  out.childScale = legacyHitChildScale(t)
  out.rotationDeg = 0
}

/** 旧版件的件 alpha：OutQuad 淡入 20 ms、保持到 180 ms、In 淡出 40 ms（LegacyManiaJudgementPiece.cs:73-75）。 */
function legacyAlpha(t: number): number {
  if (t < C.legacyFadeInMs) return applyEasing(C.easeOut, t / C.legacyFadeInMs)
  const fadeOutStart = C.legacyFadeInMs + C.legacyHoldMs
  if (t < fadeOutStart) return 1
  if (t < C.legacyLifetimeMs) return 1 - applyEasing(C.easeIn, (t - fadeOutStart) / C.legacyFadeOutMs)
  return 0
}

/**
 * 旧版命中的子件 scale（LegacyManiaJudgementPiece.cs:90-96）：
 * 0.8 → 1 线性 40 ms；40 ms 瞬时 0.85；→ 0.7 线性 40 ms；保持 100 ms；→ 0.4 In 40 ms。
 */
function legacyHitChildScale(t: number): number {
  const step = C.legacyHitStepMs
  if (t < step) return C.legacyHitScaleStart + (1 - C.legacyHitScaleStart) * (t / step)
  const settleStart = 2 * step
  if (t < settleStart) return C.legacyHitScaleMid + (C.legacyHitScaleSettle - C.legacyHitScaleMid) * ((t - step) / step)
  const endStart = settleStart + C.legacyHitHoldMs
  if (t < endStart) return C.legacyHitScaleSettle
  if (t < C.legacyLifetimeMs) {
    return C.legacyHitScaleSettle + (C.legacyHitScaleEnd - C.legacyHitScaleSettle) * applyEasing(C.easeIn, (t - endStart) / C.legacyHitEndMs)
  }
  return C.legacyHitScaleEnd
}

/** 旧版判定图的帧序号：每 50 ms 一帧，循环播放（ManiaLegacySkinTransformer.cs:198）。 */
export function legacyFrameIndex(ageMs: number, frameCount: number): number {
  if (frameCount <= 0) return 0
  return Math.floor(Math.max(0, ageMs) / C.legacyFrameMs) % frameCount
}

/**
 * 件中心的 y（内容框坐标，逻辑单位，y 向下）。
 * Argon：锚点在判定线上（Down）或下（Up）180 处（ArgonJudgementPiece.cs:56-60）。
 * 旧版（LegacyManiaJudgementPiece.cs:50-66）：hitPositionFromTop = 768 − hitPosition；scorePosition 大于它的一半时，Down 锚在判定区底边
 * （内容框高 − hitPosition，`HitPositionPaddedContainer.cs:39-41`）、Y = scorePosition − hitPositionFromTop，Up 锚在判定区顶边（hitPosition）、
 * Y = hitPositionFromTop − scorePosition；否则 Down 锚在顶（0）、Y = scorePosition，Up 锚在底（内容框高）、Y = −scorePosition。
 * 旧版舞台留白为 0，判定区铺满内容框。内容框高 768 时四支都化简为 Down = scorePosition、Up = 768 − scorePosition（hitPosition 消掉）；
 * 48i 起内容框照官方填满画布，高度可以不是 768，按锚点各自跟着内容框走。
 */
export function judgementCentreY(args: {
  direction: ScrollDirection
  family: JudgementFamily
  hitLineY: number
  /** 旧版用：ScorePosition（768 框架）。缺省 0，照官方 `?? 0`（LegacyManiaJudgementPiece.cs:53）。 */
  scorePosition?: number
  /** 旧版用：内容框高（逻辑单位）。缺省 768。 */
  frameHeight?: number
  /** 旧版用：HitPosition（距 768 框架底边，`LegacyManiaJudgementPiece.cs:52`）。缺省 0，照官方 `?? 0`。 */
  hitPosition?: number
}): number {
  const down = args.direction === 'down'
  if (args.family === 'argon') {
    return down ? args.hitLineY - C.argonYOffset : args.hitLineY + C.argonYOffset
  }
  const scorePosition = args.scorePosition ?? 0
  const frameHeight = args.frameHeight ?? C.legacyFieldHeight
  const hitPositionFromTop = C.legacyFieldHeight - (args.hitPosition ?? 0)
  if (scorePosition > hitPositionFromTop / 2) {
    return down ? frameHeight - C.legacyFieldHeight + scorePosition : C.legacyFieldHeight - scorePosition
  }
  return down ? scorePosition : frameHeight - scorePosition
}

/** Argon 的一个环。angleRad 是官方直接喂给 cos/sin 的值（弧度，照官方不换算）；distance 是飞出的终点距离。 */
export interface JudgementRing {
  readonly angleRad: number
  readonly distance: number
  readonly size: number
  readonly thickness: number
}

/**
 * Argon 的环（ArgonJudgementPiece.cs:127-151）。只有 Meh、Ok、Good、Great、Perfect 有环，其余返回空数组。
 * 每个环先取一次 randomUnit 算角度，再取一次算距离（:160-161，顺序照官方）；小环在前，大环在后。
 */
export function judgementRings(args: { result: HitResult; randomUnit: () => number }): ReadonlyArray<JudgementRing> {
  const spec = ringSpec(args.result)
  if (spec === null) return []
  const rings: JudgementRing[] = []
  const add = (size: number): void => {
    // RNG.NextSingle(0, 360) = 360 × u
    const angleRad = C.angleRangeDeg * args.randomUnit()
    // RNG.NextSingle(travel / 2, travel) = travel/2 + (travel − travel/2) × u
    const half = spec.travel / 2
    const distance = half + (spec.travel - half) * args.randomUnit()
    rings.push({ angleRad, distance, size, thickness: C.ringThickness })
  }
  for (let i = 0; i < spec.small; i++) add(C.ringSmallSize)
  for (let i = 0; i < spec.large; i++) add(C.ringLargeSize)
  return rings
}

function ringSpec(result: HitResult): { travel: number; small: number; large: number } | null {
  switch (result) {
    case HitResult.Meh:
      return { travel: C.ringTravel * C.ringTravelMeh, small: C.ringCountMeh, large: 0 }
    case HitResult.Ok:
    case HitResult.Good:
      return { travel: C.ringTravel * C.ringTravelOkGood, small: C.ringCountOkGood, large: 0 }
    case HitResult.Great:
    case HitResult.Perfect:
      return { travel: C.ringTravel, small: C.ringCountSmallGreatPerfect, large: C.ringCountLargeGreatPerfect }
    default:
      return null
  }
}
