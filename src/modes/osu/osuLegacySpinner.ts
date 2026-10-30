// 39f 段 A：旧版皮肤转盘（LegacyNewStyleSpinner / LegacyOldStyleSpinner）的选择、几何与时间线（纯函数）。
//
// 不 import Pixi、不碰 DOM；渲染层（段 C）只做映射。每个导出旁的 `出处` 是官方 `pinned-b11b274d` 的
// file:line（原文逐行核过的规则表见 .tmp/39f/evidence/segA/rules.txt）。
//
// 单位：时间毫秒（谱面时间）；坐标是官方 640×480 窗口坐标（`LegacySpinner.cs:24-25`），
// `windowToPlayfield` 换到游玩区 512×384；透明度 0..1；缩放为倍数。
// 缓动：`Easing.Out` 经 `applyEasing(1, t)` = OutQuad（`storyboard/easing.ts` 序号 1，即
// `DefaultEasingFunction.cs:50-52` 的 t×(2−t)）；`Easing.None` 即线性。
// 过渡语义照 framework：`ScaleTo`/`FadeOut`/`FadeInFromZero`/`MoveToOffset` 的缺省缓动都是 `Easing.None`。

import { applyEasing } from '../../storyboard/easing.ts'

const EASE_OUT = 1

/** `LegacySpinner.cs:21` SPRITE_SCALE。 */
export const LEGACY_SPINNER_SPRITE_SCALE = 0.625
/** `LegacySpinner.cs:28` SPINNER_TOP_OFFSET = 45 − 16。 */
export const LEGACY_SPINNER_TOP_OFFSET = 29
/** `LegacySpinner.cs:30` SPINNER_Y_CENTRE = SPINNER_TOP_OFFSET + 219。 */
export const LEGACY_SPINNER_Y_CENTRE = 248
/** `LegacySpinner.cs:32` spm_hide_offset。 */
export const LEGACY_SPM_HIDE_OFFSET = 50
/** `LegacyOldStyleSpinner.cs:30` final_metre_height = 692 × SPRITE_SCALE。 */
export const LEGACY_FINAL_METRE_HEIGHT = 692 * LEGACY_SPINNER_SPRITE_SCALE
/** `LegacyOldStyleSpinner.cs:115` total_bars。 */
export const LEGACY_METRE_BARS = 10
/** `DrawableSpinner.cs:71` fade_out_duration（转盘结束后整组淡出）。 */
export const LEGACY_FADE_OUT_MS = 240

/** 游玩区（512×384）左上角在官方窗口坐标里的位置：x = (640−512)/2；y = (480−384)/2 + 8。
 *  +8 来自 PlayfieldShift（`OsuPlayfieldAdjustmentContainer.cs:69` 的 `(PlayfieldShift ? 8f : 0f) × Scale.X`，
 *  `DrawableOsuRuleset.cs:68` 的 `AlignWithStoryboard = true` 使它恒开）。 */
const PLAYFIELD_ORIGIN_IN_WINDOW = { x: 64, y: 56 }

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function outQuad(t: number): number {
  return applyEasing(EASE_OUT, clamp01(t))
}

/** 新式还是旧式：`OsuLegacySkinTransformer.cs:267-275`。输入只看用户皮肤里的文件是否存在（`SkinTransformer.cs:31-33`）。
 *  有 `spinner-background` ⇒ 旧式（不论 top）；否则有 `spinner-top` ⇒ 新式；都没有 ⇒ null（官方落到经典默认皮肤，见段 C 决定）。 */
export function legacySpinnerKind(userHasTop: boolean, userHasBackground: boolean): 'new' | 'old' | null {
  if (userHasBackground) return 'old'
  if (userHasTop) return 'new'
  return null
}

/** 新式外层缩放：`LegacyNewStyleSpinner.cs:147` SPRITE_SCALE × (0.8 + ApplyEasing(Out, Progress) × 0.2)。 */
export function newStyleScale(progress: number): number {
  return LEGACY_SPINNER_SPRITE_SCALE * (0.8 + outQuad(progress) * 0.2)
}

/** 新式 glow 的 alpha = 进度（`LegacyNewStyleSpinner.cs:145`）。 */
export function newStyleGlowAlpha(progress: number): number {
  return clamp01(progress)
}

