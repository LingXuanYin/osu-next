// 22h-1：可见性类 mod（HD / FI / CO / FL）的纯规则。不 import pixi、不碰 DOM；标量进标量出，
// 渲染器（22h-2）每帧直接调用，稳态不分配对象。唯一的可变状态是 `FlashlightSizeTween` 的三个数。
//
// 出处：`osu-lazer` 钉在 `pinned-b11b274d`，framework 钉在 `pinned-framework-2026.629.0`，都用
// `git show` 只读核对。每个导出的常量与公式都注了 `file:line`。
// 没有官方出处、只能自写的部分：FL 光斑的形状与过渡（见 `src/modes/flashlightBake.ts`，「未回源」），
// taiko 的 preempt（由调用方给，本仓绘制几何的对应物，「推断」）。
// 规则表、推断依据与未验证项：`.scratch/rebuild/lane-reports-2026-10-01/22h-evidence/phase1-design.md`。
//
// 票面裁定（2026-10-18）的几条直接落在这里：
//   - HD 的 alpha 只有 osu!、taiko、catch 是逐物件的；mania 的 HD、FI、CO 是遮罩（覆盖量），不是 alpha。
//   - 首个物件增强可见默认开（`OsuConfigManager.cs:162`）：osu! 保留 approach circle，taiko 第一个物件不淡出。
//   - FL 不改显示难度（CS、AR、OD、HP），与 `applyModsToDifficulty` 无关；D116 只在 osu! 难度技能里。

import type { RulesetId } from '../beatmap/types.ts'
import { isBreakTimeAt } from '../screens/localPlayingState.ts'
import { Easing, applyEasing } from '../storyboard/easing.ts'

/** 把 `x` 夹到 [0, 1]。 */
function clamp01(x: number): number {
  return x <= 0 ? 0 : x >= 1 ? 1 : x
}

// ─────────────────────────────────────────────────────────────────────────────
// osu!：HD
// ─────────────────────────────────────────────────────────────────────────────

/** `OsuModHidden.FADE_IN_DURATION_MULTIPLIER`（`OsuModHidden.cs:30`）：非滑条物件的淡入时长 = 0.4P（`:45-46`）。 */
export const OSU_HD_FADE_IN_MULTIPLIER = 0.4
/** `OsuModHidden.FADE_OUT_DURATION_MULTIPLIER`（`OsuModHidden.cs:31`）：圆圈、滑条、转盘的淡出时长 = 0.3P（`:165`）。 */
export const OSU_HD_FADE_OUT_MULTIPLIER = 0.3
/** `OsuHitObject.PREEMPT_MIN`（`OsuHitObject.cs:37`）：默认淡入的 AR>10 线性延伸的分界。 */
export const OSU_PREEMPT_MIN_MS = 450
/** `DrawableSliderTick.ANIM_DURATION`（`DrawableSliderTick.cs:19`）：tick 的进场时长。 */
export const OSU_SLIDER_TICK_ANIM_MS = 150
/** tick 淡出时长的上限（`OsuModHidden.cs:176`）。 */
export const OSU_HD_TICK_FADE_CAP_MS = 1000

/**
 * 默认淡入时长 `400 × min(1, P/450)`（`OsuHitObject.cs:180`）。滑条本体保留它（`OsuModHidden.cs:44-46`）。
 * AR>10（P<450）时淡入缩短，防止圆圈淡不满（`OsuHitObject.cs:176-179` 的注释）。
 */
export function osuDefaultFadeInMs(preemptMs: number): number {
  return 400 * Math.min(1, preemptMs / OSU_PREEMPT_MIN_MS)
}

/**
 * 圆圈（含滑条头）的 HD alpha（`t` 为谱面时间，`S` 为物件起点，`P` 为 TimePreempt）。
 * 淡入 0.4P 自 `S−P` 起（`OsuModHidden.cs:45-46`；初始变换锚在 `S−P`，`DrawableOsuHitObject.cs:124`、`DrawableHitObject.cs:472`）；
 * 淡出自 `S−0.6P` 起，时长 0.3P（`OsuModHidden.cs:164-165`）。
 * 峰值 1 出现在 `S−0.6P`。approach circle 不在本函数内：它由 `osuHdHidesApproachCircle` 决定。
 */
