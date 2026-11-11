// 36c 2a：故事板 Pixi 渲染器用到的纯函数（无 Pixi、无 DOM，node 可测）。逐项对应官方，出处写在每个函数上。
//
// 参照点：ppy/osu @ b11b274d（tag `pinned-b11b274d`）、ppy/osu-framework @ 2026.629.0（tag `pinned-framework-2026.629.0`）。

import { framePath, type Canvas } from '../../storyboard/layout.ts'
import { spriteFrameKeys } from '../../storyboard/spriteFrames.ts'
import type { StoryboardLayer, StoryboardOrigin, StoryboardSprite, Vec2 } from '../../storyboard/types.ts'

// ---------------------------------------------------------------------------
// 原点与翻转
// ---------------------------------------------------------------------------

/** 九个原点 → Pixi `anchor`（0..1，左上为 0,0）。 */
const ORIGIN_ANCHOR: Readonly<Record<StoryboardOrigin, readonly [number, number]>> = {
  TopLeft: [0, 0],
  TopCentre: [0.5, 0],
  TopRight: [1, 0],
  CentreLeft: [0, 0.5],
  Centre: [0.5, 0.5],
  CentreRight: [1, 0.5],
  BottomLeft: [0, 1],
  BottomCentre: [0.5, 1],
  BottomRight: [1, 1],
}

export function originAnchor(origin: StoryboardOrigin): readonly [number, number] {
  return ORIGIN_ANCHOR[origin] ?? ORIGIN_ANCHOR.TopLeft
}

const MIRROR_X: Readonly<Record<StoryboardOrigin, StoryboardOrigin>> = {
  TopLeft: 'TopRight',
  TopRight: 'TopLeft',
  CentreLeft: 'CentreRight',
  CentreRight: 'CentreLeft',
  BottomLeft: 'BottomRight',
  BottomRight: 'BottomLeft',
  TopCentre: 'TopCentre',
  Centre: 'Centre',
  BottomCentre: 'BottomCentre',
}

const MIRROR_Y: Readonly<Record<StoryboardOrigin, StoryboardOrigin>> = {
  TopLeft: 'BottomLeft',
  BottomLeft: 'TopLeft',
  TopCentre: 'BottomCentre',
  BottomCentre: 'TopCentre',
  TopRight: 'BottomRight',
  BottomRight: 'TopRight',
  CentreLeft: 'CentreLeft',
  Centre: 'Centre',
  CentreRight: 'CentreRight',
}

/**
 * 官方 `StoryboardExtensions.AdjustOrigin`（`osu.Game/Storyboards/StoryboardExtensions.cs:19-40`）：
 * 翻转（`FlipH`/`FlipV`）与向量缩放符号相反时，把原点的左右（上下）互换，使翻转后的精灵仍落在原来的矩形里。
 * 「要么翻转、要么负向量缩放，不能两者同时」——两者同时为真等于没翻，不调整（`flipH ^ (vectorScale.X < 0)`）。
 * 只有左 / 右（上 / 下）原点会被镜像，居中原点不变。
 */
export function adjustOrigin(origin: StoryboardOrigin, vectorScale: Vec2, flipH: boolean, flipV: boolean): StoryboardOrigin {
  let result = origin
  if (flipH !== vectorScale.x < 0) result = MIRROR_X[result] ?? result
  if (flipV !== vectorScale.y < 0) result = MIRROR_Y[result] ?? result
  return result
}

// ---------------------------------------------------------------------------
// 透明度
// ---------------------------------------------------------------------------

/**
 * 官方 `DrawableStoryboardSprite.cs:89` 与 `DrawableStoryboardAnimation.cs:104`：`if (Alpha > 1) Alpha %= 1`。
 * 故事板作者靠它做闪烁（`F` 命令给出 >1 的值，画出来的是小数部分）。恰好等于 1 时不取模（仍是 1）。
 * 原值 `Math.min(1, alpha)`（旧 DOM 版 `StoryboardView.svelte:223`）→ 新值 `alpha > 1 ? alpha % 1 : alpha`：
 * 数值 parity 修正，登记为 DEBTS D186。JS 的 `%` 与 C# `float %` 同为截断取余（符号随被除数）。
 */
export function officialAlpha(alpha: number): number {
  return alpha > 1 ? alpha % 1 : alpha
}

/** 官方 `Drawable.visibility_cutoff`（`osu.Framework/Graphics/Drawable.cs:1336`）。 */
export const VISIBILITY_CUTOFF = 0.0001

/** 官方 `Drawable.IsPresent`（`Drawable.cs:1342`，不含 `AlwaysPresent`）：alpha 过阈值且两个缩放分量都非零。 */
export function isPresent(alpha: number, scaleX: number, scaleY: number): boolean {
  return alpha > VISIBILITY_CUTOFF && scaleX !== 0 && scaleY !== 0
}

// ---------------------------------------------------------------------------
// 颜色
// ---------------------------------------------------------------------------

function channel(value: number): number {
  const v = Math.round(value)
  return v < 0 ? 0 : v > 255 ? 255 : v
}

