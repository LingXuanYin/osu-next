// 光标层的纯函数（17c 段 A）。每个导出的官方出处写在它上面：osu 部分参照 pinned-b11b274d，
// 框架部分参照 pinned-framework-2026.629.0。不引 Pixi、不碰 DOM；段 B 的渲染器把这些数拿去设节点属性。
import { Easing, applyEasing } from '../../storyboard/easing.ts'
import { csToRadius, csToScale, fround32 } from '../../difficulty/difficultyRanges.ts'
import { lerpColourLinear } from '../catch/catchHyperTint.ts'

/** 官方 BeatmapDifficulty.DEFAULT_DIFFICULTY（BeatmapDifficulty.cs:14）。 */
const DEFAULT_DIFFICULTY = 5
/** 官方 OsuHitObject.OBJECT_RADIUS（OsuHitObject.cs:22）。 */
const OBJECT_RADIUS = 64
/** 官方 OsuHitObject.OBJECT_DIMENSIONS = OBJECT_RADIUS × 2（OsuHitObject.cs:27）。 */
const OBJECT_DIMENSIONS = OBJECT_RADIUS * 2
/** 官方 OsuPlayfield.BASE_SIZE = (512, 384)（OsuPlayfield.cs:47）。 */
const PLAYFIELD_WIDTH = 512
const PLAYFIELD_HEIGHT = 384

/**
 * 按官方的 transform 语义取值：elapsed < 0 取起点，elapsed >= duration 取终点（含瞬时变换 duration = 0），
 * 其余为 from + (to − from) × easing(elapsed / duration)；easing 为 null 时线性。
 * 与 failIndicator.ts 里的 transformAt 同一语义（TransformBindable.cs:26-29、TransformCustom.cs:176-179）；
 * 那一份是模块私有的，这里不改它，另写一份。
 */
function transformAt(elapsedMs: number, from: number, to: number, durationMs: number, easing: Easing | null): number {
  if (elapsedMs < 0) return from
  if (elapsedMs >= durationMs) return to
  const progress = elapsedMs / durationMs
  const eased = easing === null ? progress : applyEasing(easing, progress)
  return from + (to - from) * eased
}

// ---- 光标缩放（OsuCursor.cs） ----

/**
 * 官方 OsuCursor.GetScaleForCircleSize（latest-20261126 的 OsuCursor.cs:133，ppy/osu PR 39155）：
 * 1.8f × CalculateScaleFromCircleSize(cs)（缺省 applyFudge = false）= 0.9 × (1 − 0.14 × (cs − 5))。
 * CS 5 为 0.9，CS 7 为 0.648，CS 4 为 1.026。旧式 1 − 0.7 × (1 + cs − 5) / 5 已被取代。
 */
export function cursorScaleForCircleSize(circleSize: number): number {
  return fround32(fround32(1.8) * csToScale(circleSize, false))
}

/**
 * 官方 OsuCursor.CalculateCursorScale（OsuCursor.cs:103-114）：用户尺寸 × mod 缩放；自动尺寸开且有谱面时再乘
 * GetScaleForCircleSize。circleSize 为 null 表示没有谱面（官方 `state != null` 不成立，:107）。
 */
export function cursorScaleFor(input: {
  readonly userScale: number
  readonly modScaleAdjust: number
  readonly autoSize: boolean
  readonly circleSize: number | null
}): number {
  let scale = input.userScale * input.modScaleAdjust
  if (input.autoSize && input.circleSize !== null) scale *= cursorScaleForCircleSize(input.circleSize)
  return scale
}

// ---- 按下放大与松开收回（SkinnableCursor.cs:11-23） ----

/**
 * 按下放大（SkinnableCursor.cs:14-18）：先瞬时 ScaleTo(1)，再 ScaleTo(1.2, 400, OutElasticHalf)，起点固定为 1。
 * OutElasticHalf 会越过 1.2，这是官方行为（用例里有一条写明）。
 */
