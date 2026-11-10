// 39j：导入皮肤的旧版摇铃 `LegacySwell`（门 `spinner-circle`，`TaikoLegacySkinTransformer.cs:140-142`）的时间线与阻尼。**纯函数 / 纯状态，不 import Pixi、不读皮肤、不读时钟**：
// 渲染器传入谱面时刻、摇铃的起止与判定时刻、命中数，拿回位置、缩放、透明度。
//
// 出处：`osu.Game.Rulesets.Taiko/Skinning/Legacy/LegacySwell.cs`（pinned-b11b274d，下称 LS）、`.../Objects/Drawables/DrawableSwell.cs`（下称 DS）、
// 框架 `Interpolation.DampContinuously`（`src/engine/clockInterpolation.ts` 已逐字照抄）。
// 坐标单位：官方播放场局部单位（1 单位 = barHeight / 200 像素）；原点：`warning` 在摇铃中心，其余在「偏移容器」里，偏移容器中心 = 摇铃中心 + (250, 100)（LS:24、:59-64）。

import { dampContinuously } from '../../engine/clockInterpolation.ts'
import { applyEasing } from '../../storyboard/easing.ts'

/** 框架 `Easing` 序号（`storyboard/easing.ts` 数组下标）：None 0、Out 1、OutQuad 4。 */
const EASING_OUT = 1
const EASING_OUT_QUAD = 4

/** `swell_display_position`（LS:24）：偏移容器中心相对摇铃中心的偏移（单位）。 */
export const SWELL_DISPLAY_POSITION = { x: 250, y: 100 } as const
/** `scale_adjust = 768f / 480`（LS:23）。 */
export const SWELL_SCALE_ADJUST = 768 / 480
/** `body_transition_duration = 200`（LS:153）：主体淡入、warning 移动 / 放大 / 淡出的时长。 */
export const SWELL_BODY_TRANSITION_MS = 200
/** `clear_transition_duration = 300`（LS:164）：判定后主体淡出（OutQuad）与圆盘放大的时长。 */
export const SWELL_CLEAR_TRANSITION_MS = 300
/** `clear_fade_in = 120`（LS:165）：完成图的时间单位（上移 / 缩放 240 ms，延迟 360 ms，淡出 300 ms）。 */
const CLEAR_FADE_IN_MS = 120
/** 完成图的起点 Y（LS:105 `Y = -40`）与上移量（LS:178 `-90 * scale_adjust` = −144）。 */
export const SWELL_CLEAR_START_Y = -40
export const SWELL_CLEAR_RISE = 90 * SWELL_SCALE_ADJUST
/** 圆盘 / 靶环 / 倒计时的缩放常数（LS:75、:87、:100、:128-131）。 */
export const SWELL_CIRCLE_SCALE = 0.8
export const SWELL_CIRCLE_SCALE_MAX = 0.94
export const SWELL_CIRCLE_HIT_BUMP = 0.02
export const SWELL_APPROACH_SCALE = 1.86 * 0.8
export const SWELL_APPROACH_ALPHA = 0.8
export const SWELL_APPROACH_END_SIZE = 0.1 * 0.8
/** 剩余次数数字在主体里的位置（LS:92）与缩放阻尼半衰期（LS:137）。 */
export const SWELL_TEXT_POSITION = { x: 0, y: 130 } as const
const TEXT_SCALE_HALF_LIFE_MS = 17.5
const CIRCLE_SCALE_HALF_LIFE_MS = 120
const CIRCLE_ROTATION_HALF_LIFE_MS = 130
const CIRCLE_ROTATION_PER_HIT_DEG = 180
/** 判定后圆盘再放大的量（LS:172）。 */
const CIRCLE_CLEAR_GROWTH = 0.05

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v))

// ── warning ──────────────────────────────────────────────────────────────────────────────────────

export interface WarningPose {
  readonly x: number
  readonly y: number
  readonly scale: number
  readonly alpha: number
}

/**
 * `spinner-warning`：从 `StartTime` 起 200 ms，位置（线性）移到偏移容器的位置 (250, 100)、缩放（Out）放大到 3、透明度（线性）淡到 0（LS:155-157）。
 * `StartTime` 之前原地（摇铃中心）、缩放 1（贴图缺失时官方是 0.18，LS:57，那种情况什么也不画）、不透明。
 */
