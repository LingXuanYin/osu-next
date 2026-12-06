// 39m：osu 导入旧版皮肤时的打击反馈曲线与规则（纯函数，不 import Pixi、不碰 DOM）。渲染层只做映射。
//
// 出处全部是官方 `pinned-b11b274d`（osu.Game.Rulesets.Osu、osu.Game）或 `pinned-framework-2026.629.0` 的 file:line，读原文核过：
//   命中后变换      `osu.Game.Rulesets.Osu/Skinning/Legacy/LegacyMainCirclePiece.cs:160-193`
//   kiai 闪         `osu.Game/Skinning/LegacyKiaiFlashingDrawable.cs:23-55`、`LegacyMainCirclePiece.cs:135-148`、`osu.Game/Graphics/Containers/BeatSyncedContainer.cs:107-150`
//   旧式判定        `osu.Game/Skinning/LegacyJudgementPieceOld.cs:38-101`
//   新式判定        `osu.Game/Skinning/LegacyJudgementPieceNew.cs:26-109`、粒子 `osu.Game/Graphics/ParticleExplosion.cs`
//   tick / 尾命中   `osu.Game.Rulesets.Osu/Skinning/Legacy/LegacyJudgementPieceSliderTickHit.cs:13-21`
//   跟随圈          `osu.Game.Rulesets.Osu/Skinning/Legacy/LegacyFollowCircle.cs:23-58`、`FollowCircle.cs:34-116`
//   帧动画          `osu.Game/Skinning/LegacySkinExtensions.cs:22-56`、`:187-240`、framework `Animations/Animation.cs`、`AnimationClockComposite.cs:84-99`
//   判定光（48w）   `osu.Game.Rulesets.Osu/Objects/Drawables/DrawableOsuJudgement.cs:73-87`、`SkinnableLighting.cs:41-47`
//
// 单位：时间毫秒（谱面时间）；长度是物件 osu!px（调用方乘物件缩放与画布缩放）；透明度 0..1；缩放为倍数；角度为度。
// 「过渡」语义同 `osuFeedbackCurves.ts` 头注释（framework 的 `Transform` 与 `TargetGroupingTransformTracker`）。缓动序号照抄 framework 的 `Easing` 枚举。

import type { ControlPointInfo } from '../../beatmap/controlPoints.ts'
import { HitResult, isHit, isMiss, isTick } from '../../scoring/hitResult.ts'
import { latestTriggeredBeat } from '../../shell/beatSync.ts'
import { evalSegments, tweenValue, type FollowCircleEventKind, type FollowCircleStep, type KiaiBeat, type TweenSegment } from './osuFeedbackCurves.ts'
import { Easing } from '../../storyboard/easing.ts'

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v)

// ---------------------------------------------------------------------------------------------
// 命中圈命中后的变换（`LegacyMainCirclePiece.updateStateTransforms`）
// ---------------------------------------------------------------------------------------------

/** `:162` `legacy_fade_duration = 240`。 */
export const LEGACY_HIT_FADE_MS = 240
/** `:170`、`:173` `ScaleTo(1.4f, 240, Easing.Out)`。 */
export const LEGACY_HIT_SCALE = 1.4
/** `:181` 版本 > 2.0 的数字只淡出 `legacy_fade_duration / 4`。 */
export const LEGACY_NUMBER_SHORT_FADE_MS = LEGACY_HIT_FADE_MS / 4

export interface LegacyHitCircleState {
  /** 圆（`CircleSprite`）与 overlay 同一条：`FadeOut(240)` 线性、`ScaleTo(1.4, 240, Out)`。 */
  bodyAlpha: number
  bodyScale: number
  numberAlpha: number
  numberScale: number
}

/**
 * 命中后（`ArmedState.Hit`，从 `HitStateUpdateTime` 起）圆、overlay、数字在 `tMs` 的透明度与缩放（相对物件自己的缩放）。
 * 数字按皮肤 `Version`（`:177-179` `legacyVersion > 1.0m`；皮肤链不答版本时 `null > 1.0m` 为假，走旧版那一支，调用方传 `undefined`）：
 * 大于 1.0 只淡出 60 ms，不缩放；否则与圆一起 240 ms 淡出并放大到 1.4（`:183-186`）。
 */