export function osuHdCircleAlpha(t: number, S: number, P: number): number {
  const fadeIn = clamp01((t - (S - P)) / (OSU_HD_FADE_IN_MULTIPLIER * P))
  const fadeOutStart = S - P + OSU_HD_FADE_IN_MULTIPLIER * P
  const fadeOut = 1 - clamp01((t - fadeOutStart) / (OSU_HD_FADE_OUT_MULTIPLIER * P))
  return Math.min(fadeIn, fadeOut)
}

/**
 * 滑条本体的 HD alpha。`F` 是滑条的默认淡入（`osuDefaultFadeInMs(P)`），`E` 是滑条终点时刻。
 * 淡入仍是默认的（`OsuModHidden.cs:44-46` 不改滑条），自 `S−P` 起。
 * 淡出自 `S−P+F` 起，时长 `E−(S−P+F)`，缓动 `Easing.Out`（`OsuModHidden.cs:121-123`，`:164,168`）。
 * `Easing.Out(u) = u(2−u)`（`DefaultEasingFunction.cs:50-52`），故 1 − Out(u) = (1−u)²。
 */
export function osuHdSliderBodyAlpha(t: number, S: number, P: number, F: number, E: number): number {
  const fadeIn = clamp01((t - (S - P)) / F)
  const fadeOutStart = S - P + F
  const u = clamp01((t - fadeOutStart) / (E - fadeOutStart))
  return Math.min(fadeIn, (1 - u) * (1 - u))
}

/**
 * 滑条 tick 的 HD 淡出分量（`T` 为 tick 时刻）。`d = min(P − 150, 1000)`，淡出自 `T−d` 起、时长 d（`OsuModHidden.cs:175-177`）。
 * 不含进场：tick 自 `T−P` 起用 `ANIM_DURATION` 淡入（`DrawableSliderTick.cs:76`，初始变换同上）。`P ≤ 1150` 时 `d = P−150`，
 * 于是淡出恰好从进场完成时（`T−P+150`）开始；`P > 1150` 时 d 被 1000 上限截断，淡出晚于进场完成，中间是一段全亮（官方原样）。
 * 调用方把它与进场 alpha 相乘。
 */
export function osuHdTickAlpha(t: number, T: number, P: number): number {
  const d = Math.min(P - OSU_SLIDER_TICK_ANIM_MS, OSU_HD_TICK_FADE_CAP_MS)
  return 1 - clamp01((t - (T - d)) / d)
}

/**
 * 转盘的 HD 淡出分量（`E` 为转盘终点时刻）。自 `E` 起、时长 0.3P（`OsuModHidden.cs:179-180`）。
 */
export function osuHdSpinnerAlpha(t: number, E: number, P: number): number {
  return 1 - clamp01((t - E) / (OSU_HD_FADE_OUT_MULTIPLIER * P))
}

/**
 * approach circle 是否在 HD 下隐藏（`OsuModHidden.cs:73`）：普通 HD 在 `S−P` 时隐藏它；
 * 增强可见的第一个物件保留它（`:111-115` 只淡出 CirclePiece）。
 */
export function osuHdHidesApproachCircle(increasedVisibility: boolean): boolean {
  return !increasedVisibility
}

// ─────────────────────────────────────────────────────────────────────────────
// taiko：HD
// ─────────────────────────────────────────────────────────────────────────────

/** `TaikoModHidden.fade_out_start_time`（`TaikoModHidden.cs:25`）：淡出起点，相对 preempt 的比例。 */
export const TAIKO_HD_FADE_OUT_START = 1
/** `TaikoModHidden.fade_out_duration`（`TaikoModHidden.cs:31`）：淡出时长，相对 preempt 的比例。 */
export const TAIKO_HD_FADE_OUT_DURATION = 0.375

/**
 * taiko 鼓面物件（鼓卷 tick 与击打）的 HD alpha。`preempt` 由调用方给：官方 `preempt = TimeRange / multiplier`（`TaikoModHidden.cs:51`），
 * 本仓由 `taikoObjectPreemptMs(timeRangeMs, scrollPxPerMs)`（`taikoPreempt.ts`）算出，滚速是绝对标度（18h，D258；此前对第一个物件归一化，已废止）。
 * 淡出自 `S−preempt` 起，时长 0.375·preempt（`TaikoModHidden.cs:51-57`）。
 */
export function taikoHdAlpha(t: number, S: number, preempt: number): number {
  const start = S - preempt * TAIKO_HD_FADE_OUT_START
  const duration = preempt * TAIKO_HD_FADE_OUT_DURATION
  return 1 - clamp01((t - start) / duration)
}