export function cursorExpandScaleAt(elapsedMs: number): number {
  return transformAt(elapsedMs, 1, 1.2, 400, Easing.OutElasticHalf)
}

/**
 * 松开收回（SkinnableCursor.cs:20-23）：ScaleTo(1, 400, OutQuad)。起点是调用方传入的当前值 fromScale，
 * 官方从 ExpandTarget 的当前 Scale 出发。
 */
export function cursorContractScaleAt(elapsedMs: number, fromScale: number): number {
  return transformAt(elapsedMs, fromScale, 1, 400, Easing.OutQuad)
}

// ---- 旧版光标（LegacyCursor.cs，39g） ----

/** 旧版光标的按下 / 松开动画（LegacyCursor.cs:16-17、:62-69）：放大到 1.3 倍、100 ms、`Easing.Out`；比内置的 1.2 倍 / 400 ms 快。 */
const LEGACY_CURSOR_PRESSED_SCALE = 1.3
const LEGACY_CURSOR_SCALE_MS = 100

/** 旧版光标按下放大（LegacyCursor.cs:62-64）：先瞬时 ScaleTo(1)，再 ScaleTo(1.3, 100, Easing.Out)。 */
export function legacyCursorExpandScaleAt(elapsedMs: number): number {
  return transformAt(elapsedMs, 1, LEGACY_CURSOR_PRESSED_SCALE, LEGACY_CURSOR_SCALE_MS, Easing.Out)
}

/** 旧版光标松开收回（LegacyCursor.cs:68）：ScaleTo(1, 100, Easing.Out)，起点是调用方传入的当前值。 */
export function legacyCursorContractScaleAt(elapsedMs: number, fromScale: number): number {
  return transformAt(elapsedMs, fromScale, 1, LEGACY_CURSOR_SCALE_MS, Easing.Out)
}

/** 旧版光标 `cursor` 精灵的转速（LegacyCursor.cs:14、:57）：`Spin(REVOLUTION_DURATION = 10000, Clockwise)`，即每 10 秒顺时针一整圈。 */
const LEGACY_CURSOR_REVOLUTION_MS = 10000

/** 光标从开始转起过去 `elapsedMs` 之后的转角（弧度，顺时针为正，与 Pixi 的 `rotation` 同向）。 */
export function legacyCursorRotationAt(elapsedMs: number): number {
  return (2 * Math.PI * elapsedMs) / LEGACY_CURSOR_REVOLUTION_MS
}

// ---- 叠层盖住与移开（OsuCursorContainer.cs:129-139） ----

/** 光标的一组可动属性：透明度与缩放。 */
export interface CursorPose {
  readonly alpha: number
  readonly scale: number
}

/**
 * 淡入（OsuCursorContainer.cs:129-133）：fadeContainer.FadeTo(1, 300, OutQuint)，ActiveCursor.ScaleTo(1, 400, OutQuint)。
 * 透明度作用于 fadeContainer（OsuCursorContainer.cs:38-47 把拖尾、涟漪放在它下面；光标经 CursorContainer.cs:38
 * 的 Add 进 Content，Container.cs:217-228 的 Add 落到 Content，而 Content 在这里就是 fadeContainer）；缩放作用于
 * OsuCursor 本身，与用户尺寸（OsuCursor.cs:82 的 cursorScaleContainer）相乘。
 * 起点 from 由调用方传入。
 */
export function cursorPopInAt(elapsedMs: number, from: CursorPose): CursorPose {
  return {
    alpha: transformAt(elapsedMs, from.alpha, 1, 300, Easing.OutQuint),
    scale: transformAt(elapsedMs, from.scale, 1, 400, Easing.OutQuint),
  }
}

/** 淡出（OsuCursorContainer.cs:135-139）：FadeTo(0.05, 450, OutQuint)，ScaleTo(0.8, 450, OutQuint)。起点由调用方传入。 */
export function cursorPopOutAt(elapsedMs: number, from: CursorPose): CursorPose {
  return {
    alpha: transformAt(elapsedMs, from.alpha, 0.05, 450, Easing.OutQuint),
    scale: transformAt(elapsedMs, from.scale, 0.8, 450, Easing.OutQuint),
  }
}