export function writeLegacyHitCircle(out: LegacyHitCircleState, hitMs: number, version: number | undefined, tMs: number, hitAnimations = true): void {
  out.bodyAlpha = tweenValue(1, 0, hitMs, LEGACY_HIT_FADE_MS, Easing.None, tMs)
  out.bodyScale = tweenValue(1, LEGACY_HIT_SCALE, hitMs, LEGACY_HIT_FADE_MS, Easing.Out, tMs)
  if (version !== undefined && version > 1.0) {
    // 设置「打击动画」关时这一段被绕过（e643ee3 `LegacyMainCirclePiece.cs:177-190`，#10 A4）：数字这一层不动，只随整个圆圈的 60 ms 淡出一起消失。
    out.numberAlpha = hitAnimations ? tweenValue(1, 0, hitMs, LEGACY_NUMBER_SHORT_FADE_MS, Easing.None, tMs) : 1
    out.numberScale = 1
  } else {
    out.numberAlpha = out.bodyAlpha
    out.numberScale = out.bodyScale
  }
}

export function legacyHitCircleAt(hitMs: number, version: number | undefined, tMs: number, hitAnimations = true): LegacyHitCircleState {
  const out: LegacyHitCircleState = { bodyAlpha: 1, bodyScale: 1, numberAlpha: 1, numberScale: 1 }
  writeLegacyHitCircle(out, hitMs, version, tMs, hitAnimations)
  return out
}

// ---------------------------------------------------------------------------------------------
// 命中圈的 kiai 闪（`LegacyKiaiFlashingDrawable`）
// ---------------------------------------------------------------------------------------------

/** `LegacyKiaiFlashingDrawable.cs:23` `flash_opacity = 0.3f`。 */
export const LEGACY_KIAI_FLASH_OPACITY = 0.3
/** `:54` `FadeOut(Math.Max(80, BeatLength − 80), OutSine)`。 */
export const LEGACY_KIAI_MIN_FADE_MS = 80

/** 一拍的闪光：拍点处瞬时到 0.3（`:51` `FadeTo(flash_opacity)` 没有时长），随即 `max(80, 拍长 − 80)` ms OutSine 淡到 0。早于拍点为 0。 */
function legacyKiaiFall(beat: KiaiBeat, tMs: number): number {
  if (tMs < beat.timeMs) return 0
  const span = Math.max(LEGACY_KIAI_MIN_FADE_MS, beat.beatLengthMs - LEGACY_KIAI_MIN_FADE_MS)
  return tweenValue(LEGACY_KIAI_FLASH_OPACITY, 0, beat.timeMs, span, Easing.OutSine, tMs)
}

/**
 * 闪光副本在 `tMs` 的透明度。`BeatSyncedContainer` 没有提前量（`EarlyActivationMilliseconds` 缺省 0，`LegacyKiaiFlashingDrawable` 没设），
 * 每拍在 `OnNewBeat` 里（`:48-49`）：不在 kiai 就什么都不做；在 kiai 就开一条 `FadeTo(0.3).Then().FadeOut(...)`。
 * 新拍的瞬时 `FadeTo(0.3)` 把前一拍的淡出顶掉，所以拍点之后的值只取决于最近一个 kiai 拍；最近一拍不是 kiai 时，更早那个 kiai 拍的淡出照常走完
 * （`TargetGroupingTransformTracker.cs:121-151`：只有新过渡才切断旧过渡，什么都不做的拍不动它）。
 * 与 Argon 的 `kiaiFlashAlpha`（峰值 0.25、提前 80 ms、OutQuint 淡入）是两套互不影响的曲线。
 *
 * @param latest 最近一次触发的那一拍（拍点不晚于 `tMs`）
 * @param previous 它之前的那一拍，没有则为 null（拍长 ≥ 80 时，更早的拍的淡出必已结束）
 */
export function legacyKiaiFlashAlpha(tMs: number, latest: KiaiBeat, previous: KiaiBeat | null): number {
  if (latest.kiai) return legacyKiaiFall(latest, tMs)
  if (previous !== null && previous.kiai) return legacyKiaiFall(previous, tMs)
  return 0
}