/**
 * taiko 的增强可见态是空操作（`TaikoModHidden.cs:40-43`）：第一个物件 alpha 恒为 1，永不淡出。
 * 普通态才调 `taikoHdAlpha`。
 */
export function taikoHdAlphaForObject(t: number, S: number, preempt: number, increasedVisibility: boolean): number {
  return increasedVisibility ? 1 : taikoHdAlpha(t, S, preempt)
}

// ─────────────────────────────────────────────────────────────────────────────
// catch：HD
// ─────────────────────────────────────────────────────────────────────────────

/** `CatchModHidden.fade_out_offset_multiplier`（`CatchModHidden.cs:20`）：淡出起点 = S − 0.6P。 */
export const CATCH_HD_FADE_OUT_OFFSET = 0.6
/** `CatchModHidden.fade_out_duration_multiplier`（`CatchModHidden.cs:21`）：S − 0.44P 时完全不可见。 */
export const CATCH_HD_FADE_OUT_DURATION = 0.44

/**
 * catch 的 HD alpha（`P` 由 `catchFallModel(AR).timePreemptMs` 给出，19h）。
 * `offset = 0.6P`，`duration = offset − 0.44P = 0.16P`（`CatchModHidden.cs:55-59`）。
 * 增强态与普通态相同（`CatchModHidden.cs:31-32`），所以没有对应的增强函数。
 */
export function catchHdAlpha(t: number, S: number, P: number): number {
  const offset = P * CATCH_HD_FADE_OUT_OFFSET
  const duration = offset - P * CATCH_HD_FADE_OUT_DURATION
  return 1 - clamp01((t - (S - offset)) / duration)
}

// ─────────────────────────────────────────────────────────────────────────────
// mania：HD / FI / CO 的遮罩
// ─────────────────────────────────────────────────────────────────────────────

/** 参考播放区高度（`ManiaModHidden.cs:26`，osu!stable 的 768）。 */
export const MANIA_REFERENCE_PLAYFIELD_HEIGHT = 768
/** `ManiaModHidden.MIN_COVERAGE`（`ManiaModHidden.cs:28`）。 */
export const MANIA_HD_MIN_COVERAGE_PX = 160
/** `ManiaModHidden.MAX_COVERAGE`（`ManiaModHidden.cs:29`）。 */
export const MANIA_HD_MAX_COVERAGE_PX = 400
/** `coverage_increase_per_combo`（`ManiaModHidden.cs:30`）。 */
export const MANIA_HD_COVERAGE_PER_COMBO = 0.5
/** 渐变段高度，相对遮罩容器高度恒为 0.25（`PlayfieldCoveringWrapper.cs:82`）。 */
export const MANIA_COVER_GRADIENT_FRACTION = 0.25
/** 阻尼半衰期（`PlayfieldCoveringWrapper.cs:132-133`）。 */
export const COVER_DAMP_HALF_TIME_MS = 25

/**
 * mania HD / FI 的覆盖量，相对 768 参考高度（`ManiaModHidden.cs:60-65`）：`min(400, 160 + 0.5·combo) / 768`。
 * 休息时为 0（`:62-63`）。覆盖量随连击增大，不是按时间的淡出。
 */
export function maniaHdCoverage(combo: number, isBreak: boolean): number {
  if (isBreak) return 0
  return Math.min(MANIA_HD_MAX_COVERAGE_PX, MANIA_HD_MIN_COVERAGE_PX + combo * MANIA_HD_COVERAGE_PER_COMBO) / MANIA_REFERENCE_PLAYFIELD_HEIGHT
}

/**
 * HD / FI 的覆盖高度占遮罩容器的比例（`ManiaModHidden.cs:94-103`，`LegacyPlayfieldCover.GetHeight`）：
 * `coverage·768 / |768 − hitPosition|`。`hitPosition` 是判定线位置（本仓默认 150，见报告 §2.4；官方缺省 `Stage.HIT_TARGET_POSITION = 110`，`Stage.cs:38`）。
 */
export function maniaHdFilledFraction(coverage: number, hitPositionLogical: number): number {
  const available = Math.abs(MANIA_REFERENCE_PLAYFIELD_HEIGHT - hitPositionLogical)
  if (available === 0) return coverage
  return (coverage * MANIA_REFERENCE_PLAYFIELD_HEIGHT) / available
}

/** CO 的覆盖高度占比即 coverage 本身（基类 `GetHeight` 恒等，`PlayfieldCoveringWrapper.cs:143`）。 */
export function maniaCoverFilledFraction(coverage: number): number {
  return coverage
}