// ---- 输入拦截的闪红（InputBlockingMod.cs） ----

/** 闪红的时长（`InputBlockingMod.cs:27` `flash_duration = 1000`）。 */
export const CURSOR_BLOCKED_FLASH_MS = 1000
const FLASH_RED = 0xff0000
const FLASH_NONE = 0xffffff

/**
 * 被 Single Tap / Alternate 拦下一次按下之后，整个光标容器（光标、拖尾、涟漪）的着色（`InputBlockingMod.cs:98`：
 * `ruleset.Cursor.FlashColour(Colour4.Red, flash_duration, Easing.OutQuint)`）。`FlashColour`（`TransformableExtensions.cs:572-578`）
 * 先瞬时染成红，再 1000 ms OutQuint 回到原来的颜色（白，即无着色）；颜色在线性空间插值（`Interpolation.cs:281-298`），
 * 所以红通道恒为 255、绿蓝通道从 0 起。返回 0xRRGGBB，直接可作 Pixi 的 `tint`。
 */
export function cursorBlockedFlashTintAt(elapsedMs: number): number {
  if (elapsedMs >= CURSOR_BLOCKED_FLASH_MS) return FLASH_NONE
  const progress = elapsedMs <= 0 ? 0 : elapsedMs / CURSOR_BLOCKED_FLASH_MS
  return lerpColourLinear(FLASH_RED, FLASH_NONE, applyEasing(Easing.OutQuint, progress))
}

// ---- 涟漪（CursorRippleVisualiser.cs） ----

/** 涟漪的寿命：ScaleTo(1, 700, …) 与 FadeOutFromOne(700) 之后 Expire（CursorRippleVisualiser.cs:85、:88、:89）。 */
const RIPPLE_LIFETIME_MS = 700
/** 环的透明度（RingPiece 的 Alpha，CursorRippleVisualiser.cs:105）。 */
const RIPPLE_RING_ALPHA = 0.1

/**
 * 涟漪在某一刻的位姿；到 700 ms 为 null（已过期）。
 *   - 比例：ripple.ScaleTo(0.1)（瞬时，:84）后 ScaleTo(1, 700, Easing.Out)（:85）：0.1 + 0.9 × outQuad(t)；
 *   - 直径：OBJECT_DIMENSIONS（128，RingPiece 的 Size，:104）× 光标缩放（CursorRipple 的 Scale，:51）× 比例；
 *   - 透明度：FadeOutFromOne(700)，默认 Easing.None 线性（:88，TransformableExtensions.cs:315-317），
 *     乘上环的 Alpha 0.1（:105）。
 * 直径的复合尺寸（SkinnableDrawable 的 RelativeSizeAxes 与 AutoSize 的组合，CursorRippleVisualiser.cs:72-75）
 * 未逐层核，见段 A 报告的推断清单。
 */
export function cursorRippleAt(
  elapsedMs: number,
  cursorScale: number,
): { readonly diameterPx: number; readonly alpha: number } | null {
  if (elapsedMs >= RIPPLE_LIFETIME_MS) return null
  const scale = transformAt(elapsedMs, 0.1, 1, RIPPLE_LIFETIME_MS, Easing.Out)
  const fade = transformAt(elapsedMs, 1, 0, RIPPLE_LIFETIME_MS, null)
  return {
    diameterPx: OBJECT_DIMENSIONS * cursorScale * scale,
    alpha: RIPPLE_RING_ALPHA * fade,
  }
}

