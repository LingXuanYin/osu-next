// 背景换图的交叉淡化：每一刻每一层的不透明度（纯函数，不碰 DOM、不起计时器）。
//
// 官方 `osu.Game/Screens/Backgrounds/BackgroundScreenBeatmap.cs:104-118`：旧图 `FadeOut(250)` 后 `Expire()`（缺省缓动 None = 线性），
// 新图 `FadeInFromZero(500, Easing.OutQuint)`。时长与缓动常量在 `./backgroundVisuals.ts`（43q 段 0）。
// OutQuint 用 `src/storyboard/easing.ts`（序号 13，`1 − (1 − t)^5`），与 `svelte/easing` 的 `quintOut` 公式一致。
//
// 层的模型：一层 = 一张图 + 它的状态。`in` 层从 0 起按 OutQuint 淡入（满 500 ms 后停在 1，仍叫 `in`）；
// `out` 层从换图那一刻的不透明度起线性淡出（250 ms，不是「从 1 重来」），淡完由 `expireLayers` 移除。
// 同时存在的图不超过两张：换图时，正在淡入的变成 `out`，更早的 `out` 直接挤掉（`dropped`，调用方负责撤销它的 URL）。

import {
  BACKGROUND_SWAP_FADE_IN_EASING,
  BACKGROUND_SWAP_FADE_IN_MS,
  BACKGROUND_SWAP_FADE_OUT_EASING,
  BACKGROUND_SWAP_FADE_OUT_MS,
  type BackgroundEasing,
} from './backgroundVisuals.ts'
import { Easing, applyEasing } from '../../storyboard/easing.ts'

const EASING_INDEX: Record<BackgroundEasing, Easing> = { linear: Easing.None, outQuint: Easing.OutQuint }

function progress(elapsedMs: number, durationMs: number): number {
  return Math.min(1, Math.max(0, elapsedMs / durationMs))
}

function eased(easing: BackgroundEasing, elapsedMs: number, durationMs: number): number {
  return applyEasing(EASING_INDEX[easing], progress(elapsedMs, durationMs))
}

export interface CrossfadeInput {
  /** 换图开始的时刻（毫秒，与 `nowMs` 同一个时钟）。 */
  startMs: number
  nowMs: number
  /** 旧图开始淡出时的不透明度；缺省 1。 */
  outgoingFromAlpha?: number
}

/** 一次换图在 `nowMs` 这一刻的两层不透明度。 */
export function crossfadeAlphas({ startMs, nowMs, outgoingFromAlpha = 1 }: CrossfadeInput): { outgoing: number; incoming: number } {
  const elapsed = nowMs - startMs
  return {
    outgoing: outgoingFromAlpha * (1 - eased(BACKGROUND_SWAP_FADE_OUT_EASING, elapsed, BACKGROUND_SWAP_FADE_OUT_MS)),
    incoming: eased(BACKGROUND_SWAP_FADE_IN_EASING, elapsed, BACKGROUND_SWAP_FADE_IN_MS),
  }
}

export interface CrossfadeLayer<T> {
  item: T
  state: 'in' | 'out'
  /** 这一段淡入（或淡出）的起点时刻。 */
  startMs: number
  /** `out` 层：开始淡出时的不透明度；`in` 层不用。 */
  fromAlpha: number
}

/** 一层在 `nowMs` 的不透明度。 */
export function layerAlpha<T>(layer: CrossfadeLayer<T>, nowMs: number): number {
  const elapsed = nowMs - layer.startMs
  if (layer.state === 'in') return eased(BACKGROUND_SWAP_FADE_IN_EASING, elapsed, BACKGROUND_SWAP_FADE_IN_MS)
  return layer.fromAlpha * (1 - eased(BACKGROUND_SWAP_FADE_OUT_EASING, elapsed, BACKGROUND_SWAP_FADE_OUT_MS))
}

export interface LayerChange<T> {
  layers: CrossfadeLayer<T>[]
  /** 从层集合里交出去的图：调用方在它们离开 DOM 之后撤销它们的资源。 */
  dropped: T[]
}

/**
 * 换图：`next` 是新图，`null` 表示换成「没有图」（当前图淡出，底下的兜底露出来）。
 * `instant` 不做淡入淡出：新图立刻满，旧图全部交出（过渡屏的替身用，观感不变）。
 */
export function swapLayers<T>(layers: readonly CrossfadeLayer<T>[], next: T | null, nowMs: number, instant = false): LayerChange<T> {
  if (instant) {
    const kept: CrossfadeLayer<T>[] = next === null ? [] : [{ item: next, state: 'in', startMs: nowMs - BACKGROUND_SWAP_FADE_IN_MS, fromAlpha: 0 }]
    return { layers: kept, dropped: layers.map((l) => l.item) }
  }
  // 正在淡入的变成旧图，从此刻的不透明度接着淡出；已经在淡出的不重新计时。
  const converted: CrossfadeLayer<T>[] = layers.map((l) =>
    l.state === 'out' ? l : { item: l.item, state: 'out', startMs: nowMs, fromAlpha: layerAlpha(l, nowMs) },
  )
  // 旧图最多留一张（最新的那张），更早的直接挤掉：同时存在的图不超过两张。
  const dropped = converted.slice(0, Math.max(0, converted.length - 1)).map((l) => l.item)
  const kept = converted.slice(-1)
  if (next !== null) kept.push({ item: next, state: 'in', startMs: nowMs, fromAlpha: 0 })
  return { layers: kept, dropped }
}

/** 淡出满 250 ms 的旧图移除（官方 `Expire()` 在最后一个 transform 结束时）。 */
export function expireLayers<T>(layers: readonly CrossfadeLayer<T>[], nowMs: number): LayerChange<T> {
  const kept: CrossfadeLayer<T>[] = []
  const dropped: T[] = []
  for (const l of layers) {
    if (l.state === 'out' && nowMs - l.startMs >= BACKGROUND_SWAP_FADE_OUT_MS) dropped.push(l.item)
    else kept.push(l)
  }
  return { layers: kept, dropped }
}

/** 这些层还要继续逐帧画吗（有旧图在淡出，或新图还没淡完）。 */
export function layersAnimating<T>(layers: readonly CrossfadeLayer<T>[], nowMs: number): boolean {
  return layers.some((l) => (l.state === 'out' ? true : nowMs - l.startMs < BACKGROUND_SWAP_FADE_IN_MS))
}
