// 18b 块 B2（设计 notes-05 §2 块 B2；票面更正 1、裁定 4、D335）：命中爆炸的曲线。Argon 为目标；旧版 LegacyHitExplosion 的时间表只取数值部分。
//
// 纯函数，只算数。时间起点是判定时刻（官方 `HitExplosion.runAnimation` 用 `JudgedObject.Result.TimeAbsolute`，
// `osu.Game.Rulesets.Taiko/UI/HitExplosion.cs:79-87`）。第二击的起点是第二击结果的 TimeAbsolute（:117-121）。
//
// 官方出处（`pinned-b11b274d`，路径相对 osu.Game.Rulesets.Taiko/）：
//   Argon（Skinning/Argon/ArgonHitExplosion.cs）：
//     :46 内圈 Size 0.85；:52-54 Animate 先 this.FadeOut()（0 ms）；:59-64 内圈 EdgeEffect Glow，Radius 45，颜色 .Opacity(0.5)；
//     :69-71 Great：FadeIn(30, In).Then().FadeOut(450, OutQuint)，峰值 1；
//     :74-77 Ok：FadeTo(0.2, 30, In).Then().FadeOut(200, OutQuint)，峰值 0.2；
//     Miss 没有分支，只剩 :54 的 FadeOut()，恒不可见（票面裁定 4）；
//     :82-85 AnimateSecondHit：outer.ResizeTo(STRONG_SCALE, 500, OutQuint)，STRONG_SCALE = 1/0.65（Objects/TaikoStrongableHitObject.cs:20）。
//   旧版（Skinning/Legacy/LegacyHitExplosion.cs）：
//     :61 animation_time = 120；:68 FadeInFromZero(120).Then().FadeOut(180)（线性，总长 300）；
//     :71-72 多帧（FrameCount > 1）不做缩放；:74-77 ScaleTo(0.6) → ScaleTo(1.1, 96) → ScaleTo(0.9, 48) → ScaleTo(1, 24)（线性）；
//     :52 strongSprite 初始 Alpha = 0；:82-86 第二击：sprite.FadeOut(50, OutQuint)，strongSprite.FadeIn(50, OutQuint)，无 strongSprite 时不做。
//   旧版 Miss 的贴图是 taiko-hit0（Skinning/Legacy/TaikoLegacySkinTransformer.cs:172 与 :228-229 的 getHitName）：
//     官方会画；本文件只给数值，是否画由调用方决定（票面 D-4 写的是「照 Argon，不画」，两者的差异写在报告里）。

import { applyEasing } from '../../storyboard/easing.ts'

/** 框架 `Easing` 序号（与 easing.ts 数组下标一致，见 hitTransform.ts 的同名注释）。 */
const EASE_IN = 2
const EASE_OUT_QUINT = 13

/** 大音符第二击：STRONG_SCALE = 1 / 0.65（TaikoStrongableHitObject.cs:20）。 */
export const ARGON_STRONG_SCALE = 1 / 0.65
/** Argon 内圈的 Size（ArgonHitExplosion.cs:46）。 */
export const ARGON_INNER_SIZE = 0.85
/** Argon 内圈 Glow 的 Radius（ArgonHitExplosion.cs:63）。 */
export const ARGON_GLOW_RADIUS = 45
/** Argon 内圈 Glow 的不透明度（ArgonHitExplosion.cs:62 `.Opacity(0.5f)`）。 */
export const ARGON_GLOW_OPACITY = 0.5

const GREAT_FADE_IN_MS = 30
const GREAT_FADE_OUT_MS = 450
const OK_FADE_IN_MS = 30
const OK_FADE_OUT_MS = 200
const OK_PEAK_ALPHA = 0.2
const SECOND_HIT_RING_MS = 500

/** 旧版爆炸：`animation_time`（LegacyHitExplosion.cs:61）。 */
const LEGACY_ANIMATION_MS = 120
/** 旧版爆炸：FadeOut 的时长 `animation_time * 1.5`（:68）。 */
const LEGACY_FADE_OUT_MS = 180
/** 旧版爆炸的缩放关键帧：时间与数值（:74-77）。 */
const LEGACY_SCALE_KEYS: ReadonlyArray<{ readonly atMs: number; readonly scale: number }> = [
  { atMs: 0, scale: 0.6 },
  { atMs: LEGACY_ANIMATION_MS * 0.8, scale: 1.1 },
  { atMs: LEGACY_ANIMATION_MS * 0.8 + LEGACY_ANIMATION_MS * 0.4, scale: 0.9 },
  { atMs: LEGACY_ANIMATION_MS * 0.8 + LEGACY_ANIMATION_MS * 0.4 + LEGACY_ANIMATION_MS * 0.2, scale: 1 },
]
/** 旧版第二击的淡变时长（:85-86）。 */
const LEGACY_SECOND_HIT_MS = 50

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x
}