/**
 * 48r：皮肤带 `cursor-ripple` 时的涟漪位姿（`OsuLegacySkinTransformer.cs:221-241`）。时序与内置的相同（缩放 0.1 → 1 用 700 ms `Easing.Out`，整体
 * `FadeOutFromOne(700)` 线性，`CursorRippleVisualiser.cs:84-89`）；尺寸是皮肤图的显示尺寸（像素 / @2x 倍率，调用方传入）× 光标缩放（`:51`）× 比例；
 * 透明度不乘 0.1：那是内置 `RingPiece` 自己的 `Alpha`（`:105`），皮肤图没有。stable 的 50% 缩放 / 20% 透明在官方是注释掉的（`:226-237`），不加。到 700 ms 为 null。
 */
export function legacyCursorRippleAt(
  elapsedMs: number,
  cursorScale: number,
  displayWidthPx: number,
  displayHeightPx: number,
): { readonly widthPx: number; readonly heightPx: number; readonly alpha: number } | null {
  if (elapsedMs >= RIPPLE_LIFETIME_MS) return null
  const scale = transformAt(elapsedMs, 0.1, 1, RIPPLE_LIFETIME_MS, Easing.Out)
  const fade = transformAt(elapsedMs, 1, 0, RIPPLE_LIFETIME_MS, null)
  return { widthPx: displayWidthPx * cursorScale * scale, heightPx: displayHeightPx * cursorScale * scale, alpha: fade }
}

// ---- 拖尾（CursorTrail.cs、ArgonCursorTrail.cs） ----

/** 拖尾一片的寿命 = FadeDuration（CursorTrail.cs:129）。超过它，透明度为 0。 */
export const TRAIL_PART_LIFETIME_MS = 300
/** Argon 拖尾的指数（ArgonCursorTrail.cs:16；基类默认 1.7，CursorTrail.cs:35）。 */
const TRAIL_PART_FADE_EXPONENT = 4
/** Argon 拖尾的 Alpha（ArgonCursorTrail.cs:26）。它是拖尾整体的 drawable Alpha，不是着色器里逐片的值。 */
const TRAIL_PART_MAX_ALPHA = 0.8

/**
 * 拖尾一片在片龄 ageMs 时的透明度（票面裁定 H）：0.8 × (1 − 片龄 / 300)^4，片龄 ≥ 300 时为 0；片龄为负时按 0 算。
 * 着色器不在参照树里，曲线形状是推断的：0.8 与指数 4 取自 ArgonCursorTrail.cs:16、:26，
 * CursorTrail.cs:32-35 的注释只说 FadeExponent「ease the trail fade」，没给出公式。
 */
export function trailPartAlpha(ageMs: number): number {
  const t = Math.max(0, ageMs) / TRAIL_PART_LIFETIME_MS
  if (t >= 1) return 0
  return TRAIL_PART_MAX_ALPHA * (1 - t) ** TRAIL_PART_FADE_EXPONENT
}

/**
 * 旧版拖尾（LegacyCursorTrail.cs）一片的透明度：`FadeExponent = 1`（:67），即 (1 − 片龄 / 寿命)；寿命 = `FadeDuration`（分离拖尾 150，否则 500，:66）。
 * 着色器不在参照树里，曲线形状按 Argon 那一条同样的推断（`(1 − t)^指数`），旧版没有整体 Alpha（不乘 0.8）。
 */
export function legacyTrailPartAlpha(ageMs: number, lifetimeMs: number): number {
  const t = Math.max(0, ageMs) / lifetimeMs
  return t >= 1 ? 0 : 1 - t
}

/** 旧版拖尾贴图的 `ScaleAdjust *= 1.6`（LegacyCursorTrail.cs:62）：显示宽 = 像素宽 / (@2x 倍率 × 1.6)。 */
export const LEGACY_TRAIL_SCALE_ADJUST = 1.6
/** 分离拖尾（皮肤没有 `cursormiddle`）两片之间的最短间隔（LegacyCursorTrail.cs:19）。 */
export const LEGACY_DISJOINT_TRAIL_INTERVAL_MS = 1000 / 60
/** 旧版拖尾一片的寿命 `FadeDuration`（LegacyCursorTrail.cs:66）：分离拖尾 150，否则 500。游玩光标层与菜单光标（#198「对齐 stable」）共用。 */
export function legacyTrailLifetimeMs(disjoint: boolean): number {
  return disjoint ? 150 : 500
}
/** 旧版沿路径插片的拖尾的间距乘数 `IntervalMultiplier`（LegacyCursorTrail.cs:71）：1 / max(光标尺寸设置, 1)。 */
export function legacyTrailIntervalMultiplier(cursorSizeSetting: number): number {
  return 1 / Math.max(cursorSizeSetting, 1)
}