/** 遮罩的展开方向：`along` 贴出生侧（`CoverExpandDirection.AlongScroll`），`against` 贴判定线侧（`AgainstScroll`）。 */
export type CoverDirection = 'along' | 'against'

/** `filled` 的像素高度 = 占比 × 滚动长度（本仓的音符路径长度，对应官方 HitObjectContainer 的高度，报告 §3.6）。 */
export function coverFilledPx(filledFraction: number, scrollLengthPx: number): number {
  return filledFraction * scrollLengthPx
}

/** 渐变段像素高度（`PlayfieldCoveringWrapper.cs:82`）：恒为滚动长度的 0.25。 */
export function coverGradientPx(scrollLengthPx: number): number {
  return MANIA_COVER_GRADIENT_FRACTION * scrollLengthPx
}

/**
 * `filled` 区域的起点，沿滚动轴从出生侧量（0 在顶，`scrollLengthPx` 在判定线）。
 * `filled` 锚在容器底（`PlayfieldCoveringWrapper.cs:88-93`）。`along` 时 `Scale = 1`（`:153`），下滚时容器旋转 180°（`:146`），
 * 所以贴出生侧；`against` 时 `Scale = (1, −1)`，抵消旋转，贴判定线侧。
 */
export function coverFilledStartPx(direction: CoverDirection, filledPx: number, scrollLengthPx: number): number {
  return direction === 'along' ? 0 : scrollLengthPx - filledPx
}

/**
 * 渐变段的起点（同一坐标系）。渐变紧贴 `filled` 的外侧（`PlayfieldCoveringWrapper.cs:137`，`Y = −GetHeight`）：
 * `along` 时在 `filled` 之下（朝判定线），`against` 时在 `filled` 之上（朝出生侧）。渐变 alpha 在 `filled` 边缘为 1。
 */
export function coverGradientStartPx(direction: CoverDirection, filledPx: number, scrollLengthPx: number): number {
  return direction === 'along' ? filledPx : scrollLengthPx - filledPx - coverGradientPx(scrollLengthPx)
}

/**
 * 覆盖量的阻尼：`Interpolation.DampContinuously(current, target, 25, |Δt|)`（`PlayfieldCoveringWrapper.cs:132`，`Interpolation.cs:47-51`）。
 * 等价于 `target + (current − target)·0.5^(|Δt|/25)`。加载时的瞬时到位由调用方决定（`:111`）。
 */
export function coverDamp(current: number, target: number, elapsedMs: number): number {
  return target + (current - target) * Math.pow(0.5, Math.abs(elapsedMs) / COVER_DAMP_HALF_TIME_MS)
}

// ─────────────────────────────────────────────────────────────────────────────
// Flashlight：尺寸、形状、跟随
// ─────────────────────────────────────────────────────────────────────────────

/** 尺寸过渡时长（`ModFlashlight.cs:56`，`FLASHLIGHT_FADE_DURATION`）。#10 A8 起只剩 mania 还用这个固定时长（`ManiaModFlashlight.cs` 的 `UpdateFlashlightSize` 仍是 `TransformTo(…, FLASHLIGHT_FADE_DURATION)`）；
 *  osu!、taiko、catch 改成恒速（`flashlightTransitionDurationMs`，ppy/osu 44f9665）。 */
export const FLASHLIGHT_FADE_DURATION_MS = 800
/** 休息时段的尺寸倍率（基类 `ModFlashlight.BreakTimeScale => 2.5f`，44f9665 `ModFlashlight.cs:187`）；catch 覆写成 1.538（见 `FLASHLIGHT_BREAK_MULTIPLIER_CATCH`）。 */
export const FLASHLIGHT_BREAK_MULTIPLIER = 2.5
/** catch 的休息倍率（`CatchModFlashlight.cs:55` `BreakTimeScale => 1.538f`，≈ 8.0 / 5.2；44f9665）。 */
export const FLASHLIGHT_BREAK_MULTIPLIER_CATCH = 1.538

/** 一个模式休息时的尺寸倍率。 */
export function flashlightBreakMultiplier(mode: RulesetId): number {
  return mode === 'catch' ? FLASHLIGHT_BREAK_MULTIPLIER_CATCH : FLASHLIGHT_BREAK_MULTIPLIER
}

