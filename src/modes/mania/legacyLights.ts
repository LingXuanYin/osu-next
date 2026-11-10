// 旧版舞台件的帧、透明度与缩放（纯函数，不 import Pixi）：打击光、长条光、列光。
// 时间是调用方给的「经过的毫秒」，从各自的起点算起：打击光从命中时刻，长条光从按住开始，列光从加载时刻。
//
// 官方依据（pinned-b11b274d，参照树只读）见每个函数旁的 文件:行。

import { DEFAULT_COLUMN_SIZE } from '../../skin/ini/legacyManiaSkinDecoder.ts'

/** 打击光的生命期（官方 `osu.Game.Rulesets.Mania/UI/PoolableHitExplosion.cs:16` `DURATION = 200`，`:49` `Delay(DURATION).Then().Expire()`）。 */
export const EXPLOSION_DURATION_MS = 200
/** 打击光淡入时长（官方 `Skinning/Legacy/LegacyHitExplosion.cs:19` `FADE_IN_DURATION = 80`，`:70` `FadeInFromZero(FADE_IN_DURATION)`）。 */
export const EXPLOSION_FADE_IN_MS = 80
/** 打击光淡出时长（官方 `LegacyHitExplosion.cs:71` `.Then().FadeOut(120)`）。 */
export const EXPLOSION_FADE_OUT_MS = 120
/** 长条光淡入时长（官方 `LegacyBodyPiece.cs:132` `lightContainer.FadeIn(80)`）。 */
export const BODY_LIGHT_FADE_IN_MS = 80
/** 长条光淡出时长（官方 `LegacyBodyPiece.cs:136` `lightContainer.FadeOut(120)`）。 */
export const BODY_LIGHT_FADE_OUT_MS = 120

/**
 * 打击光与长条光的帧长（毫秒）：`max(1000/60, 170/帧数)`，帧数为 0 时为 0。
 * 官方 `LegacyHitExplosion.cs:41-44` 与 `LegacyBodyPiece.cs:56-59`（两处同式）。
 */
export function legacyLightFrameLengthMs(frameCount: number): number {
  if (frameCount <= 0) return 0
  return Math.max(1000 / 60, 170 / frameCount)
}

/**
 * 列光的帧长（毫秒）：`1000 / LightFramePerSecond`。传入的 fps 须已是解码后的值（解码器把 ≤0 改成 24）。
 * 官方 `LegacyColumnBackground.cs:41`（读 fps，缺省 60）与 `:50`（`frameLength: 1000d / lightFramePerSecond`）。
 */
export function legacyColumnLightFrameLengthMs(framesPerSecond: number): number {
  return 1000 / framesPerSecond
}

/**
 * 动画在经过 `elapsedMs` 毫秒时显示的帧号（从第 0 帧起算）。循环取模；不循环停在最后一帧。
 * 循环与否由官方 `GetAnimation(componentName, animatable, looping, …)` 的 `looping`（componentName 之后的第二个布尔）决定（`osu.Game/Skinning/LegacySkinExtensions.cs:22-23`）：
 * 打击光不循环（`LegacyHitExplosion.cs:41`，`GetAnimation(imageName, true, false, …)`）；
 * 长条光循环（`LegacyBodyPiece.cs:61`）；列光循环（`LegacyColumnBackground.cs:50`）。
 * 帧号随经过时间推进是推断（框架 TextureAnimation 的实现没有读），B1 像素核对。
 */
export function legacyLightFrameIndex(args: { elapsedMs: number; frameCount: number; frameLengthMs: number; looping: boolean }): number {
  const { elapsedMs, frameCount, frameLengthMs, looping } = args
  if (frameCount <= 0 || frameLengthMs <= 0 || elapsedMs < 0) return 0
  const raw = Math.floor(elapsedMs / frameLengthMs)
  return looping ? raw % frameCount : Math.min(raw, frameCount - 1)
}

/**
 * 打击光透明度：命中后线性 0→1（80 ms），再线性 1→0（120 ms）；满 200 ms 为 0。命中之前为 0。
 * 官方 `LegacyHitExplosion.cs:66-72`（`Animate`：`GotoFrame(0)`，`FadeInFromZero(80).Then().FadeOut(120)`），
 * 生命期 `PoolableHitExplosion.cs:16`、`:49`。
 */
export function explosionAlphaAt(elapsedMs: number): number {
  if (elapsedMs < 0 || elapsedMs >= EXPLOSION_DURATION_MS) return 0
  if (elapsedMs < EXPLOSION_FADE_IN_MS) return elapsedMs / EXPLOSION_FADE_IN_MS
  return 1 - (elapsedMs - EXPLOSION_FADE_IN_MS) / EXPLOSION_FADE_OUT_MS
}

/**
 * 长条光透明度（线性）：按住开始后 80 ms 淡入到 1；松开后 120 ms 淡出到 0。
 * 官方 `LegacyBodyPiece.cs:119-138`：按住 `lightContainer.ClearTransforms()` 后 `FadeIn(80)`，松开 `FadeOut(120)`。
 * 每段变换从它开始时的当前值起算，所以：
 * - 淡入中途松开，从松开那一刻的值淡出（brief 的规定）；
 * - 淡出中途再按下，从淡出到的当前值（`startAlpha`，调用方用上一段在按下时刻的值算出）开始淡入。
 * 框架对同一属性的变换按顺序应用、新变换从当时的值起算是推断（osu.Framework/Graphics/Transforms/TargetGroupingTransformTracker.cs:242-253
 * 只证明排在后面的变换会被删），B1 像素核对。
 * `holdEndMs` 为 null 表示仍按住。`holdStartMs` 之前不参与，返回 0。
 */
export function bodyLightAlphaAt(args: { holdStartMs: number | null; holdEndMs: number | null; nowMs: number; startAlpha?: number }): number {
  const { holdStartMs, holdEndMs, nowMs } = args
  if (holdStartMs === null || nowMs < holdStartMs) return 0
  const startAlpha = args.startAlpha ?? 0
  const fadeInAt = (t: number): number => startAlpha + (1 - startAlpha) * Math.min(1, (t - holdStartMs) / BODY_LIGHT_FADE_IN_MS)
  if (holdEndMs === null || nowMs < holdEndMs) return fadeInAt(nowMs)
  return fadeInAt(holdEndMs) * Math.max(0, 1 - (nowMs - holdEndMs) / BODY_LIGHT_FADE_OUT_MS)
}

/**
 * 打击光与长条光的缩放（ExplosionScale 与 HoldNoteLightScale 同式，官方 `osu.Game/Skinning/LegacySkin.cs:285-305`）：
 * Version < 2.5 时为 1（`:288`、`:299`）；否则宽度值非 0 时为它除以 48，为 0 时为列宽除以 48（`:291-294`、`:302-305`）。
 * 48 即 `DEFAULT_COLUMN_SIZE`（`LegacyManiaSkinConfiguration.cs:22` = 30 × 1.6）。
 */
export function legacyLightScale(args: { version: number; widthPx: number; columnWidthPx: number }): number {
  if (args.version < 2.5) return 1
  const base = args.widthPx !== 0 ? args.widthPx : args.columnWidthPx
  return base / DEFAULT_COLUMN_SIZE
}
