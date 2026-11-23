// 帧统计图的绘制几何与读数文字（纯函数，不碰 canvas，`node --test` 直接断言）。
//
// 官方出处（`osu.Framework/Graphics/Performance/FrameStatisticsDisplay.cs`，`pinned-framework-2026.629.0`）：
//   · 量程 `visible_ms_range = 20`，`scale = HEIGHT / visible_ms_range`：5 px/ms，柱高 100 px。
//   · `addArea` 的 `acceptableRange`：周期线以内（低于它）的像素乘 0.8 亮度，超出的全亮。
//   · GC 标记是 3×3 的方块，靠柱顶（`GCBox`，`Origin = TopCentre`）。
//   · 读数 `{fps}fps ({平均耗时}ms ±{抖动}ms)`：`FrameTimeDisplay.cs`。
// 本仓的（官方没有）：掉帧柱，时长超过 1.5 倍周期的帧，从底画到时长（夹到量程），在脚本栈之下先画，所以只露出脚本之上的那段；
// 两个占比分开叫：掉帧占比（rAF 时长）与脚本超周期占比（脚本耗时）。
// 配色是原创选取（不照搬官方的具体色值），段与段之间的区分靠色相差。
// 画布上的文字与图例用英文，与官方 FrameStatisticsDisplay 一样不进 i18n 字串表。

import { isDroppedFrame, type FrameRecord, type FrameSummary } from './frameStatistics.ts'

/** 柱图的最大列数（官方 `WIDTH`）。窄视口时列数取显示宽度，画布不缩放（缩放会丢掉 1 px 的尖峰）。 */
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

/** 段的名字。`pixi` 是 Pixi 的渲染调用在 CPU 侧的耗时（提交绘制命令），不含 GPU 执行。 */
export const SEGMENT_LABEL: Record<SegmentName, string> = {
  judgement: 'Judgement',
  pixi: 'Pixi render (CPU)',
  rest: 'Rest of frame',
  hud: 'HUD / DOM',
}

const SEGMENT_INDEX: Record<SegmentName, number> = { judgement: 0, pixi: 1, rest: 2, hud: 3 }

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

/** 颜色下标：四段各两个（全亮、周期以内乘 0.8），然后是脚本超周期的红线、GC 方块、掉帧柱。 */
export const COLOR_SCRIPT_OVER_PERIOD = 8
export const COLOR_GC = 9
export const COLOR_DROPPED = 10

function buildPalette(): string[] {
  const out: string[] = []
  for (const seg of SEGMENT_ORDER) {
    out.push(rgb(SEGMENT_RGB[seg], 1))
    out.push(rgb(SEGMENT_RGB[seg], WITHIN_BUDGET_BRIGHTNESS))
  }
  out.push('rgb(255,77,79)', 'rgb(255,166,64)', 'rgb(178,126,255)')
  return out
}

/** 预先建好的颜色表：画柱时只用下标，不拼字符串。 */
export const PALETTE: readonly string[] = buildPalette()

/** 段的颜色下标：`dim` 为真是周期以内（乘 0.8）那一块。 */
export function segmentColorIndex(seg: SegmentName, dim: boolean): number {
  return SEGMENT_INDEX[seg] * 2 + (dim ? 1 : 0)
}

/** 周期线（画在网格层上）。 */
export const BUDGET_LINE_COLOR = 'rgba(255,255,255,0.55)'

export interface LegendItem {
  readonly color: string
  readonly label: string
}

/** 图例（Full，DOM 里静态排版，会自动换行）。建一次。 */
export const LEGEND_SEGMENTS: readonly LegendItem[] = SEGMENT_ORDER.map((seg) => ({
  color: PALETTE[segmentColorIndex(seg, false)]!,
  label: SEGMENT_LABEL[seg],
}))
/** GC 一项只在读到过堆读数时显示。近似标记：标在堆读数回落被读到的那一帧，最多晚 100 ms。 */
export const LEGEND_GC: LegendItem = { color: PALETTE[COLOR_GC]!, label: '≈GC (up to 100 ms late)' }
export const LEGEND_TAIL: readonly LegendItem[] = [
  { color: PALETTE[COLOR_SCRIPT_OVER_PERIOD]!, label: 'script>period' },
  { color: PALETTE[COLOR_DROPPED]!, label: 'dropped (gap >1.5×)' },
]

const MAX_RECTS = 16