export function warningPoseAt(timeMs: number, startMs: number): WarningPose {
  const p = clamp01((timeMs - startMs) / SWELL_BODY_TRANSITION_MS)
  return {
    x: SWELL_DISPLAY_POSITION.x * p,
    y: SWELL_DISPLAY_POSITION.y * p,
    scale: 1 + (3 - 1) * applyEasing(EASING_OUT, p),
    alpha: 1 - p,
  }
}

// ── 主体（圆盘 + 靶环 + 剩余次数）──────────────────────────────────────────────────────────────

/**
 * 主体容器的透明度：`StartTime` 起 200 ms 线性淡入（LS:159）；判定时刻起 300 ms `OutQuad` 淡出，起点是那一刻的透明度（LS:164-167，框架在新变换开始时截断同属性的旧变换）。
 * 判定在淡入未完成时发生，淡出就从那时的值起。`judgedAtMs` 为 null = 未判定。
 */
export function bodyAlphaAt(timeMs: number, startMs: number, judgedAtMs: number | null): number {
  const fadeIn = (t: number): number => clamp01((t - startMs) / SWELL_BODY_TRANSITION_MS)
  if (judgedAtMs === null || timeMs < judgedAtMs) return fadeIn(timeMs)
  const from = fadeIn(judgedAtMs)
  return from * (1 - applyEasing(EASING_OUT_QUAD, clamp01((timeMs - judgedAtMs) / SWELL_CLEAR_TRANSITION_MS)))
}

/**
 * 靶环（`spinner-approachcircle`）的边长（单位）：`ResizeTo(0.1 × 0.8, swell.Duration)`（LS:160）——官方是 `ResizeTo`（改 `Size`），不是 `ScaleTo`：
 * 精灵的 `Size` 在贴图设上时取贴图显示尺寸（框架 `Sprite.cs:184-185`），`StartTime` 起 `Duration` 线性缩到 0.08（`Easing.None`），再乘不变的 `Scale = 1.86 × 0.8`（LS:87）。
 * 显示尺寸 = 返回值 × `SWELL_APPROACH_SCALE`。`StartTime` 之前取贴图显示尺寸。
 */
export function approachSizeAt(timeMs: number, startMs: number, durationMs: number, textureDisplaySize: number): number {
  const p = durationMs > 0 ? clamp01((timeMs - startMs) / durationMs) : 1
  return textureDisplaySize + (SWELL_APPROACH_END_SIZE - textureDisplaySize) * p
}

/** 倒计时数字的缩放目标：`1.6 − 0.6 × 剩余 / 所需`（LS:136-137）。所需次数 ≤ 0 时按剩余 0 处理，避免除零。 */
export function remainingTextScaleTarget(requiredHits: number, numHits: number): number {
  if (!(requiredHits > 0)) return 1.6
  const remaining = requiredHits - numHits
  return 1.6 - 0.6 * (remaining / requiredHits)
}

/** 倒计时数字的内容：所需次数 − 已打次数（摇铃出现时等于所需次数，LS:122、:148-149）。 */
export function remainingText(requiredHits: number, numHits: number): string {
  return String(requiredHits - numHits)
}

/**
 * 圆盘 / 倒计时随帧推进的阻尼状态（官方 `LegacySwell.Update`，LS:127-139）：
 *   - 倒计时缩放：`DampContinuously(缩放, 目标, 17.5, |Δt|)`；
 *   - 圆盘旋转（度）：`DampContinuously(旋转, 180 × 命中数, 130, |Δt|)`；
 *   - 圆盘缩放：每次命中先 `min(0.94, 缩放 + 0.02)`（LS:123-125，`animateSwellProgress`），再 `DampContinuously(缩放, 0.8, 120, |Δt|)`；
 *     判定时刻起 300 ms `OutQuad` 再放大 0.05（LS:172，框架先应用变换再跑 `Update`，所以阻尼作用在变换值上）。
 * 初次出现、回退或命中数变少（seek）时直接到目标，不做阻尼（与扩张环同一约定，`TaikoPlayfieldRenderer.renderSwell`）。
 */
export class LegacySwellMotion {
  circleScale = SWELL_CIRCLE_SCALE
  circleRotationDeg = 0
  textScale = 1
  private hitsSeen = 0
  /** 已经折进圆盘缩放的命中数；渲染器据此判断命中数是否变少（seek）。 */
  get hits(): number {
    return this.hitsSeen
  }
  /** 判定时刻那一帧的圆盘缩放（放大 0.05 的基数）；未判定为 null。 */
  private clearBase: number | null = null