/** 新式盘的旋转角（度）。`LegacyNewStyleSpinner.cs:139-143`：turnRatio = spinner-middle2 有贴图 ? 0.5 : 1；
 *  discTop = 旋转 × turnRatio；spinningMiddle = 旋转；discBottom = discTop / 3。旋转量是 `RotationTracker.Rotation`（阻尼后的视觉角）。 */
export function newStyleRotations(
  rotationDeg: number,
  hasSpinningMiddle: boolean,
): { discTop: number; spinningMiddle: number; discBottom: number } {
  const turnRatio = hasSpinningMiddle ? 0.5 : 1
  const discTop = rotationDeg * turnRatio
  return { discTop, spinningMiddle: rotationDeg, discBottom: discTop / 3 }
}

/** 新式 fixedMiddle 的颜色（RGB 0..1）。`LegacyNewStyleSpinner.cs:113-116`：start−preempt 瞬时白；延迟到 start 后
 *  `FadeColour(Color4.Red, Duration)` 线性过渡。`Colour4.Red` = (255,0,0)（`osu.Framework/Graphics/Colour4.cs:1157`）。
 *  按时间，不随进度。 */
export function legacyFixedMiddleTint(t: number, opts: { start: number; duration: number }): [number, number, number] {
  const f = opts.duration > 0 ? clamp01((t - opts.start) / opts.duration) : t >= opts.start ? 1 : 0
  return [1, 1 - f, 1 - f]
}

/** 旧式 metre 的格数（0..10）。`LegacyOldStyleSpinner.cs:117-131` 逐式：
 *  - 进度 ×100；闪烁时封顶 99（:122-123）；`(int)progress / 10` 得基础格数（:125）；
 *  - 闪烁时取一次随机，若 `rnd < ((int)progress % 10) / 10` 则多一格（:127-128，`RNG.NextBool` = `NextDouble() < p`，
 *    `osu.Framework/Utils/RNG.cs:104`）。闪烁关闭时不取随机数（`&&` 短路）。
 *  float 语义：`Progress` 是 float（`DrawableSpinner.cs:232`），`progress *= 100` 与比较值都按 float 取整（Math.fround）。 */
export function metreBarCount(progress: number, blink: boolean, rnd: () => number): number {
  let p = Math.fround(Math.fround(clamp01(progress)) * 100)
  if (blink) p = Math.min(99, p)
  const whole = Math.trunc(p)
  let bars = Math.floor(whole / 10)
  if (blink && rnd() < Math.fround((whole % 10) / 10)) bars++
  return bars
}

/** metre 的目标高度（窗口坐标）：`LegacyOldStyleSpinner.cs:130` `(float)barCount / total_bars × final_metre_height`。 */
export function metreHeight(bars: number): number {
  return (bars / LEGACY_METRE_BARS) * LEGACY_FINAL_METRE_HEIGHT
}

/** metre 的可见区（窗口坐标的 y 范围）。
 *  - 容器顶 = Margin.Top 29 + metre.Y，metre.Y = final_metre_height − 高度（`:62`、`:111`）；
 *  - 精灵在容器里的 Y = −metre.Y（`:112`），精灵绝对顶恒为 29；精灵底 = 29 + 显示高 × 0.625（`:66-69`）；
 *  - 容器裁切（Masking）后可见区 = [容器顶, 精灵底]（容器顶 ≥ 29，所以精灵顶那一侧不裁）。
 *  显示高不是 692 时照官方原样算（不归一化，notes-01 E3）；容器 AutoSize 的边界取值未逐行核（notes-04 I2），
 *  只对 692 的贴图断言。 */
export function metreWindow(bars: number, textureDisplayHeight: number): { top: number; bottom: number; height: number } {
  const top = LEGACY_SPINNER_TOP_OFFSET + (LEGACY_FINAL_METRE_HEIGHT - metreHeight(bars))
  const bottom = LEGACY_SPINNER_TOP_OFFSET + textureDisplayHeight * LEGACY_SPINNER_SPRITE_SCALE
  return { top, bottom, height: Math.max(0, bottom - top) }
}

/** approach circle 的缩放（新旧两式共用）：`LegacySpinner.cs:197-198` 从 start 起 `ScaleTo(SPRITE×0.1, Duration)`，
 *  起点 SPRITE×1.86（`LegacyNewStyleSpinner.cs:90`、`LegacyOldStyleSpinner.cs:77`），线性。 */
