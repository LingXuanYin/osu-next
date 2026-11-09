// 39j 2a：旧版 taiko 组件（`TaikoLegacySkinTransformer.cs` 的 `LegacyInputDrum`、`TaikoLegacyHitTarget`、
// `TaikoLegacyPlayfieldBackgroundRight`）的纯几何与曲线。**不 import Pixi、不读皮肤、不读时钟**，只算数：
// 2b 的渲染器传入版本号、按键时刻、当前时刻与帧间增量，拿回位置、缩放与透明度。
//
// 出处：osu 参照树 `pinned-b11b274d`（`osu.Game.Rulesets.Taiko/...`），框架 `pinned-framework-2026.629.0`
// （`osu.Framework/Graphics/...`）。`Easing.Out` 复用 `src/storyboard/easing.ts` 的 `applyEasing`，序号 1
// （框架 `DefaultEasingFunction.cs:50-52`，`t × (2 − t)`）。

import { applyEasing } from '../../storyboard/easing.ts'

/** 框架 `Easing` 的声明顺序：None 0、Out 1（`osu.Framework/Graphics/Easing.cs`）。 */
const EASING_OUT = 1

// ── 鼓面 LegacyInputDrum（门 `taiko-bar-left`，TaikoLegacySkinTransformer.cs:121-123）─────────────

/** 官方 `TaikoPlayfield.INPUT_DRUM_WIDTH = 180f`（TaikoPlayfield.cs:32）：鼓面宽，官方播放场单位。 */
export const INPUT_DRUM_WIDTH = 180

/** 官方 `ratio = 1.6f`（LegacyInputDrum.cs:64）：旧版鼓面位置表的缩放。 */
export const DRUM_RATIO = 1.6

/** 版本门槛 `Version >= 2.1m`（LegacyInputDrum.cs:69）。 */
export const DRUM_POSITION_MIN_VERSION = 2.1

export interface Point {
  readonly x: number
  readonly y: number
}

export interface DrumHalfPositions {
  /** `Centre`，中心盘（LegacyInputDrum.cs:71-72、:78-79）。 */
  readonly centre: Point
  /** `Rim`，外圈（LegacyInputDrum.cs:73-74、:80-81）。 */
  readonly rim: Point
}

export interface DrumPositions {
  readonly left: DrumHalfPositions
  readonly right: DrumHalfPositions
}

/**
 * 鼓面四张图的锚点位置，半鼓局部坐标（单位同 INPUT_DRUM_WIDTH）。`version >= 2.1`（LegacyInputDrum.cs:69）
 * 走新的一支（:71-74），否则走旧的一支（:78-81）。右半的 x 用 `negative_scale_adjust = INPUT_DRUM_WIDTH / ratio`
 * （:67）：右半整体被翻转（见 `mirrorDrumX`），所以在翻转前的坐标里先取 `(宽/ratio − 偏移) × ratio`。
 * `taiko_bar_y = 0`（:61）。
 */
export function drumPositionsFor(version: number): DrumPositions {
  const negativeScaleAdjust = INPUT_DRUM_WIDTH / DRUM_RATIO
  if (version >= DRUM_POSITION_MIN_VERSION) {
    // LegacyInputDrum.cs:71-74：(0, taiko_bar_y) × ratio 与 (negative_scale_adjust − 56, taiko_bar_y) × ratio
    const rightX = (negativeScaleAdjust - 56) * DRUM_RATIO
    return {
      left: { centre: { x: 0, y: 0 }, rim: { x: 0, y: 0 } },
      right: { centre: { x: rightX, y: 0 }, rim: { x: rightX, y: 0 } },
    }
  }
  // LegacyInputDrum.cs:78-81
  return {
    left: {
      centre: { x: 18 * DRUM_RATIO, y: (0 + 31) * DRUM_RATIO },
      rim: { x: 8 * DRUM_RATIO, y: (0 + 23) * DRUM_RATIO },
    },
    right: {
      centre: { x: (negativeScaleAdjust - 54) * DRUM_RATIO, y: (0 + 31) * DRUM_RATIO },
      rim: { x: (negativeScaleAdjust - 53) * DRUM_RATIO, y: (0 + 23) * DRUM_RATIO },
    },
  }
}

/**
 * 右半鼓的镜像：半鼓局部 x → 鼓面坐标 x。官方右半容器 `Origin = TopRight`、`Scale = (-1, 1)`
 * （LegacyInputDrum.cs:48-53），容器宽即 INPUT_DRUM_WIDTH，所以 x ↦ 宽 − x。Pixi 对应 `pivot.x = 宽`、
 * `scale.x = -1`。作用于锚点 `Position`；精灵自己的 Origin（Rim 的 TopLeft/TopRight 与 Scale(−1,1)，
 * LegacyInputDrum.cs:111-112、:118）在翻转之前的局部坐标里生效，不经过本函数。
 */
export function mirrorDrumX(localX: number, drumWidth: number = INPUT_DRUM_WIDTH): number {
  return drumWidth - localX
}

// ── 按键动效 LegacyHalfDrum.OnPressed（LegacyInputDrum.cs:130-150）──────────────────────────────

/** `down_time = 80`（LegacyInputDrum.cs:145）：淡入时长基准，实际是 `80 × (1 − 当前 alpha)`（:148）。 */
export const KEY_DOWN_MS = 80
/** `Delay(100)`（LegacyInputDrum.cs:150）：从按下（序列起点）算起，淡出开始的时刻。 */
export const KEY_HOLD_MS = 100
/** `up_time = 50`（LegacyInputDrum.cs:146）：淡出时长，线性（`FadeOut` 默认 `Easing.None`）。 */
export const KEY_UP_MS = 50