  /** 复位到摇铃刚出现的样子（`textScale` 初值 1、圆盘 0.8、不转）。池里回收时调用。 */
  reset(): void {
    this.circleScale = SWELL_CIRCLE_SCALE
    this.circleRotationDeg = 0
    this.textScale = 1
    this.hitsSeen = 0
    this.clearBase = null
  }

  /** 直接到目标（新出现 / seek）。 */
  snap(requiredHits: number, numHits: number): void {
    this.hitsSeen = numHits
    this.clearBase = null
    this.circleScale = SWELL_CIRCLE_SCALE
    this.circleRotationDeg = CIRCLE_ROTATION_PER_HIT_DEG * numHits
    this.textScale = remainingTextScaleTarget(requiredHits, numHits)
  }

  /** 推进一帧。`dtMs` 是游玩时间的帧间增量（可为负：官方取 `|Time.Elapsed|`）；`judgedAtMs` 为 null = 未判定。 */
  step(dtMs: number, timeMs: number, requiredHits: number, numHits: number, judgedAtMs: number | null): void {
    const elapsed = Math.abs(dtMs)
    while (this.hitsSeen < numHits) {
      this.hitsSeen++
      this.circleScale = Math.min(SWELL_CIRCLE_SCALE_MAX, this.circleScale + SWELL_CIRCLE_HIT_BUMP)
    }
    let scaleBeforeDamp = this.circleScale
    if (judgedAtMs !== null && timeMs >= judgedAtMs) {
      if (this.clearBase === null) this.clearBase = this.circleScale
      const p = clamp01((timeMs - judgedAtMs) / SWELL_CLEAR_TRANSITION_MS)
      scaleBeforeDamp = this.clearBase + CIRCLE_CLEAR_GROWTH * applyEasing(EASING_OUT_QUAD, p)
    } else {
      this.clearBase = null
    }
    this.textScale = dampContinuously(this.textScale, remainingTextScaleTarget(requiredHits, numHits), TEXT_SCALE_HALF_LIFE_MS, elapsed)
    this.circleRotationDeg = dampContinuously(this.circleRotationDeg, CIRCLE_ROTATION_PER_HIT_DEG * numHits, CIRCLE_ROTATION_HALF_LIFE_MS, elapsed)
    this.circleScale = dampContinuously(scaleBeforeDamp, SWELL_CIRCLE_SCALE, CIRCLE_SCALE_HALF_LIFE_MS, elapsed)
  }
}

// ── 完成图 `spinner-osu` ────────────────────────────────────────────────────────────────────────

export interface ClearPose {
  /** 偏移容器内的 Y（单位）。 */
  readonly y: number
  readonly scale: number
  readonly alpha: number
}

/**
 * 完成图：只在命中（`ArmedState.Hit`）时播（LS:171）。判定时刻瞬间显示（`FadeIn()`，Alpha 直接到 1），240 ms `Out` 上移 144（90 × 768/480）到 Y = −184、
 * 同时缩放 0.4 → 1（`Out`）；延迟 360 ms 后 300 ms 线性淡出（LS:173-185，`Delay` 从这串变换的起点算）。其余时候 Alpha 0、Y = −40。
 */
export function clearPoseAt(timeMs: number, judgedAtMs: number | null, hit: boolean): ClearPose {
  if (judgedAtMs === null || !hit || timeMs < judgedAtMs) return { y: SWELL_CLEAR_START_Y, scale: 1, alpha: 0 }
  const tau = timeMs - judgedAtMs
  const move = applyEasing(EASING_OUT, clamp01(tau / (CLEAR_FADE_IN_MS * 2)))
  const fade = clamp01((tau - CLEAR_FADE_IN_MS * 3) / (CLEAR_FADE_IN_MS * 2.5))
  return { y: SWELL_CLEAR_START_Y - SWELL_CLEAR_RISE * move, scale: 0.4 + (1 - 0.4) * move, alpha: 1 - fade }
}

/**
 * 整个摇铃还要画到什么时候：命中后 `Delay(660).FadeOut()`（DS:172-174，起点是判定时刻），未命中 `Delay(300).FadeOut()`（DS:168-170）。
 * 渲染器把它与「物件结束后 300 ms」取较大者，完成图的 660 ms 才放得完。
 */
export function swellLifetimeEndMs(endTimeMs: number, judgedAtMs: number | null, hit: boolean): number {
  if (judgedAtMs !== null && hit) return Math.max(endTimeMs + SWELL_CLEAR_TRANSITION_MS, judgedAtMs + 660)
  return endTimeMs + SWELL_CLEAR_TRANSITION_MS
}