export function approachCircleScale(t: number, start: number, duration: number): number {
  const from = LEGACY_SPINNER_SPRITE_SCALE * 1.86
  const to = LEGACY_SPINNER_SPRITE_SCALE * 0.1
  const f = duration > 0 ? clamp01((t - start) / duration) : t >= start ? 1 : 0
  return from + (to - from) * f
}

/** 整组（新旧两式的根 Drawable）的透明度。
 *  自身：`FadeOut()` 瞬时在 start−preempt（`LegacyNewStyleSpinner.cs:105-106`、`LegacyOldStyleSpinner.cs:92-93`）；
 *  `FadeInFromZero(fadeIn)` 从 start−fadeIn 起线性（`:108-109`、`:95-96`）。
 *  结束后：`DrawableSpinner.UpdateHitStateTransforms` 的 `FadeOut(240)` 从结果时刻 hitStateMs 起线性（`DrawableSpinner.cs:186-201`）。
 *  两者相乘。hitStateMs 缺省取 end（假设结果在 EndTime 那一帧应用，notes-03 D2f）。 */
export function legacyGroupAlpha(
  t: number,
  opts: { start: number; end: number; preempt: number; fadeIn: number; hitStateMs?: number; fadeOut?: number },
): number {
  if (t < opts.start - opts.preempt) return 0
  const hit = opts.hitStateMs ?? opts.end
  const fadeOut = opts.fadeOut ?? LEGACY_FADE_OUT_MS
  const rampIn = opts.fadeIn > 0 ? clamp01((t - (opts.start - opts.fadeIn)) / opts.fadeIn) : t >= opts.start ? 1 : 0
  const rampOut = fadeOut > 0 ? 1 - clamp01((t - hit) / fadeOut) : t >= hit ? 0 : 1
  return rampIn * rampOut
}

/** spin 文字（`spinner-spin`）的透明度。`LegacySpinner.cs:194-211`：
 *  - 升入：`FadeInFromZero(fadeIn/2)` 从 start−fadeIn/2 起线性（:194-195）；
 *  - 淡出：`FadeOutFromOne(L)` 从 end−L 起线性，L = min(400, 时长)（:200-203）；
 *  - 每个加成/普通 tick 命中：`FadeOut(300)` 从该 tick 的结果时刻起、从当前值线性淡出（:206-211）。后一次命中从前一次的当前值接着淡。 */
export function spinSpriteAlpha(
  t: number,
  opts: { start: number; end: number; fadeIn: number; tickHitsMs?: readonly number[] },
): number {
  const half = opts.fadeIn / 2
  const L = Math.min(400, opts.end - opts.start)
  const base = (u: number): number => {
    const a = half > 0 ? clamp01((u - (opts.start - half)) / half) : u >= opts.start ? 1 : 0
    const b = L > 0 ? 1 - clamp01((u - (opts.end - L)) / L) : u >= opts.end ? 0 : 1
    return a * b
  }
  const TICK_FADE_MS = 300
  let startValue = 0
  let fadeFrom: number | null = null
  for (const h of opts.tickHitsMs ?? []) {
    if (h > t) break
    startValue = fadeFrom === null ? base(h) : startValue * clamp01(1 - (h - fadeFrom) / TICK_FADE_MS)
    fadeFrom = h
  }
  if (fadeFrom === null) return base(t)
  return startValue * clamp01(1 - (t - fadeFrom) / TICK_FADE_MS)
}

/** bonus 读数（加成分数）。`LegacySpinner.cs:119-137`：整圈数变化时刻 changeMs 起算（`:119` BindValueChanged）。
 *  - bonus ≤ 0：直接 return（:122-123），保持不可见；
 *  - 文字 = CurrentBonusScore（:125）；
 *  - 满额（== MaximumBonusScore，:127）：`ScaleTo(1.4)` 瞬时，再 `ScaleTo(1.8, 1000, Out)`（:129，绝对值不乘 SPRITE）；`FadeOutFromOne(500, Out)`（:130）；
 *  - 非满额：`FadeOutFromOne(800, Out)`（:134）；`ScaleTo(SPRITE×2)` 瞬时，再 `ScaleTo(SPRITE×1.28, 800, Out)`（:135）。
 *  变化之前：alpha 0、缩放是初值 SPRITE（:67、:70）。 */