/** 按谱面在 `tMs` 的拍算闪光透明度（`beatSync.ts` 的 `latestTriggeredBeat`，提前量 0）。暂停时调用方不要用（官方暂停时按非 kiai，`BeatSyncedContainer.cs:119-122`）。 */
export function legacyKiaiFlashAlphaAt(controlPoints: ControlPointInfo, tMs: number): number {
  const latest = latestTriggeredBeat(controlPoints, tMs, 0)
  const before = latestTriggeredBeat(controlPoints, latest.beatTimeMs - 1e-6, 0)
  return legacyKiaiFlashAlpha(
    tMs,
    { timeMs: latest.beatTimeMs, beatLengthMs: latest.beatLengthMs, kiai: latest.kiai },
    { timeMs: before.beatTimeMs, beatLengthMs: before.beatLengthMs, kiai: before.kiai },
  )
}

/**
 * kiai 色（`LegacyMainCirclePiece.cs:137-144`）：`add = max(25, 300 − R − G − B)`，每通道 `min(255, c + add)`。
 * 官方的 R、G、B 是 float 的 `Color4` 通道，`(int)(R * 255)` 与 `(byte)(R * 255)` 是 float32 乘法后向零取整，这里同样用 `Math.fround` 复现（连击色通道是 0..255 的整数，
 * `c / 255f * 255f` 在 float32 里偶尔差一个 ulp、取整后少 1）。
 */
export function legacyKiaiTint(rgb: { readonly r: number; readonly g: number; readonly b: number }): { r: number; g: number; b: number } {
  const channel = (c: number): number => Math.trunc(Math.fround(Math.fround(c / 255) * 255))
  const r = channel(rgb.r)
  const g = channel(rgb.g)
  const b = channel(rgb.b)
  const add = Math.max(25, 300 - r - g - b)
  return { r: Math.min(r + add, 255), g: Math.min(g + add, 255), b: Math.min(b + add, 255) }
}

/**
 * 闪光副本最终显示的颜色：副本自己的 `Colour` 是 kiai 色（`KiaiGlowColour`，`LegacyKiaiFlashingDrawable.cs:15-19`），而它的父层 `CircleSprite` 的 `Colour` 是连击色
 * （`LegacyMainCirclePiece.cs:146`），framework 里子层颜色与父层逐通道相乘（`Drawable.cs:1654` `ApplyChild`），所以屏上是 连击色 × kiai 色 / 255。
 */
export function legacyKiaiFlashColour(accent: { readonly r: number; readonly g: number; readonly b: number }): { r: number; g: number; b: number } {
  const k = legacyKiaiTint(accent)
  return { r: Math.round((accent.r * k.r) / 255), g: Math.round((accent.g * k.g) / 255), b: Math.round((accent.b * k.b) / 255) }
}

// ---------------------------------------------------------------------------------------------
// 帧动画（`GetAnimation`、`TextureAnimation`）
// ---------------------------------------------------------------------------------------------

/** `LegacySkinExtensions.SIXTY_FRAME_TIME`：不读 `skin.ini` 帧率的动画（判定贴图）一帧 1000 / 60 ms。 */
export const LEGACY_SIXTY_FRAME_MS = 1000 / 60

/**
 * 读 `skin.ini` 帧率的动画（跟随点、跟随圈：`applyConfigFrameRate = true`）的帧长（`LegacySkinExtensions.cs:227-240`）：
 * `AnimationFramerate` 大于 0 时 1000 / 值，否则 1000 / 帧数。`raw` 是 `skin.ini` 里的原字符串（`getConfig('AnimationFramerate')`）。
 */
export function legacyFrameLengthMs(frameCount: number, raw: string | undefined): number {
  const rate = raw === undefined ? NaN : Number(raw)
  if (Number.isFinite(rate) && rate > 0) return 1000 / rate
  return 1000 / frameCount
}

/**
 * 滑条球逐帧动画的帧长（`LegacySliderBall.cs:118-120`）：`max(0.15 / 滑条速度 × SIXTY_FRAME_TIME, SIXTY_FRAME_TIME)`。速度是 `HitObject.Velocity`（osu 像素 / ms）；
 * 与 `AnimationFramerate` 无关（球的帧是 `AddFrame(texture, frameDelay)` 逐帧给的时长，不走 `getFrameLength`）。
 */
export function legacySliderBallFrameLengthMs(velocityPxPerMs: number): number {
  return Math.max((0.15 / velocityPxPerMs) * LEGACY_SIXTY_FRAME_MS, LEGACY_SIXTY_FRAME_MS)
}