export type ExplosionResult = 'great' | 'ok' | 'miss'

/**
 * Argon 爆炸的容器 alpha（ArgonHitExplosion.cs:69-77）。`tauMs` 从判定时刻起算；τ < 0 或 Miss 恒为 0（裁定 4）。
 * Great：τ < 30 时 (τ/30)²，之后 1 − OutQuint((τ−30)/450)，480 ms 归零。
 * Ok：τ < 30 时 0.2·(τ/30)²，之后 0.2·(1 − OutQuint((τ−30)/200))，230 ms 归零。
 */
export function argonExplosionAlpha(result: ExplosionResult, tauMs: number): number {
  if (tauMs < 0 || result === 'miss') return 0
  if (result === 'great') {
    if (tauMs < GREAT_FADE_IN_MS) return applyEasing(EASE_IN, tauMs / GREAT_FADE_IN_MS)
    return 1 - applyEasing(EASE_OUT_QUINT, clamp01((tauMs - GREAT_FADE_IN_MS) / GREAT_FADE_OUT_MS))
  }
  if (tauMs < OK_FADE_IN_MS) return OK_PEAK_ALPHA * applyEasing(EASE_IN, tauMs / OK_FADE_IN_MS)
  return OK_PEAK_ALPHA * (1 - applyEasing(EASE_OUT_QUINT, clamp01((tauMs - OK_FADE_IN_MS) / OK_FADE_OUT_MS)))
}

/** Argon 爆炸的存活时长：Great 480、Ok 230；Miss 为 0（不画）。 */
export function argonExplosionDurationMs(result: ExplosionResult): number {
  if (result === 'great') return GREAT_FADE_IN_MS + GREAT_FADE_OUT_MS
  if (result === 'ok') return OK_FADE_IN_MS + OK_FADE_OUT_MS
  return 0
}

/**
 * Argon 外环在大音符第二击后的缩放（ArgonHitExplosion.cs:84，`outer.ResizeTo(STRONG_SCALE, 500, OutQuint)`，初值 1）。
 * `tau2Ms` 是距第二击结果时刻的毫秒数；没有第二击（null）或还没到时为 1。
 */
export function argonStrongRingScale(tau2Ms: number | null): number {
  if (tau2Ms === null || tau2Ms < 0) return 1
  return 1 + (ARGON_STRONG_SCALE - 1) * applyEasing(EASE_OUT_QUINT, clamp01(tau2Ms / SECOND_HIT_RING_MS))
}

/**
 * 旧版爆炸的容器 alpha 包络（LegacyHitExplosion.cs:68）：τ < 120 为 τ/120（FadeInFromZero，线性）；之后 1 − (τ−120)/180（FadeOut，线性）；300 ms 归零。
 */
export function legacyExplosionEnvelope(tauMs: number): number {
  if (tauMs < 0) return 0
  if (tauMs < LEGACY_ANIMATION_MS) return tauMs / LEGACY_ANIMATION_MS
  return Math.max(0, 1 - (tauMs - LEGACY_ANIMATION_MS) / LEGACY_FADE_OUT_MS)
}

/**
 * 旧版爆炸的容器缩放（LegacyHitExplosion.cs:71-77）。多帧动画（`multiFrame`）不做缩放（:71-72），返回 1。
 * 关键帧之间线性插值：0.6（τ=0）→ 1.1（τ=96）→ 0.9（τ=144）→ 1（τ=168）。
 */
export function legacyExplosionScale(tauMs: number, multiFrame: boolean): number {
  if (multiFrame || tauMs < 0) return 1
  for (let i = 0; i < LEGACY_SCALE_KEYS.length - 1; i++) {
    const a = LEGACY_SCALE_KEYS[i]!
    const b = LEGACY_SCALE_KEYS[i + 1]!
    if (tauMs < b.atMs) {
      const span = b.atMs - a.atMs
      return a.scale + (b.scale - a.scale) * ((tauMs - a.atMs) / span)
    }
  }
  return 1
}

/**
 * 旧版第二击时两张贴图的 alpha（LegacyHitExplosion.cs:85-86）。两者都在容器的包络之内相乘。
 * 没有第二击（`tau2Ms` 为 null）时普通贴图 1、强击贴图 0（:52）；没有强击贴图（`hasStrongSprite` 为 false）时普通贴图不变（:82-84）。
 */
export function legacySecondHitSprites(tau2Ms: number | null, hasStrongSprite: boolean): { readonly normalAlpha: number; readonly strongAlpha: number } {
  if (tau2Ms === null || tau2Ms < 0 || !hasStrongSprite) {
    return { normalAlpha: 1, strongAlpha: 0 }
  }
  const p = clamp01(tau2Ms / LEGACY_SECOND_HIT_MS)
  return {
    normalAlpha: 1 - applyEasing(EASE_OUT_QUINT, p),
    strongAlpha: applyEasing(EASE_OUT_QUINT, p),
  }
}