/** 一列要画的矩形：预先分配，`add` 不分配。颜色是 `PALETTE` 的下标。 */
export class ColumnRects {
  readonly x = new Float64Array(MAX_RECTS)
  readonly y = new Float64Array(MAX_RECTS)
  readonly w = new Float64Array(MAX_RECTS)
  readonly h = new Float64Array(MAX_RECTS)
  readonly color = new Uint8Array(MAX_RECTS)
  count = 0

  add(x: number, y: number, w: number, h: number, color: number): void {
    const i = this.count++
    this.x[i] = x
    this.y[i] = y
    this.w[i] = w
    this.h[i] = h
    this.color[i] = color
  }
}

/** 周期线在柱图里的 y（从顶往下）。没有周期时为 null；周期大于量程时可能为负，画的时候跳过。 */
export function budgetLineY(periodMs: number | null): number | null {
  return periodMs === null ? null : CHART_HEIGHT - periodMs * CHART_SCALE
}

function segmentMs(rec: FrameRecord, s: number): number {
  switch (s) {
    case 0:
      return rec.judgementMs
    case 1:
      return rec.pixiMs
    case 2:
      return rec.restMs
    default:
      return rec.hudMs
  }
}

/** 一段 [top, bottom) 按周期线切开：周期线以上（超周期）全亮，以下乘 0.8。没有周期线就整段全亮。 */
function pushSegment(out: ColumnRects, x: number, top: number, bottom: number, budgetY: number | null, s: number): void {
  const full = s * 2
  const dim = full + 1
  if (budgetY === null) {
    out.add(x, top, 1, bottom - top, full)
    return
  }
  const splitY = Math.min(Math.max(budgetY, top), bottom)
  if (splitY > top) out.add(x, top, 1, splitY - top, full)
  if (bottom > splitY) out.add(x, splitY, 1, bottom - splitY, dim)
}

/**
 * 一帧在第 `x` 列要画的矩形，写进 `out`（先清空）。顺序就是画的顺序：
 *   1. 掉帧柱（时长超过 1.5 倍周期）：从底到时长（夹到量程）的顶。先画，脚本栈盖在它上面，只露出脚本之上的那段。
 *   2. 四段脚本，从底部往上堆；超出量程的裁掉。
 *   3. GC 方块（柱顶 3×3，居中于 `x`）。
 *   4. 脚本超周期的红色短线（栈顶）。
 */
export function columnRects(rec: FrameRecord, periodMs: number | null, x: number, out: ColumnRects): void {
  out.count = 0
  const budgetY = budgetLineY(periodMs)
  if (isDroppedFrame(rec.intervalMs, periodMs)) {
    const top = CHART_HEIGHT - Math.min(rec.intervalMs, VISIBLE_MS) * CHART_SCALE
    out.add(x, top, 1, CHART_HEIGHT - top, COLOR_DROPPED)
  }
  let base = CHART_HEIGHT
  for (let s = 0; s < SEGMENT_ORDER.length; s++) {
    const ms = segmentMs(rec, s)
    if (!(ms > 0)) continue
    const top = Math.max(0, base - ms * CHART_SCALE)
    pushSegment(out, x, top, base, budgetY, s)
    base = top
  }
  if (rec.gc) out.add(x - 1, 0, 3, 3, COLOR_GC)
  if (periodMs !== null && rec.totalMs > periodMs && base < CHART_HEIGHT) out.add(x, base, 1, 2, COLOR_SCRIPT_OVER_PERIOD)
}

/** 读数：照官方 `FrameTimeDisplay` 的格式。没有样本时是占位。 */
export function formatReadout(r: { readonly fps: number | null; readonly avgMs: number | null; readonly jitterMs: number | null }): string {
  if (r.fps === null || r.avgMs === null || r.jitterMs === null) return '…'
  return `${Math.round(r.fps)}fps (${r.avgMs.toFixed(2)}ms ±${r.jitterMs.toFixed(2)}ms)`
}

/** 窗口统计那一行：分位数，然后两个占比（分开叫：掉帧看 rAF 时长，脚本超周期看脚本耗时）。 */
export function formatSummary(s: FrameSummary): string {
  if (s.count === 0) return 'sampling…'
  const dropped = s.droppedRatio === null ? '…' : `${(s.droppedRatio * 100).toFixed(1)}%`
  const script = s.scriptOverPeriodRatio === null ? '…' : `${(s.scriptOverPeriodRatio * 100).toFixed(1)}%`
  return `p50 ${s.p50Ms.toFixed(2)} · p95 ${s.p95Ms.toFixed(2)} · p99 ${s.p99Ms.toFixed(2)} ms · dropped ${dropped} · script>period ${script}`
}