/**
 * 帧动画在 `tMs` 显示第几帧（0 起）。官方 `PlaybackPosition`（`AnimationClockComposite.cs:84-99`）：循环时 `位置 % 总长`，再夹进 `[0, 总长]`；
 * 帧由 `位置` 落在哪一帧的 `[起, 止)` 里定（`Animation.cs:132-155`），帧等长时就是 `floor(位置 / 帧长)`，不循环时停在最后一帧。
 * `startMs`：动画的起点（位置 0 的谱面时刻）。
 */
export function legacyAnimationFrameIndex(tMs: number, startMs: number, frameCount: number, frameLengthMs: number, loop: boolean): number {
  if (frameCount <= 1) return 0
  const total = frameCount * frameLengthMs
  let position = tMs - startMs
  if (loop) position %= total
  position = Math.min(Math.max(position, 0), total)
  return Math.min(frameCount - 1, Math.floor(position / frameLengthMs))
}

// ---------------------------------------------------------------------------------------------
// 旧式 / 新式判定（`LegacyJudgementPieceOld`、`LegacyJudgementPieceNew`）
// ---------------------------------------------------------------------------------------------

const FADE_IN_MS = 120 // LegacyJudgementPieceOld.cs:44、LegacyJudgementPieceNew.cs:78
const FADE_OUT_DELAY_MS = 500
const FADE_OUT_MS = 600

/** 一条判定的最长寿命：淡入 120 之后 500 ms 起 600 ms 淡出（`LegacyJudgementPieceOld.cs:48-49`）。 */
export const LEGACY_JUDGEMENT_LIFETIME_MS = FADE_OUT_DELAY_MS + FADE_OUT_MS
/** 漏接 tick / 尾（`isMissedTick`）的淡出提前 250 ms 开始（`:65` `Delay(fade_out_delay / 2)`），把默认的 500 ms 起的那条顶掉（`TargetGroupingTransformTracker.cs:225-232`：加入新过渡时同属性、起点更晚的旧过渡被删）。 */
const MISSED_TICK_FADE_OUT_DELAY_MS = FADE_OUT_DELAY_MS / 2

/** 官方 `IsMiss() && != Miss`（`LegacyJudgementPieceOld.cs:99`）：漏接的 tick / 折返 / 尾。 */
export function isMissedTickResult(result: HitResult): boolean {
  return isMiss(result) && result !== HitResult.Miss
}

export interface LegacyJudgementPieceState {
  alpha: number
  scale: number
  /** 相对判定位置的纵向位移（osu 单位，向下为正）。 */
  offsetY: number
  rotationDeg: number
}

export interface LegacyJudgementOldParams {
  readonly result: HitResult
  /** 皮肤链的 `Version`（`:57`）；不答为 `undefined`（`null > 1.0m` 为假）。 */
  readonly version: number | undefined
  /** 出生时抽的 miss 旋转角（官方 `RNG.NextSingle(-8.6f, 8.6f)`，`:78`），度。 */
  readonly rotationDeg: number
  /** 判定动画是不是多帧（`IFramedAnimation.FrameCount > 1`）：多帧时不播缩放、旋转、位移（`:52`），淡入淡出照播。 */
  readonly multiFrame: boolean
  /** `forceTransforms`（`:21`）：新式判定叠的那层临时旧式显示以 true 构造，多帧动画下照样播缩放。 */
  readonly forceTransforms: boolean
  /** 非 miss 缩放时间线的终点（`finalScale`，`:20`）：旧式 1，新式叠层 1.05。 */
  readonly finalScale: number
}

/** 淡入 120 ms（`FadeInFromZero`，`:48`）+ 淡出 600 ms（`Delay(500).FadeOut(600)`，`:49`；漏接 tick / 尾提前到 250 ms 起，`:65`）。`dt` = 距判定的毫秒数。 */
export function legacyJudgementAlpha(dt: number, missedTick: boolean): number {
  const fadeOutStart = missedTick ? MISSED_TICK_FADE_OUT_DELAY_MS : FADE_OUT_DELAY_MS
  if (dt < fadeOutStart) return tweenValue(0, 1, 0, FADE_IN_MS, Easing.None, dt)
  return tweenValue(1, 0, fadeOutStart, FADE_OUT_MS, Easing.None, dt)
}