/**
 * 尺寸过渡的恒定速度（相对 `DefaultFlashlightSize`，每毫秒）：osu!、taiko 1.875 / 1000（stable 每帧 0.1 / 3.2，60 fps，`OsuModFlashlight.cs:106`、`TaikoModFlashlight.cs:60`），
 * catch 1.154 / 1000（0.1 / 5.2，`CatchModFlashlight.cs:78`）；mania 没改，仍是固定 800 ms（`null`）。出处 ppy/osu 44f9665。
 */
export const FLASHLIGHT_SCALE_ANIMATION_SPEED_PER_MS: Readonly<Record<RulesetId, number | null>> = {
  osu: 1.875 / 1000,
  taiko: 1.875 / 1000,
  catch: 1.154 / 1000,
  mania: null,
}

/**
 * 各模式的默认尺寸（`OsuModFlashlight.cs:43`、`TaikoModFlashlight.cs:26`、`CatchModFlashlight.cs:25`、`ManiaModFlashlight.cs:27`）。
 * 这是官方的数字，不是几何的意义：半径还是直径、光带总高还是半高，都未回源（报告 §1.3）。
 */
export const FLASHLIGHT_DEFAULT_SIZE: Readonly<Record<RulesetId, number>> = {
  osu: 125,
  taiko: 200,
  catch: 203.125,
  mania: 50,
}

/** `SizeMultiplier` 的官方范围（精度均 0.1）：osu! `OsuModFlashlight.cs:34-39`，taiko `TaikoModFlashlight.cs:17-22`，catch `CatchModFlashlight.cs:16-21`，mania `ManiaModFlashlight.cs:18-23`。 */
export const FLASHLIGHT_SIZE_MULTIPLIER_RANGE: Readonly<Record<RulesetId, readonly [number, number]>> = {
  osu: [0.5, 2],
  taiko: [0.5, 1.5],
  catch: [0.5, 1.5],
  mania: [0.5, 3],
}

/**
 * 连击缩放（`ModFlashlight.cs:174-182`）：≥200 取 0.625，≥100 取 0.8125，否则 1。catch 覆写为 0.770 / 0.885（`CatchModFlashlight.cs:50-58`）。
 */
export function flashlightComboScale(mode: RulesetId, combo: number): number {
  if (mode === 'catch') {
    if (combo >= 200) return 0.77
    if (combo >= 100) return 0.885
    return 1
  }
  if (combo >= 200) return 0.625
  if (combo >= 100) return 0.8125
  return 1
}

/**
 * 目标尺寸（像素，本仓单位见报告 §3.4）：`default × sizeMultiplier × (休息 ? BreakTimeScale : combo 缩放 ? comboScale : 1)`（`ModFlashlight.cs:171-180`，44f9665 后）。
 * 休息优先于连击（`:166-169`）。mania 的 `comboBasedSize` 默认 false（`ManiaModFlashlight.cs:25`）。
 */
export function flashlightTargetSizePx(mode: RulesetId, sizeMultiplier: number, comboBasedSize: boolean, combo: number, isBreak: boolean): number {
  let size = FLASHLIGHT_DEFAULT_SIZE[mode] * sizeMultiplier
  if (isBreak) size *= flashlightBreakMultiplier(mode)
  else if (comboBasedSize) size *= flashlightComboScale(mode, combo)
  return size
}

/**
 * taiko FL 光斑中心（画布像素，x、y 同值）：`new Vector2(208 × STABLE_MAGIC_SCALE_FACTOR × drawableRuleset.PlayfieldAdjustmentContainer.Scale.X)`
 * （`TaikoModFlashlight.cs:80`，ppy/osu 9f227ed，#10 A8）。`STABLE_MAGIC_SCALE_FACTOR = 1.6`（`LegacySkin.cs:39`），所以是 332.8 个局部单位。
 *
 * `PlayfieldAdjustmentContainer.Scale.X` 在本仓的对应量：`TaikoPlayfieldAdjustmentContainer.Update`（`:36-56`）里
 * `Scale = Parent.ChildSize.Y / 768 × (relativeHeight / base_relative_height)`，而容器高 `TaikoPlayfield.BASE_HEIGHT = 200` 个局部单位、屏上高 = `barHeight`，
 * 所以 `Scale.X = barHeight / 200`（宽高比夹紧与 1/3 封顶都已在 `barHeight` 里）——也就是本仓全体 taiko 常数用的「1 局部单位 = barHeight / 200 px」。
 * 光斑自己的局部空间是整块游玩区（覆盖层），与 `PlayfieldAdjustmentContainer` 同属 `DrawableRuleset`，没有额外缩放。
 */