/** 命令求值给出的 0..255 浮点颜色 → Pixi `tint`（0xRRGGBB，8 位量化，误差 ≤ 0.5/255）。 */
export function colourToTint(r: number, g: number, b: number): number {
  return (channel(r) << 16) | (channel(g) << 8) | channel(b)
}

// ---------------------------------------------------------------------------
// 动画帧
// ---------------------------------------------------------------------------

/**
 * 当前帧下标。搬自旧 `StoryboardView.svelte` 的同名私有函数（逻辑一字未改）：
 * 官方 `DrawableStoryboardAnimation` 的 `PlaybackPosition = clock − EarliestTransformTime`，
 * `Loop = (LoopType == LoopForever)`（`DrawableStoryboardAnimation.cs:85,139`）。
 * `frameCount`（37c）是实际能画的帧数：`UseSkinSprites` 取皮肤的帧时，官方按皮肤里连续有几张算、忽略 `FrameCount`（`DrawableStoryboardAnimation.cs:146-153`），
 * 调用方给 `StoryboardFramePlan.framesOf(sprite).length`；缺省取精灵自己的 `FrameCount`。
 */
export function animationFrameIndex(sprite: StoryboardSprite, t: number, earliestTransformTime: number, frameCount: number = sprite.frameCount): number {
  if (sprite.kind !== 'animation' || frameCount <= 1 || sprite.frameDelayMs <= 0) return 0
  const elapsed = Math.max(0, t - earliestTransformTime)
  const cycleLength = frameCount * sprite.frameDelayMs
  if (sprite.loopType === 'LoopOnce') {
    if (elapsed >= cycleLength) return frameCount - 1
    return Math.floor(elapsed / sprite.frameDelayMs)
  }
  const wrapped = cycleLength <= 0 ? 0 : elapsed % cycleLength
  return Math.floor(wrapped / sprite.frameDelayMs)
}

// ---------------------------------------------------------------------------
// 图层
// ---------------------------------------------------------------------------

export type LayerScope = 'underlay' | 'overlay'

/**
 * 本实例负责的图层，按绘制先后（最先画的在前）排列：
 *   - 官方「深度越大越靠后」（`Storyboard.cs:66-72` Video=4 / Background=3 / Fail=2 / Pass=1 / Foreground=0 / Overlay=int.MinValue，
 *     自定义层 `--minimumLayerDepth`），所以按 `depth` 降序；同深度保持原顺序（稳定排序）。
 *   - `Overlay` 单独由 `Player.cs:483` 的 `OverlayLayerContainer.CreateProxy()` 画在玩法之前面，其余图层在玩法之后面，
 *     所以两个实例按 `scope` 各取一半（与旧 DOM 版 `layerScope` 同义）。
 */
export function orderedLayers(layers: readonly StoryboardLayer[], scope: LayerScope): StoryboardLayer[] {
  const picked = layers.filter((l) => (scope === 'overlay' ? l.name === 'Overlay' : l.name !== 'Overlay'))
  return picked
    .map((layer, index) => ({ layer, index }))
    .sort((a, b) => b.layer.depth - a.layer.depth || a.index - b.index)
    .map((e) => e.layer)
}

/**
 * 该层是否裁到故事板画布矩形内。官方 `DrawableStoryboardLayer.cs:29` `Masking = layer.Masking`，
 * `StoryboardLayer.cs:23` 默认 `masking = true`，只有 `Storyboard.cs:66` 的 `Video` 层传 `false`。
 * 本仓 `StoryboardLayer` 没有 `masking` 字段，按名字判（`parser.ts` 的 `KNOWN_LAYER_NAMES` 里 Video 是保留名）。
 */
export function layerMasks(layer: StoryboardLayer): boolean {
  return layer.name !== 'Video'
}

/**
 * 遮罩矩形（视口坐标，CSS 像素）。官方层的尺寸是 `DrawableStoryboard` 的尺寸，即 4:3 / 16:9 的画布
 * （`DrawableStoryboard.cs:66-70`），不是内层 640×480 容器；这里直接取 `computeCanvas` 的外层画布。
 */
export interface MaskRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export function canvasMaskRect(canvas: Canvas): MaskRect {
  return { x: canvas.offsetX, y: canvas.offsetY, width: canvas.widthPx, height: canvas.heightPx }
}

// ---------------------------------------------------------------------------
// 素材路径
// ---------------------------------------------------------------------------

/** 当前帧的素材路径（搬自旧 `StoryboardView.framePath` 的参数适配，实现在 `layout.ts`）。 */
export function spriteFramePath(sprite: StoryboardSprite, frameIndex: number): string {
  return framePath(sprite.path, sprite.kind === 'animation', frameIndex)
}

/** 一个精灵用故事板自己的文件时的全部帧路径（普通精灵一个，动画 `frameCount` 个；帧数 ≤ 0 的动画没有帧，D374）。皮肤优先的帧计划见 `StoryboardFramePlan`。 */
export function spriteFramePaths(sprite: StoryboardSprite): readonly string[] {
  return spriteFrameKeys(sprite, null)
}