/** 非 miss 的缩放时间线（`:87-95`）：0.6 →（96 ms）1.1，停到 120，→（24 ms）0.9，跳到 0.95，→（24 ms）最终缩放；t = 0.8、1.0、1.2、1.4 个 120 ms。 */
function legacyOldHitScale(dt: number, finalScale: number): number {
  if (dt < FADE_IN_MS * 0.8) return tweenValue(0.6, 1.1, 0, FADE_IN_MS * 0.8, Easing.None, dt)
  if (dt < FADE_IN_MS) return 1.1
  if (dt < FADE_IN_MS * 1.2) return tweenValue(1.1, 0.9, FADE_IN_MS, FADE_IN_MS * 0.2, Easing.None, dt)
  return tweenValue(0.95, finalScale, FADE_IN_MS * 1.2, FADE_IN_MS * 0.2, Easing.None, dt)
}

/**
 * 旧式判定在距判定 `dt` ms 时的状态（`LegacyJudgementPieceOld.PlayAnimation`）。
 *   - 非 miss：缩放 `legacyOldHitScale`。
 *   - `Miss`：缩放 1.6 → 1（100 ms In）；版本 > 1.0 时纵向 −5、再向下 80（1100 ms In）；旋转 0 → r（120 ms）→ 2r（再 980 ms In）。
 *   - 漏接 tick / 尾：缩放 1.2 → 1（100 ms In），没有位移也没有旋转，淡出提前到 250 ms 起。
 * 多帧动画且不强制变换时只有透明度。
 */
export function writeLegacyJudgementOld(out: LegacyJudgementPieceState, p: LegacyJudgementOldParams, dt: number): void {
  const missedTick = isMissedTickResult(p.result)
  out.alpha = legacyJudgementAlpha(dt, missedTick)
  out.scale = 1
  out.offsetY = 0
  out.rotationDeg = 0
  if (p.multiFrame && !p.forceTransforms) return
  if (isMiss(p.result)) {
    if (missedTick) {
      out.scale = tweenValue(1.2, 1, 0, 100, Easing.In, dt)
      return
    }
    out.scale = tweenValue(1.6, 1, 0, 100, Easing.In, dt)
    if (p.version !== undefined && p.version > 1.0) out.offsetY = tweenValue(-5, 75, 0, FADE_OUT_DELAY_MS + FADE_OUT_MS, Easing.In, dt)
    const r = p.rotationDeg
    out.rotationDeg = dt < FADE_IN_MS ? tweenValue(0, r, 0, FADE_IN_MS, Easing.None, dt) : tweenValue(r, r * 2, FADE_IN_MS, FADE_OUT_DELAY_MS + FADE_OUT_MS - FADE_IN_MS, Easing.In, dt)
    return
  }
  out.scale = legacyOldHitScale(dt, p.finalScale)
}

/** 新式判定主体的缩放（`LegacyJudgementPieceNew.PlayAnimation` `:100-106`）：0.9 → 1.05 历时 500 + 600 = 1100 ms（线性，所有结果同一条）；多帧动画不播（`:97`）。 */
export function legacyJudgementNewMainScale(dt: number, multiFrame: boolean): number {
  if (multiFrame) return 1
  return tweenValue(0.9, 1.05, 0, FADE_OUT_DELAY_MS + FADE_OUT_MS, Easing.None, dt)
}

/** 新式判定整体的透明度（`:82-83`）：同旧式，淡入 120、500 ms 后 600 ms 淡出。 */
export function legacyJudgementNewAlpha(dt: number): number {
  return legacyJudgementAlpha(dt, false)
}

/** 新式判定非 miss 时叠的那层临时旧式显示的最终缩放（`:56`）。 */
export const LEGACY_JUDGEMENT_OVERLAY_FINAL_SCALE = 1.05

/**
 * 叠层自己的透明度（`:86-94`）：`Hide()` 置 0，再 `Delay(−16).FadeTo(0.5, 56, Out).Then().FadeOut(300)`——
 * 起点提前 16 ms，到 `dt = 40` 升到 0.5，然后线性淡出 300 ms。它自己的淡入淡出（`PlayAnimation` 里那两条）已被这两条同属性的新过渡顶掉。
 * 屏上还要乘新式判定整体的透明度（父层）。
 */
export function legacyJudgementOverlayAlpha(dt: number): number {
  if (dt < 40) return tweenValue(0, 0.5, -16, 56, Easing.Out, dt)
  return tweenValue(0.5, 0, 40, 300, Easing.None, dt)
}

/** 叠层的缩放：就是旧式非 miss 的时间线，最终缩放 1.05（`forceTransforms` 为真，多帧动画下也播，`:97` 之前已调用）。 */
export function legacyJudgementOverlayScale(dt: number): number {
  return legacyOldHitScale(dt, LEGACY_JUDGEMENT_OVERLAY_FINAL_SCALE)
}