export const TAIKO_FLASHLIGHT_CENTRE_UNITS = 208 * 1.6

export function taikoFlashlightCentrePx(barHeightPx: number): number {
  return (TAIKO_FLASHLIGHT_CENTRE_UNITS * barHeightPx) / 200
}

/** 光斑的烘焙形状：osu!、taiko、catch 是圆斑，mania 是竖向的光带（`ManiaModFlashlight.cs:61`）。 */
export function flashlightShapeOf(mode: RulesetId): 'circle' | 'band' {
  return mode === 'mania' ? 'band' : 'circle'
}

/**
 * 平滑度（`FlashlightSmoothness`）：osu!、taiko、catch 为 1.4（`OsuModFlashlight.cs:65`、`TaikoModFlashlight.cs:49`、`CatchModFlashlight.cs:47`）；
 * mania 未覆写，取基类默认 1.1（`ModFlashlight.cs:226`）。
 */
export function flashlightSmoothness(mode: RulesetId): number {
  return mode === 'mania' ? 1.1 : 1.4
}

/**
 * 尺寸过渡的时长（ms）：osu!、taiko、catch 是恒速——`|当前尺寸 − 目标尺寸| / DefaultFlashlightSize / 速度`（44f9665，`OsuModFlashlight.cs:108-110` 等：
 * `relativeDelta = Math.Abs(FlashlightSize.Y - size) / DefaultFlashlightSize; duration = relativeDelta / scale_animation_speed`），
 * 起点取调用那一刻正在播的值（过渡中途再改目标时是那时的值）；mania 仍是固定 800 ms。`DefaultFlashlightSize` 不含 `SizeMultiplier`。
 */
export function flashlightTransitionDurationMs(mode: RulesetId, fromPx: number, toPx: number): number {
  const speed = FLASHLIGHT_SCALE_ANIMATION_SPEED_PER_MS[mode]
  if (speed === null) return FLASHLIGHT_FADE_DURATION_MS
  return Math.abs(fromPx - toPx) / FLASHLIGHT_DEFAULT_SIZE[mode] / speed
}

/**
 * 尺寸过渡的当前值：线性（`TransformTo` 默认 `Easing.None`，`TransformableExtensions.cs:34`），时长由 `durationMs` 给（`flashlightTransitionDurationMs`；缺省 800 ms 是 mania 的固定时长）。
 * `nowMs` 是谱面时间（暂停时由调用方冻结）；`nowMs` 早于 `startMs` 时钳在起点；时长为 0 时直接到目标。
 */
export function flashlightSizeAt(fromPx: number, toPx: number, startMs: number, nowMs: number, durationMs = FLASHLIGHT_FADE_DURATION_MS): number {
  if (!(durationMs > 0)) return nowMs < startMs ? fromPx : toPx
  const p = clamp01((nowMs - startMs) / durationMs)
  return fromPx + (toPx - fromPx) * p
}

/**
 * 尺寸过渡的状态：`{from, to, startMs}` 三个标量（报告 §3.4）。只写字段，不分配。
 * - 初次到位是瞬时的（构造时给 `initialPx`）。
 * - 中途改目标，从此刻的当前值重起，而不是跳回上一段的起点（`setTarget`）。目标没变则不重起。
 * - seek 或大幅回退直接跳到目标（`snapTo`）。
 */
export class FlashlightSizeTween {
  private fromPx: number
  private toPx: number
  private startMs: number
  private durationMs = 0
  private readonly mode: RulesetId

  // 不用构造函数参数属性：`node --test` 的类型剥离不支持它（`erasableSyntaxOnly`）。
  constructor(initialPx: number, nowMs: number, mode: RulesetId) {
    this.fromPx = initialPx
    this.toPx = initialPx
    this.startMs = nowMs
    this.mode = mode
  }

  valueAt(nowMs: number): number {
    return flashlightSizeAt(this.fromPx, this.toPx, this.startMs, nowMs, this.durationMs)
  }

  setTarget(targetPx: number, nowMs: number): void {
    if (targetPx === this.toPx) return
    this.fromPx = this.valueAt(nowMs)
    this.toPx = targetPx
    this.startMs = nowMs
    this.durationMs = flashlightTransitionDurationMs(this.mode, this.fromPx, targetPx)
  }

