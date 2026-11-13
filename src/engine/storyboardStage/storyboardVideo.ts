// 故事板视频的纯函数（37b 段 A、段 B）：淡入淡出的不透明度、摆放、故事板画布的宽高比。不碰 DOM、Pixi 与时钟，node 可测。
// 完整规则表（每条带官方 file:line）在 `.tmp/37b/evidence/segB/rules.txt`，入库后在 37b-evidence/segB/rules.txt。
//
// 官方出处（pinned-b11b274d）：
//   osu.Game/Storyboards/Drawables/DrawableStoryboardVideo.cs
//     :33-36  有没有顶层 Scale 命令决定相对模式（FillMode.Fill）还是绝对模式（按视频像素尺寸）
//     :38-39、:55-56  锚点与原点都是 Centre；初始位置 (0,0)（StoryboardVideo.cs:13）
//     :56   Alpha = 0（初始）
//     :59   Video.ApplyTransforms：全部故事板命令落到视频上
//     :68   BeginAbsoluteSequence(Video.StartTime)
//     :72   drawableVideo.FadeIn(500)：从起点起线性 500 ms（缺省缓动 Easing.None，TransformableExtensions.cs:291）
//     :74-75  BeginDelayedSequence(Duration - 500) → FadeOut(500)：在 起点 + Duration - 500 起线性 500 ms 淡出到 0
//     :128-131  DrawScale = (FlipH ? -sx : sx, FlipV ? -sy : sy) * VectorScale；Origin 经 AdjustOrigin
//   osu.Game/Storyboards/StoryboardVideoLayer.cs:25-28  Video 层的元素容器 = 整个故事板画布（相对尺寸 1×1）
//   osu.Game/Storyboards/Drawables/DrawableStoryboard.cs:66-70  画布宽高比
//   osu-framework（pinned-framework-2026.629.0）
//     Graphics/Transforms/TargetGroupingTransformTracker.cs:242-253  加入时删掉排在后面的同属性 transform
//     :128-157  首次生效时前一段在新起点处定格，新一段的起始值 = 此刻的属性值
//     Graphics/Transforms/Transform.cs:70-86  按 (StartTime, TransformID) 排序
//     Graphics/Drawable.cs:905-931  ApplyRelativeAxes：FillMode.Fill 的算式

import { Easing, applyEasing } from '../../storyboard/easing.ts'
import type { Command } from '../../storyboard/types.ts'
import type { MaskRect } from './math.ts'

const FADE_MS = 500

// ---------------------------------------------------------------------------
// 不透明度
// ---------------------------------------------------------------------------

/** 一段 Alpha transform。`own` 为真的（命令）自带起始值（命令的第一段瞬时 transform 把值置为 StartValue）；
 *  为假的（FadeIn / FadeOut）起始值 = 前一段在它的起点处的值，建表时填好。 */
interface AlphaItem {
  readonly start: number
  readonly end: number
  readonly easing: Easing
  readonly endValue: number
  readonly own: boolean
  startValue: number
}

export interface VideoAlphaPlan {
  /** 第一段 transform 之前的值：有 Alpha 命令时 = 起点最早那条的 StartValue（`ApplyInitialValue`），否则 `Alpha = 0` 的初值。 */
  readonly initial: number
  /** 按起点升序（同起点按加入顺序）。 */
  readonly items: readonly AlphaItem[]
}

function itemValueAt(item: AlphaItem, time: number): number {
  if (time >= item.end) return item.endValue
  if (time <= item.start) return item.startValue
  const f = applyEasing(item.easing, (time - item.start) / (item.end - item.start))
  return item.startValue + (item.endValue - item.startValue) * f
}

/**
 * 按官方 transform 取舍规则（规则表 C2-C5）建一份视频 Alpha 时间轴。`alphaCommands` 是视频上编译好的 Alpha 命令
 * （已按起点升序，循环已展开）。`durationMs` 为 `null`（时长还没拿到）时只加 FadeIn。
 *
 * 加入顺序 = 官方顺序：命令（`Video.ApplyTransforms`，`DrawableStoryboardVideo.cs:59`）→ FadeIn（`:72`）→ FadeOut（`:75`）。
 * 加入 FadeIn 删掉起点晚于 S 的命令；加入 FadeOut 删掉起点晚于 F = S + 时长 − 500 的所有项（时长不到 500 ms 时 FadeIn 也在其中）。
 * 同起点的不删：新加入的排在已有的后面（`Transform.cs:70-86`）。
 */
export function createVideoAlphaPlan(startMs: number, durationMs: number | null, alphaCommands: readonly Command<number>[] = []): VideoAlphaPlan {
  const initial = alphaCommands.length > 0 ? alphaCommands[0].startValue : 0
  let items: AlphaItem[] = alphaCommands.map((c) => ({ start: c.startTime, end: Math.max(c.startTime, c.endTime), easing: c.easing, endValue: c.endValue, own: true, startValue: c.startValue }))
  const add = (item: AlphaItem): void => {
    items = items.filter((existing) => existing.start <= item.start)
    items.push(item)
  }
  add({ start: startMs, end: startMs + FADE_MS, easing: 0, endValue: 1, own: false, startValue: 0 })
  if (durationMs !== null) {
    const fadeOutStart = startMs + durationMs - FADE_MS
    add({ start: fadeOutStart, end: fadeOutStart + FADE_MS, easing: 0, endValue: 0, own: false, startValue: 0 })
  }
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (item.own) continue
    item.startValue = i === 0 ? initial : itemValueAt(items[i - 1], item.start)
  }
  return { initial, items }
}

