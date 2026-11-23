// 帧统计图的绘制几何与读数文字（纯函数，不碰 canvas，`node --test` 直接断言）。
//
// 官方出处（`osu.Framework/Graphics/Performance/FrameStatisticsDisplay.cs`，`pinned-framework-2026.629.0`）：
//   · 量程 `visible_ms_range = 20`，`scale = HEIGHT / visible_ms_range`：5 px/ms，柱高 100 px。
//   · `addArea` 的 `acceptableRange`：周期线以内（低于它）的像素乘 0.8 亮度，超出的全亮。
//   · GC 标记是 3×3 的方块，靠柱顶（`GCBox`，`Origin = TopCentre`）。
//   · 读数 `{fps}fps ({平均耗时}ms ±{抖动}ms)`：`FrameTimeDisplay.cs`。
// 本仓的配色是原创选取（不照搬官方的具体色值），段与段之间的区分靠色相差。

import { summarizeFrames, type FrameRecord, type FrameSummary } from './frameStatistics.ts'

/** 柱图的像素宽高（CSS 像素）。宽 800 对应官方 `WIDTH`，每个采样帧占 1 px。 */
export const CHART_WIDTH = 800
export const CHART_HEIGHT = 100
/** 官方 `visible_ms_range`：柱的量程（ms）。 */
export const VISIBLE_MS = 20
export const CHART_SCALE = CHART_HEIGHT / VISIBLE_MS

/** 读数文字与分位数的刷新间隔（ms）：文字不每帧重排，只按这个节奏重画。 */
export const TEXT_INTERVAL_MS = 250
/** 分位数统计的窗口（ms）：「最近若干秒」取 5 秒。 */
export const PERCENTILE_WINDOW_MS = 5000

export type SegmentName = 'judgement' | 'pixi' | 'rest' | 'hud'

/** 从底部往上的堆叠顺序，也就是一帧里的时间顺序。 */
export const SEGMENT_ORDER: readonly SegmentName[] = ['judgement', 'pixi', 'rest', 'hud']

/** 图例文字。调试叠层与官方 `FrameStatisticsDisplay` 一样只用英文，不进 i18n 字串表。 */
export const SEGMENT_LABEL: Record<SegmentName, string> = {
  judgement: 'Judgement',
  pixi: 'Pixi draw',
  rest: 'Rest of frame',
  hud: 'HUD / DOM',
}

const SEGMENT_RGB: Record<SegmentName, readonly [number, number, number]> = {
  judgement: [0x9b, 0xd4, 0x5a],
  pixi: [0x4f, 0xc3, 0xd9],
  rest: [0x4a, 0x50, 0x59],
  hud: [0xe0, 0x64, 0x9a],
}

/** 官方在瞄准时间以内的区段乘的亮度系数。 */
const WITHIN_BUDGET_BRIGHTNESS = 0.8

function rgb(c: readonly [number, number, number], k: number): string {
  return `rgb(${Math.round(c[0] * k)},${Math.round(c[1] * k)},${Math.round(c[2] * k)})`
}

export function segmentColors(seg: SegmentName): { readonly full: string; readonly dim: string } {
  return { full: rgb(SEGMENT_RGB[seg], 1), dim: rgb(SEGMENT_RGB[seg], WITHIN_BUDGET_BRIGHTNESS) }
}

export const OVER_BUDGET_COLOR = 'rgb(255,77,79)'
export const GC_COLOR = 'rgb(255,166,64)'
export const BUDGET_LINE_COLOR = 'rgba(255,255,255,0.55)'

export interface ChartRect {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly color: string
}

/** 周期线在柱图里的 y（从顶往下）。没有周期时为 null；周期大于量程时可能为负，画的时候跳过。 */
export function budgetLineY(periodMs: number | null): number | null {
  return periodMs === null ? null : CHART_HEIGHT - periodMs * CHART_SCALE
}

function segmentMs(rec: FrameRecord, seg: SegmentName): number {
  switch (seg) {
    case 'judgement':
      return rec.judgementMs
    case 'pixi':
      return rec.pixiMs
    case 'rest':
      return rec.restMs
    case 'hud':
      return rec.hudMs
  }
}

/** 一段 [top, bottom) 按周期线切开：周期线以上（超预算）全亮，以下乘 0.8。没有周期线就整段全亮。 */
function pushSegment(out: ChartRect[], x: number, top: number, bottom: number, budgetY: number | null, seg: SegmentName): void {
  const { full, dim } = segmentColors(seg)
  if (budgetY === null) {
    out.push({ x, y: top, w: 1, h: bottom - top, color: full })
    return
  }
  const splitY = Math.min(Math.max(budgetY, top), bottom)
  if (splitY > top) out.push({ x, y: top, w: 1, h: splitY - top, color: full })
  if (bottom > splitY) out.push({ x, y: splitY, w: 1, h: bottom - splitY, color: dim })
}

/**
 * 一帧在第 `x` 列要画的矩形（从底部往上堆四段，超出量程的裁掉）。
 * 超过周期的帧在栈顶加一条红色短线；近似 GC 的帧在柱顶加 3×3 方块（`x` 居中）。
 */
export function columnRects(rec: FrameRecord, periodMs: number | null, x: number): ChartRect[] {
  const out: ChartRect[] = []
  const budgetY = budgetLineY(periodMs)
  let base = CHART_HEIGHT
  for (const seg of SEGMENT_ORDER) {
    const ms = segmentMs(rec, seg)
    if (!(ms > 0)) continue
    const top = Math.max(0, base - ms * CHART_SCALE)
    pushSegment(out, x, top, base, budgetY, seg)
    base = top
  }
  // GC 方块在顶上，画在超预算红帽之前，免得它盖住红帽。
  if (rec.gc) out.push({ x: x - 1, y: 0, w: 3, h: 3, color: GC_COLOR })
  if (periodMs !== null && rec.totalMs > periodMs && base < CHART_HEIGHT) {
    out.push({ x, y: base, w: 1, h: 2, color: OVER_BUDGET_COLOR })
  }
  return out
}

/** 读数：照官方 `FrameTimeDisplay` 的格式。没有样本时是占位。 */
export function formatReadout(r: { readonly fps: number | null; readonly avgMs: number | null; readonly jitterMs: number | null }): string {
  if (r.fps === null || r.avgMs === null || r.jitterMs === null) return '…'
  return `${Math.round(r.fps)}fps (${r.avgMs.toFixed(2)}ms ±${r.jitterMs.toFixed(2)}ms)`
}

/** 分位数那一行的文字。 */
export function formatSummary(s: FrameSummary): string {
  if (s.count === 0) return 'sampling…'
  const over = s.overBudgetRatio === null ? '' : ` · over budget ${Math.round(s.overBudgetRatio * 100)}%`
  return `p50 ${s.p50Ms.toFixed(2)} · p95 ${s.p95Ms.toFixed(2)} · p99 ${s.p99Ms.toFixed(2)} ms${over}`
}

/** 窗口内的统计（供浮层与测试钩子共用）：从最新帧往回取 `windowMs` 之内的帧。 */
export function windowSummary(rec: { readonly length: number; at(age: number): FrameRecord }, windowMs: number, periodMs: number | null, scratch: Float64Array): FrameSummary {
  if (rec.length === 0) return summarizeFrames([], periodMs)
  const newest = rec.at(0).atMs
  let n = 0
  for (let age = 0; age < rec.length && n < scratch.length; age++) {
    const f = rec.at(age)
    if (newest - f.atMs > windowMs) break
    scratch[n++] = f.totalMs
  }
  return summarizeFrames(scratch.subarray(0, n), periodMs)
}