// ---------------------------------------------------------------------------------------------
// 新式判定的粒子爆（`ParticleExplosion`）
// ---------------------------------------------------------------------------------------------

/** `LegacyJudgementPieceNew.cs:44` `new ParticleExplosion(texture, 150, 1600)`，`:46` 区域 140 × 140。 */
export const LEGACY_PARTICLE_COUNT = 150
export const LEGACY_PARTICLE_DURATION_MS = 1600
export const LEGACY_PARTICLE_AREA = 140
/** `:74` `BeginDelayedSequence(−100)`：粒子从判定前 100 ms 的位置起播，打散成团。 */
export const LEGACY_PARTICLE_HEAD_START_MS = 100

export interface LegacyParticleSpec {
  /** 终点距中心（占区域的比例，0..0.5）。 */
  distance: number
  /** 这颗粒子自己的行程时长（ms）。 */
  durationMs: number
  /** 方向（弧度）。 */
  direction: number
}

/** 抽一颗粒子（`ParticleExplosion.cs:ParticlePart`，顺序是距离、时长、方向）。`random` 返回 [0, 1)。 */
export function drawLegacyParticle(random: () => number, out: LegacyParticleSpec): void {
  out.distance = random() * 0.5
  out.durationMs = LEGACY_PARTICLE_DURATION_MS / 3 + random() * (LEGACY_PARTICLE_DURATION_MS - LEGACY_PARTICLE_DURATION_MS / 3)
  out.direction = random() * Math.PI * 2
}

/**
 * 一颗粒子在距判定 `dt` ms 时相对区域中心的偏移（osu 单位）与透明度。粒子时间 = `dt` + 100（起播提前 100 ms）；
 * 行程进度 = `夹(时间 / 自己的时长)`，位置 = 中心 + 距离 × 进度 × (sin 方向, cos 方向) × 140；透明度 = (1 − 进度) × 整体 `FadeOutFromOne(1600)` 的线性淡出（`Restart` 里同一段延迟序列里起的，同样早 100 ms）。
 * 整体透明度之外，屏上还要乘新式判定整体的透明度（`DrawColourInfo.Colour.MultiplyAlpha`，父层的淡入淡出）。
 */
export function writeLegacyParticle(out: { x: number; y: number; alpha: number }, spec: LegacyParticleSpec, dt: number): void {
  const time = dt + LEGACY_PARTICLE_HEAD_START_MS
  const progress = clamp01(time / spec.durationMs)
  const travelled = spec.distance * progress
  out.x = travelled * Math.sin(spec.direction) * LEGACY_PARTICLE_AREA
  out.y = travelled * Math.cos(spec.direction) * LEGACY_PARTICLE_AREA
  out.alpha = (1 - progress) * (1 - clamp01(time / LEGACY_PARTICLE_DURATION_MS))
}

// ---------------------------------------------------------------------------------------------
// 滑条 tick / 尾命中（`LegacyJudgementPieceSliderTickHit`）
// ---------------------------------------------------------------------------------------------

/** `:16-18`：向上位移 10（300 ms Out），随后 60 ms 淡出。没有淡入。 */
export const LEGACY_TICK_HIT_LIFETIME_MS = 360

export function writeLegacyTickHit(out: { alpha: number; offsetY: number }, dt: number): void {
  out.offsetY = -10 * tweenValue(0, 1, 0, 300, Easing.Out, dt)
  out.alpha = tweenValue(1, 0, 300, 60, Easing.None, dt)
}

// ---------------------------------------------------------------------------------------------
// 判定光（48w：皮肤元素 `lighting`，`DrawableOsuJudgement.Lighting`）
// ---------------------------------------------------------------------------------------------

/** 判定光整条曲线的长度：淡入 200 + 保持 200 + 淡出 1000（`DrawableOsuJudgement.cs:83`；`:86` 官方把判定的 `LifetimeEnd` 延到 `Lighting.LatestTransformEndTime`，即这个 1400）。 */
export const JUDGEMENT_LIGHTING_LIFETIME_MS = 1400