/** 一次按下：按下时刻，以及按下那一刻的 alpha（即这次淡入的起点）。 */
interface PressEpoch {
  readonly pressMs: number
  readonly startAlpha: number
}

/**
 * 一次按下之后的 alpha：`FadeTo(1, 80·(1−α), Out).Delay(100).FadeOut(50)`（LegacyInputDrum.cs:148-150）。
 * `Delay` 把 currentTime 从序列起点往后推（框架 `TransformSequence.cs:387-391`），`FadeTo` 不推进 currentTime，
 * 所以淡出从按下后 100 ms 开始，与淡入多长无关；淡入结束到淡出开始之间 alpha 保持 1
 * （`Then` 才从末尾算起，`TransformSequence.cs:369-377`，官方这里没用）。
 */
function alphaWithinPress(epoch: PressEpoch, timeMs: number): number {
  const fadeInMs = KEY_DOWN_MS * (1 - epoch.startAlpha)
  const elapsed = timeMs - epoch.pressMs
  if (elapsed < fadeInMs) {
    return epoch.startAlpha + (1 - epoch.startAlpha) * applyEasing(EASING_OUT, elapsed / fadeInMs)
  }
  if (elapsed < KEY_HOLD_MS) return 1
  if (elapsed < KEY_HOLD_MS + KEY_UP_MS) return 1 - (elapsed - KEY_HOLD_MS) / KEY_UP_MS
  return 0
}

/**
 * 这只键在 `timeMs` 的透明度。`pressTimesMs` 是这只键的按下时刻（会复制后排序，调用方传什么顺序都行）。
 *
 * 连按：框架 `TargetGroupingTransformTracker.AddTransform` 加入新变换时，删掉同一属性上开始得更晚的旧变换
 * （`TargetGroupingTransformTracker.cs:242-253`），淡出还没开始的那段就是这样没的；正在进行中的旧淡入或淡出，
 * 在新变换开始的那一帧被 `u.Apply(t.StartTime)` 截到新起点的值并移除（`:128-150`，默认 `RemoveCompletedTransforms`
 * 为真，`Transformable.cs:86`）。新淡入从截停时的 alpha 出发。所以每次按下只要记住"时刻 + 按下那一刻的 alpha"，
 * 其余由 `alphaWithinPress` 给出。
 */
export function drumKeyAlphaAt(pressTimesMs: readonly number[], timeMs: number): number {
  let epoch: PressEpoch | null = null
  for (const pressMs of [...pressTimesMs].sort((a, b) => a - b)) {
    if (pressMs > timeMs) break
    const startAlpha: number = epoch === null ? 0 : alphaWithinPress(epoch, pressMs)
    epoch = { pressMs, startAlpha }
  }
  return epoch === null ? 0 : alphaWithinPress(epoch, timeMs)
}

// ── 判定圈 TaikoLegacyHitTarget（门 `taikobigcircle`，TaikoLegacySkinTransformer.cs:146-148）─────

/** `SCALE = 0.8f`（TaikoLegacyHitTarget.cs:19）。 */
export const HIT_TARGET_SCALE = 0.8

export interface HitTargetLayer {
  /** 逻辑名，`src/skin/import/legacyNames.ts` 里的键。 */
  readonly logicalName: string
  /** 相对贴图显示尺寸的缩放（不设 Size，显示尺寸 = 贴图显示尺寸 × scale）。 */
  readonly scale: number
  readonly alpha: number
}

/**
 * 判定圈两张图，按绘制顺序（先画的在下）：approach（TaikoLegacyHitTarget.cs:28-35）、hit-target（:36-43）。
 * 两张都是 Centre 锚定、不设 Size；`approach` 的缩放是 `SCALE + 0.03`（:31）。
 */
export function hitTargetLayers(): readonly HitTargetLayer[] {
  return [
    { logicalName: 'taiko-approach', scale: 0.83, alpha: 0.47 }, // :31、:32
    { logicalName: 'taiko-hit-target', scale: HIT_TARGET_SCALE, alpha: 0.22 }, // :39、:40
  ]
}

// ── 轨道条 TaikoLegacyPlayfieldBackgroundRight（门 `taiko-bar-right`，TaikoLegacySkinTransformer.cs:152-163）─

export interface RectLike {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/**
 * 右条几何：`RelativeSizeAxes = Both`、`Size = Vector2.One`（TaikoLegacyPlayfieldBackgroundRight.cs:32-33）
 * → 铺满父容器，父容器是整个播放场（:25，挂在 TaikoPlayfield.cs:70）。贴图只决定图案，不决定尺寸。
 */
export function rightBarRect(playfield: RectLike): RectLike {
  return { x: playfield.x, y: playfield.y, width: playfield.width, height: playfield.height }
}

/**
 * kiai 光（`taiko-bar-right-glow`）每帧的透明度步进：kiai 中 `min(1, α + |dt|/200)`，否则 `max(0, α − |dt|/200)`
 * （TaikoLegacyPlayfieldBackgroundRight.cs:49-52）。kiai 状态按拍采样（:55-58），调用方传入当前值。
 */
export function kiaiGlowAlphaAfterFrame(alpha: number, kiaiActive: boolean, elapsedFrameMs: number): number {
  const step = Math.abs(elapsedFrameMs) / 200
  return kiaiActive ? Math.min(1, alpha + step) : Math.max(0, alpha - step)
}