  snapTo(targetPx: number, nowMs: number): void {
    this.fromPx = targetPx
    this.toPx = targetPx
    this.startMs = nowMs
    this.durationMs = 0
  }
}

/** osu! FL 跟随延迟的默认值（`OsuModFlashlight.cs:24`）。范围 [120, 1200]，精度 120（`:26-32`）。 */
export const OSU_FLASHLIGHT_DEFAULT_FOLLOW_DELAY_MS = 120

/**
 * osu! 光斑跟随光标的单轴步进（`OsuModFlashlight.cs:79-80`）：
 * `pos += (dest − pos)·Out(min(|dt|, delay)/delay)`。`elapsedFrameMs` 由调用方注入（游玩时间的帧间增量，见 `osuFlashlightElapsedFrameMs`），本函数不读时钟。
 */
export function osuFlashlightFollowStep(pos: number, dest: number, elapsedFrameMs: number, followDelayMs: number): number {
  if (followDelayMs <= 0) return dest
  const p = clamp01(Math.min(Math.abs(elapsedFrameMs), followDelayMs) / followDelayMs)
  return pos + (dest - pos) * applyEasing(Easing.Out, p)
}

// ─────────────────────────────────────────────────────────────────────────────
// 配置：mods + 设置 → 渲染器要的形状
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 渲染器拿到的可见性配置（报告 §3.1）。
 * `breaks` 与 `gameplayStartTimeMs` 依赖谱面，`buildVisibilityConfig` 不知道谱面，给出空值；
 * 22h-2 在 `loadBeatmap` 之后填入（`gameplayStartTimeMs` 为 null 即尚未给出）。
 */
export interface VisibilityConfig {
  /** 是 HD 族的淡出：osu!、taiko、catch 的 HD；mania 的 HD 与 FI。mania 里要用 `fadeIn` 区分 FI。 */
  readonly hidden: boolean
  /** FL 的参数；没有 FL 时为 null。`followDelayMs` 只有 osu! 读，其它模式给出的值无意义。 */
  readonly flashlight: { readonly sizeMultiplier: number; readonly comboBasedSize: boolean; readonly followDelayMs: number } | null
  /** mania 的 CO；没有 CO 时为 null。HD 与 FI 的覆盖量随连击，不在这里。 */
  readonly cover: { readonly coverage: number; readonly direction: CoverDirection } | null
  /** mania 的 FI：`hidden` 同时为真，遮罩方向为 along（`ManiaModFadeIn.cs:27`）。 */
  readonly fadeIn: boolean
  /** osu! HD 的 `only_fade_approach_circles`（`OsuModHidden.cs:23-24`，默认 false）。 */
  readonly onlyFadeApproachCircles: boolean
  /** 首个物件增强可见，默认 true（`OsuConfigManager.cs:162`）。 */
  readonly increaseFirstObjectVisibility: boolean
  /** 谱面的休息时段，由调用方填入。 */
  readonly breaks: readonly { readonly startTime: number; readonly endTime: number }[]
  /** 游玩开始的谱面时间，由调用方填入（osu! 的值依赖 AR，`DrawableOsuRuleset.cs:82-90`）；null 为尚未给出。 */
  readonly gameplayStartTimeMs: number | null
}

/**
 * 设置项（报告 §3.1 与票面裁定第 4 条）。缺省一律用官方默认值。范围与精度夹紧在
 * `buildVisibilityConfig` 里做。22i 的设置模型只往这里喂值。
 */
export interface VisibilitySettings {
  /** osu! HD 的 `only_fade_approach_circles`（默认 false）。 */
  readonly onlyFadeApproachCircles?: boolean
  /** FL 的 `size_multiplier`（默认 1，范围按模式，精度 0.1）。 */
  readonly flashlightSizeMultiplier?: number
  /** FL 的 `combo_based_size`（默认：mania false，其它 true）。 */
  readonly flashlightComboBasedSize?: boolean
  /** osu! FL 的 `follow_delay`（默认 120，范围 [120, 1200]，精度 120）。 */
  readonly flashlightFollowDelayMs?: number
  /** CO 的 `coverage`（默认 0.5，范围 [0.2, 0.8]，精度 0.1）。 */
  readonly coverCoverage?: number
  /** CO 的 `direction`（默认 along，`ManiaModCover.cs:44-45`）。 */
  readonly coverDirection?: CoverDirection
  /** 首个物件增强可见（默认 true）。 */
  readonly increaseFirstObjectVisibility?: boolean
}