/**
 * 判定光在距判定 `dt` ms 时的透明度与缩放（`DrawableOsuJudgement.cs:73-87`）。「命中光效」设置关时官方只把 `Alpha` 置 0、不播任何过渡（`:77-79`），这里返回 `false`、不写输出。
 *   - 缩放：`ScaleTo(0.8f).ScaleTo(1.2f, 600, Easing.Out)`（`:82`）。
 *   - 透明度：`FadeIn(200).Then().Delay(200).FadeOut(1000)`（`:83`）：[0, 200] 0 → 1，[200, 400] 保持，[400, 1400] 1 → 0，线性。
 * 还没到判定时刻（`dt < 0`）也返回 `false`；超过 1400 ms 透明度为 0、缩放 1.2（调用方按 `JUDGEMENT_LIGHTING_LIFETIME_MS` 不再摆它）。逐帧调用，不分配。
 */
export function writeJudgementLighting(out: { alpha: number; scale: number }, dt: number, enabled: boolean): boolean {
  if (!enabled || dt < 0) return false
  out.scale = tweenValue(0.8, 1.2, 0, 600, Easing.Out, dt)
  out.alpha = dt < 400 ? tweenValue(0, 1, 0, 200, Easing.None, dt) : tweenValue(1, 0, 400, 1000, Easing.None, dt)
  return true
}

/** 分配新对象的版本（测试与一次性读数用）；渲染层逐帧用 `writeJudgementLighting`。 */
export function judgementLightingAt(dt: number, enabled: boolean): { alpha: number; scale: number } | null {
  const out = { alpha: 0, scale: 1 }
  return writeJudgementLighting(out, dt, enabled) ? out : null
}

/**
 * 这个判定的判定光有没有颜色（`SkinnableLighting.cs:46`）：命中且不是 tick 类（`IsTick` 含 `SliderTailHit`）时取判定那一刻的强调色，否则 `Color4.Transparent`。
 * 透明的光画出来看不见，所以渲染层对它不建节点。
 */
export function judgementLightingLit(result: HitResult): boolean {
  return isHit(result) && !isTick(result)
}

// ---------------------------------------------------------------------------------------------
// 旧版跟随圈（`LegacyFollowCircle`）
// ---------------------------------------------------------------------------------------------

export type LegacyFollowCircleEventKind = FollowCircleEventKind | 'break'

/**
 * 旧版跟随圈的事件。`press` 带 `remainingMs`（`LegacyFollowCircle.OnSliderPress` 的 `remainingTime = max(0, 滑条 HitStateUpdateTime − Time.Current)`，
 * 即滑条结束时刻减去按下时刻；调用方算好传进来）。`release` 是空操作，保留在列表里不影响结果。
 * `break` 是漏接 tick / 折返 / 尾（`FollowCircle.cs:100-112`，时刻取该物件自己的判定时刻）。
 */
export interface LegacyFollowCircleEvent {
  readonly kind: LegacyFollowCircleEventKind
  readonly timeMs: number
  readonly remainingMs: number
}

/** 编译结果：`steps` 同 `FollowCircleTimeline`（逐帧用 `followCircleInto` 读）；`kinds`、`times`、`remaining` 是编译时的输入，`legacyFollowCircleTimelineMatches` 用它们判断事件有没有变。 */
export interface LegacyFollowCircleTimeline {
  readonly kinds: readonly LegacyFollowCircleEventKind[]
  readonly times: readonly number[]
  readonly remaining: readonly number[]
  readonly steps: readonly FollowCircleStep[]
}

/** 事件列表（按调用方给的顺序）和编译时的输入逐项相同吗：相同就不用重编。不分配。 */
export function legacyFollowCircleTimelineMatches(timeline: LegacyFollowCircleTimeline, events: readonly LegacyFollowCircleEvent[]): boolean {
  if (timeline.kinds.length !== events.length) return false
  for (let i = 0; i < events.length; i++) {
    const e = events[i]!
    if (timeline.kinds[i] !== e.kind || timeline.times[i] !== e.timeMs || timeline.remaining[i] !== e.remainingMs) return false
  }
  return true
}