/** 时刻 `trackMs` 的不透明度：起点 ≤ 该时刻的最后一段 transform 在该时刻的值；没有任何一段开始过则是初值。 */
export function videoAlphaAt(plan: VideoAlphaPlan, trackMs: number): number {
  const items = plan.items
  let lo = 0
  let hi = items.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (items[mid].start <= trackMs) {
      found = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return found < 0 ? plan.initial : itemValueAt(items[found], trackMs)
}

/**
 * 视频在 `trackMs` 时刻的不透明度（0 到 1）。
 * - 没有 Alpha 命令（缺省）：起点（`startMs`）之前为 0；从起点起线性淡入 500 ms；`durationMs` 已知时，在
 *   `startMs + durationMs - 500` 起线性淡出 500 ms，到 `startMs + durationMs` 为 0，之后保持 0。
 *   时长不到 1000 ms 时淡入被淡出截断（淡出以淡入当时的值起步）；不到 500 ms 时淡入被删，全程 0。
 * - 有 Alpha 命令：见 `createVideoAlphaPlan`。
 * - `durationMs` 为 `null`（时长还没解码出来）时只有淡入：本仓的选择，官方的时长在加载时同步取得，没有这个状态。
 */
export function videoAlpha(trackMs: number, startMs: number, durationMs: number | null, alphaCommands: readonly Command<number>[] = []): number {
  return videoAlphaAt(createVideoAlphaPlan(startMs, durationMs, alphaCommands), trackMs)
}

// ---------------------------------------------------------------------------
// 摆放
// ---------------------------------------------------------------------------

/** 命令在这一帧求出的、与摆放有关的状态（来自 `evaluateElementInto` 的缓冲）。 */
export interface VideoCommandState {
  readonly x: number
  readonly y: number
  readonly scale: number
  readonly vectorScale: { readonly x: number; readonly y: number }
  readonly rotation: number
  readonly flipH: boolean
  readonly flipV: boolean
}

export interface VideoPlacementInput {
  /** 故事板画布矩形（视口坐标，即 `StoryboardStage.getCanvasRect()`）。 */
  readonly canvas: MaskRect
  /** 视频原始像素尺寸（`<video>.videoWidth / videoHeight`）。 */
  readonly videoWidth: number
  readonly videoHeight: number
  /** 视频顶层命令里有没有 Scale（循环组里的不算，官方 `Commands.Scale.Any()`）。 */
  readonly hasScaleCommand: boolean
  readonly state: VideoCommandState
}

export interface VideoPlacement {
  /** 视口坐标，Pixi 精灵的 anchor 取 0.5 时即 position。 */
  readonly centerX: number
  readonly centerY: number
  /** 正数，已含 Scale / VectorScale，不含翻转的符号。 */
  readonly width: number
  readonly height: number
  readonly flipX: boolean
  readonly flipY: boolean
  /** 度。 */
  readonly rotation: number
}

/**
 * 视频在视口里的位置与尺寸（规则表 A1-A7）。
 * - 容器 = 整个画布（`StoryboardVideoLayer.cs:25-28`）；1 个故事板单位 = 画布高 / 480（`DrawableStoryboard.cs:38`）。
 * - 无顶层 Scale 命令：`FillMode.Fill` 铺满容器并保持视频比例（宽 = max(容器宽, 容器高 × ar)，高 = 宽 / ar），允许溢出（Video 层不遮罩）。
 * - 有顶层 Scale 命令：按视频像素尺寸（1 个视频像素 = 1 个故事板单位）。
 * - 之后乘 Scale 与 VectorScale；翻转 = 绕中心取负；位置 = 画布中心 + (x, y) × 单位（锚点 Centre，初始 (0,0)）。
 * 视频尺寸未知或画布为空时返回 `null`。
 */
export function placeVideo(input: VideoPlacementInput): VideoPlacement | null {
  const { canvas, videoWidth, videoHeight, hasScaleCommand, state } = input
  if (!(canvas.width > 0) || !(canvas.height > 0) || !(videoWidth > 0) || !(videoHeight > 0)) return null
  const unit = canvas.height / 480
  let baseWidth: number
  let baseHeight: number
  if (hasScaleCommand) {
    baseWidth = videoWidth * unit
    baseHeight = videoHeight * unit
  } else {
    const aspect = videoWidth / videoHeight
    baseWidth = Math.max(canvas.width, canvas.height * aspect)
    baseHeight = baseWidth / aspect
  }
  const sx = (state.flipH ? -1 : 1) * state.scale * state.vectorScale.x
  const sy = (state.flipV ? -1 : 1) * state.scale * state.vectorScale.y
  return {
    centerX: canvas.x + canvas.width / 2 + state.x * unit,
    centerY: canvas.y + canvas.height / 2 + state.y * unit,
    width: baseWidth * Math.abs(sx),
    height: baseHeight * Math.abs(sy),
    flipX: sx < 0,
    flipY: sy < 0,
    rotation: state.rotation,
  }
}

// ---------------------------------------------------------------------------
// 画布
// ---------------------------------------------------------------------------

/**
 * 故事板画布的宽高比（宽 / 高）。官方 `DrawableStoryboard.cs:66-70`：`WidescreenStoryboard` 为真，
 * 或者故事板里所有元素都是视频（`onlyVideo`，空故事板也算）时为 16:9，否则 4:3。
 */
export function storyboardCanvasAspect(input: { readonly widescreen: boolean; readonly onlyVideo: boolean }): number {
  return input.widescreen || input.onlyVideo ? 16 / 9 : 4 / 3
}