export function bonusCounterAt(
  t: number,
  opts: { changeMs: number; bonusScore: number; maxBonusScore: number },
): { text: string; scale: number; alpha: number } {
  const hidden = { text: '', scale: LEGACY_SPINNER_SPRITE_SCALE, alpha: 0 }
  if (opts.bonusScore <= 0 || t < opts.changeMs) return hidden
  const u = t - opts.changeMs
  const text = String(opts.bonusScore)
  if (opts.bonusScore === opts.maxBonusScore) {
    return { text, scale: 1.4 + (1.8 - 1.4) * outQuad(u / 1000), alpha: 1 - outQuad(u / 500) }
  }
  const from = LEGACY_SPINNER_SPRITE_SCALE * 2
  const to = LEGACY_SPINNER_SPRITE_SCALE * 1.28
  return { text, scale: from + (to - from) * outQuad(u / 800), alpha: 1 - outQuad(u / 800) }
}

/** SPM 读数（底图与数字）的纵向位移。`LegacySpinner.cs:190-191`：`MoveToOffset(0, −50, TimeFadeIn, Out)` 从 start−TimeFadeIn 起。 */
export function spmOffsetY(t: number, start: number, fadeIn: number): number {
  const f = fadeIn > 0 ? clamp01((t - (start - fadeIn)) / fadeIn) : t >= start ? 1 : 0
  return -LEGACY_SPM_HIDE_OFFSET * outQuad(f)
}

/** clear 文字（`spinner-clear`）。`LegacySpinner.cs:145-175`：
 *  - 未完成（t < completedMs）：ClearTransforms、alpha 0（:172-173），缩放保持初值 SPRITE（:103）；
 *  - 完成后：起点 s = min(完成时刻, HitStateUpdateTime − 400)（:155）；`FadeInFromZero(400, Out)`（:159）；
 *    `ScaleTo(SPRITE×2)` 瞬时，`ScaleTo(SPRITE×0.8, 240, Out)`，`ScaleTo(SPRITE, 160)`（:161-163，线性）；
 *  - HitStateUpdateTime − 50 起 `FadeOut(50)`（:166-168），从当前值线性到 0。 */
export function clearSpriteAt(t: number, opts: { completedMs: number; hitStateMs: number }): { alpha: number; scale: number } {
  if (t < opts.completedMs) return { alpha: 0, scale: LEGACY_SPINNER_SPRITE_SCALE }
  const s = Math.min(opts.completedMs, opts.hitStateMs - 400)
  const u = t - s
  const scale =
    u < 240
      ? LEGACY_SPINNER_SPRITE_SCALE * 2 + (LEGACY_SPINNER_SPRITE_SCALE * 0.8 - LEGACY_SPINNER_SPRITE_SCALE * 2) * outQuad(u / 240)
      : u < 400
        ? LEGACY_SPINNER_SPRITE_SCALE * 0.8 + (LEGACY_SPINNER_SPRITE_SCALE - LEGACY_SPINNER_SPRITE_SCALE * 0.8) * ((u - 240) / 160)
        : LEGACY_SPINNER_SPRITE_SCALE
  const alphaIn = (x: number): number => outQuad((x - s) / 400)
  const fadeOutStart = opts.hitStateMs - 50
  const alpha = t < fadeOutStart ? alphaIn(t) : alphaIn(fadeOutStart) * (1 - clamp01((t - fadeOutStart) / 50))
  return { alpha, scale }
}

/** 转盘音轨的播放频率。`DrawableSpinner.cs:282-283`：皮肤开关为真 ⇒ 0.5 + Progress（完成度，不是转速）；
 *  为假 ⇒ 不设频率，停在初值 1.0（:47 spinning_sample_initial_frequency）。 */
export function spinningSampleFrequency(progress: number, modulate: boolean): number {
  return modulate ? 0.5 + progress : 1
}

/** 官方 640×480 窗口坐标 → 游玩区（512×384）坐标：平移，不缩放（两边的单位相同，见 PLAYFIELD_ORIGIN_IN_WINDOW）。
 *  盘心 (320, 248) ⇒ (256, 192)，即 .osu 的 spinner 位置。 */
export function windowToPlayfield(x: number, y: number): { x: number; y: number } {
  return { x: x - PLAYFIELD_ORIGIN_IN_WINDOW.x, y: y - PLAYFIELD_ORIGIN_IN_WINDOW.y }
}