/** 读旧版光标行为开关要的最小接口（`LegacySkinLayer.getConfig` / `ComposedSkin.getConfig`）。 */
export interface LegacyCursorConfigSource {
  getConfig<T>(key: string): T | undefined
}

/**
 * 旧版光标的四个 skin.ini 开关，没声明都是 true：`CursorCentre`、`CursorRotate`（LegacyCursor.cs:34-35）、`CursorTrailRotate`（LegacyCursorTrail.cs:37）、
 * `CursorExpand`（OsuCursor.cs:118）。游玩光标层（`osuLegacyCursor.ts`）与菜单光标（#198「对齐 stable」）共用这一份读法。
 */
export function legacyCursorCentre(source: LegacyCursorConfigSource): boolean {
  return source.getConfig<boolean>('CursorCentre') ?? true
}
export function legacyCursorRotate(source: LegacyCursorConfigSource): boolean {
  return source.getConfig<boolean>('CursorRotate') ?? true
}
export function legacyCursorTrailRotate(source: LegacyCursorConfigSource): boolean {
  return source.getConfig<boolean>('CursorTrailRotate') ?? true
}
export function legacyCursorExpand(source: LegacyCursorConfigSource): boolean {
  return source.getConfig<boolean>('CursorExpand') ?? true
}

/** Argon 拖尾的 IntervalMultiplier（ArgonCursorTrail.cs:14）。基类默认 1（CursorTrail.cs:165）。 */
export const ARGON_TRAIL_INTERVAL_MULTIPLIER = 0.4

/**
 * 拖尾片的间距（CursorTrail.cs:201）：贴图显示宽 × 光标缩放 X / 2.5 × 乘数。
 * 间距与片宽都在拖尾的局部坐标系里算（AddTrail 先做 ToLocalSpace，:181），所以拖尾自身的 Scale
 * （ArgonCursorTrail.cs:22）不进间距；绝对像素由 Scale 决定。贴图显示宽由调用方传入（osu 像素）。
 */
export function trailIntervalPx(textureDisplayWidthPx: number, cursorScaleX: number, intervalMultiplier: number): number {
  return ((textureDisplayWidthPx * cursorScaleX) / 2.5) * intervalMultiplier
}

// ---- 边框（PlayfieldBorder.cs、OsuPlayfield.cs、LegacyRulesetExtensions.cs） ----

/** 三档样式（PlayfieldBorderStyle.cs:9-19）。 */
export type PlayfieldBorderStyle = 'none' | 'corners' | 'full'

/** 线宽：corner_thickness = 2（PlayfieldBorder.cs:27）。 */
const BORDER_THICKNESS_PX = 2
/** 角落档的臂长比例：corner_length = 0.05（PlayfieldBorder.cs:26）。完整档为 0.5（:112）。 */
const BORDER_CORNER_RATIO = 0.05
const BORDER_FULL_RATIO = 0.5
/** 样式切换的时长：fade_duration = 500（PlayfieldBorder.cs:24）。 */
const BORDER_FADE_MS = 500

function armRatioFor(style: PlayfieldBorderStyle): number {
  switch (style) {
    case 'none':
      return 0
    case 'corners':
      return BORDER_CORNER_RATIO
    case 'full':
      return BORDER_FULL_RATIO
  }
}