/**
 * 旧版跟随圈事件折叠成时间线（形状同 `compileFollowCircle`，逐帧用 `followCircleInto` 读）。无事件时 scale 1、alpha 0（`FollowCircle.cs:64-71`）。
 *   press   `LegacyFollowCircle.cs:31-32`：`ScaleTo(1).ScaleTo(2, min(180, 剩余), Out)` 与 `FadeTo(0).FadeTo(1, min(60, 剩余))`，同一时刻起；不判断当前 alpha。
 *   release `:35-37`：空。
 *   end     `:41-42`：`ScaleTo(1.6, 200, Out)` 与 `FadeOut(200, In)`；之后不再响应追踪切换（`FollowCircle.cs:36-37` 的 `Judged` 早退）。
 *   tick    `:47-51`：当前 Scale.X ≥ 2 才 `ScaleTo(2.2).ScaleTo(2, 200)`（瞬时到 2.2，再线性回 2）；比较是精确的 `>= 2f`，没有 Argon 那样的 0.98 容差。
 *   break   `:56-57`：`ScaleTo(4, 100)` 与 `FadeTo(0, 100)`，线性。
 * 只切断本事件真正改动的属性（`TargetGroupingTransformTracker` 按属性分组），不脉冲的 tick 什么都不切。
 */
export function compileLegacyFollowCircle(events: readonly LegacyFollowCircleEvent[]): LegacyFollowCircleTimeline {
  const kinds = events.map((e) => e.kind)
  const times = events.map((e) => e.timeMs)
  const remaining = events.map((e) => e.remainingMs)
  const ordered = events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => a.event.timeMs - b.event.timeMs || a.index - b.index)
    .map((x) => x.event)
  const steps: FollowCircleStep[] = []
  let scaleFrom = 1
  let alphaFrom = 0
  let scaleSegments: TweenSegment[] = []
  let alphaSegments: TweenSegment[] = []
  let ended = false
  for (const ev of ordered) {
    if (ended) continue
    const t = ev.timeMs
    const scaleNow = evalSegments(scaleFrom, scaleSegments, t)
    const alphaNow = evalSegments(alphaFrom, alphaSegments, t)
    const pulses = ev.kind === 'tick' && scaleNow >= 2
    const touchesScale = ev.kind === 'press' || ev.kind === 'end' || ev.kind === 'break' || pulses
    const touchesAlpha = ev.kind === 'press' || ev.kind === 'end' || ev.kind === 'break'
    if (touchesScale) {
      scaleFrom = scaleNow
      scaleSegments = []
    }
    if (touchesAlpha) {
      alphaFrom = alphaNow
      alphaSegments = []
    }
    switch (ev.kind) {
      case 'press':
        scaleSegments.push({ startMs: t, durationMs: 0, easing: Easing.None, to: 1 })
        scaleSegments.push({ startMs: t, durationMs: Math.min(180, ev.remainingMs), easing: Easing.Out, to: 2 })
        alphaSegments.push({ startMs: t, durationMs: 0, easing: Easing.None, to: 0 })
        alphaSegments.push({ startMs: t, durationMs: Math.min(60, ev.remainingMs), easing: Easing.None, to: 1 })
        break
      case 'end':
        scaleSegments.push({ startMs: t, durationMs: 200, easing: Easing.Out, to: 1.6 })
        alphaSegments.push({ startMs: t, durationMs: 200, easing: Easing.In, to: 0 })
        ended = true
        break
      case 'tick':
        if (pulses) {
          scaleSegments.push({ startMs: t, durationMs: 0, easing: Easing.None, to: 2.2 })
          scaleSegments.push({ startMs: t, durationMs: 200, easing: Easing.None, to: 2 })
        }
        break
      case 'break':
        scaleSegments.push({ startMs: t, durationMs: 100, easing: Easing.None, to: 4 })
        alphaSegments.push({ startMs: t, durationMs: 100, easing: Easing.None, to: 0 })
        break
      case 'release':
        break
    }
    steps.push({ atMs: t, scaleFrom, scaleSegments: scaleSegments.slice(), alphaFrom, alphaSegments: alphaSegments.slice() })
  }
  return { kinds, times, remaining, steps }
}

/** 旧版跟随圈在 `tMs` 的缩放与透明度（测试用；逐帧路径用 `followCircleInto`）。 */
export function legacyFollowCircleAt(events: readonly LegacyFollowCircleEvent[], tMs: number): { scale: number; alpha: number } {
  const timeline = compileLegacyFollowCircle(events)
  const steps = timeline.steps
  let i = steps.length - 1
  while (i >= 0 && steps[i]!.atMs > tMs) i--
  if (i < 0) return { scale: 1, alpha: 0 }
  const step = steps[i]!
  return { scale: evalSegments(step.scaleFrom, step.scaleSegments, tMs), alpha: evalSegments(step.alphaFrom, step.alphaSegments, tMs) }
}