const COVER_COVERAGE_RANGE: readonly [number, number] = [0.2, 0.8]
const COVER_COVERAGE_PRECISION = 0.1
const COVER_COVERAGE_DEFAULT = 0.5
const FOLLOW_DELAY_RANGE: readonly [number, number] = [120, 1200]
const FOLLOW_DELAY_PRECISION = 120
const SIZE_MULTIPLIER_PRECISION = 0.1

/** 夹到 [min, max]，再吸附到 precision 的整数倍（与官方 `BindableNumber` 的 `MinValue`/`MaxValue`/`Precision` 同义）。 */
function snapSetting(value: number, min: number, max: number, precision: number): number {
  const clamped = Math.min(max, Math.max(min, value))
  return Number((Math.round(clamped / precision) * precision).toFixed(9))
}

/**
 * 由模式、mods（acronym 列表）与设置构造渲染器的可见性配置（纯函数）。
 * 只看本模式里有效的 mod：`FI` 与 `CO` 只在 mania 生效；互斥（mania 的 HD、FI、CO、FL 两两互斥）由目录与挑战互斥表保证，本函数不校验。
 */
export function buildVisibilityConfig(mode: RulesetId, mods: readonly string[], settings: VisibilitySettings = {}): VisibilityConfig {
  const isMania = mode === 'mania'
  const hd = mods.includes('HD')
  const fi = isMania && mods.includes('FI')
  const co = isMania && mods.includes('CO')
  const fl = mods.includes('FL')

  const sizeRange = FLASHLIGHT_SIZE_MULTIPLIER_RANGE[mode]
  return {
    hidden: hd || fi,
    flashlight: fl
      ? {
          sizeMultiplier: snapSetting(settings.flashlightSizeMultiplier ?? 1, sizeRange[0], sizeRange[1], SIZE_MULTIPLIER_PRECISION),
          comboBasedSize: settings.flashlightComboBasedSize ?? !isMania,
          followDelayMs: snapSetting(settings.flashlightFollowDelayMs ?? OSU_FLASHLIGHT_DEFAULT_FOLLOW_DELAY_MS, FOLLOW_DELAY_RANGE[0], FOLLOW_DELAY_RANGE[1], FOLLOW_DELAY_PRECISION),
        }
      : null,
    cover: co
      ? {
          coverage: snapSetting(settings.coverCoverage ?? COVER_COVERAGE_DEFAULT, COVER_COVERAGE_RANGE[0], COVER_COVERAGE_RANGE[1], COVER_COVERAGE_PRECISION),
          direction: settings.coverDirection ?? 'along',
        }
      : null,
    fadeIn: fi,
    onlyFadeApproachCircles: hd && mode === 'osu' && (settings.onlyFadeApproachCircles ?? false),
    increaseFirstObjectVisibility: settings.increaseFirstObjectVisibility ?? true,
    breaks: [],
    gameplayStartTimeMs: null,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 休息判定（22h-2 追加）：官方 `BreakTracker.updateBreakTime` 的完整判定
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 官方 `BreakTracker.cs:54-68`（`pinned-b11b274d`）：
 *   `IsInAny(time)` → 休息；否则 `time < gameplayStartTime || scoreProcessor.HasCompleted`。
 * 第一支（落在某个有效休息区间内，`BreakPeriod.HasEffect` 与 `EndTime − BREAK_FADE_DURATION` 的收窄）是
 * `src/screens/localPlayingState.ts` 的 `isBreakTimeAt`，这里原样复用，不复制 650 / 325 两个常量。
 * 本函数补上它没建模的另外两支：
 *   - 开局之前：`tMs < gameplayStartTimeMs`（`gameplayStartTimeMs` 为 null 表示调用方还没给出，这一支不成立）；
 *   - 已完成：`completed`（`ScoreProcessor.HasCompleted`，调用方传 `ruleset.isComplete()`）。
 * FL 的休息放大（×2.5，`ModFlashlight.cs:166-167`）与 mania HD / FI 的覆盖量归零（`ManiaModHidden.cs:62-63`）都读这个判定。
 */
export function visibilityIsBreakTime(
  breaks: readonly { readonly startTime: number; readonly endTime: number }[],
  tMs: number,
  gameplayStartTimeMs: number | null,
  completed: boolean,
): boolean {
  if (isBreakTimeAt(breaks, tMs)) return true
  if (gameplayStartTimeMs !== null && tMs < gameplayStartTimeMs) return true
  return completed
}