export interface PlayfieldBorderGeometry {
  /** 外扩量 r = OBJECT_RADIUS × 缩放（OsuPlayfield.cs:170-172 的 Padding = −r）。 */
  readonly outsetPx: number
  /** 边框矩形 [−r, 512 + r] × [−r, 384 + r]，游玩区本地坐标。 */
  readonly rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  /** 横向臂长（px）：比例 × 矩形宽。 */
  readonly armLengthHPx: number
  /** 纵向臂长（px）：比例 × 矩形高。 */
  readonly armLengthVPx: number
  /** 线宽（px）。 */
  readonly thicknessPx: number
}

/**
 * 边框几何（OsuPlayfield.cs:170-172、PlayfieldBorder.cs:26-27、:105、:112、:133、:138）。
 * 边框容器的 Padding 为 −r（OsuPlayfield.cs:172），所以边框矩形是 (512 + 2r) × (384 + 2r)。
 * TweenLength 的值是相对边框自身的（PlayfieldBorder.cs:132、:137 的 RelativeSizeAxes），所以臂长 = 比例 × 矩形边长。
 * 外扩、矩形、线宽与样式无关，三档都算；无档的臂长为 0。
 */
export function playfieldBorderGeometry(style: PlayfieldBorderStyle, circleSize: number): PlayfieldBorderGeometry {
  // OsuPlayfield.cs:172：OBJECT_RADIUS × CalculateScaleFromCircleSize(CS, true)，float 运算，即唯一来源的 csToRadius（51 R1 / P1-41）。
  const outset = csToRadius(circleSize)
  const width = PLAYFIELD_WIDTH + 2 * outset
  const height = PLAYFIELD_HEIGHT + 2 * outset
  const ratio = armRatioFor(style)
  return {
    outsetPx: outset,
    rect: { x: -outset, y: -outset, width, height },
    armLengthHPx: ratio * width,
    armLengthVPx: ratio * height,
    thicknessPx: BORDER_THICKNESS_PX,
  }
}

/**
 * 样式切换后的过渡（PlayfieldBorder.cs:96-112：FadeOut / FadeIn 与 TweenLength，500 ms，OutQuint，
 * :148、:152）。透明度去 0（无档）或 1（角落档、完整档）；臂长比例去 0、0.05 或 0.5。
 * 起点 from 由调用方传入（官方从切换那一刻的当前值出发）。
 */
export function playfieldBorderTransitionAt(
  style: PlayfieldBorderStyle,
  elapsedMs: number,
  from: { readonly alpha: number; readonly armRatio: number },
): { readonly alpha: number; readonly armRatio: number } {
  const targetAlpha = style === 'none' ? 0 : 1
  return {
    alpha: transformAt(elapsedMs, from.alpha, targetAlpha, BORDER_FADE_MS, Easing.OutQuint),
    armRatio: transformAt(elapsedMs, from.armRatio, armRatioFor(style), BORDER_FADE_MS, Easing.OutQuint),
  }
}

// ---- 游玩光标的判定 ----

/**
 * 游玩光标显示与否：回放时总显示（`DrawableRuleset.cs:322-326`，`SetReplayScore` 在没有用户光标时直接 `Playfield.Cursor.Show()`）；
 * 否则游玩区必须是指针悬停处的光标提供者（`GlobalCursorDisplay.cs:76-91`：暂停、恢复、失败等叠层盖在上面时悬停的是叠层，游玩光标 `Hide()`）；
 * 最近一次输入来自触屏、且「触屏时显示光标」关着时不显示（`GlobalCursorDisplay.cs:65`）。
 * `hovered` 来自应用级光标层（`src/shell/cursorDisplay.ts` 的 `isProviderHovered`）：系统指针与菜单光标的切换在那边，17c 的「何时隐藏系统指针」已由它取代（17e）。
 */
export function gameplayCursorVisible(input: {
  readonly replay: boolean
  readonly hovered: boolean
  readonly lastInputTouch: boolean
  readonly showDuringTouch: boolean
}): boolean {
  if (input.replay) return true
  if (!input.hovered) return false
  if (input.lastInputTouch && !input.showDuringTouch) return false
  return true
}
