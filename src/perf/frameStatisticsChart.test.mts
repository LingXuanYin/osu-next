// 帧统计图的绘制几何（纯函数，不碰 canvas）。官方出处：`FrameStatisticsDisplay.cs`：
//   量程 20 ms（`visible_ms_range`），5 px/ms（`scale = HEIGHT / visible_ms_range`）；
//   瞄准时间以内的区段乘 0.8 亮度，超过的全亮（`addArea` 里的 `acceptableRange`）；GC 是 3×3 方块（`GCBox`）。
// 本仓新增的掉帧柱（不是官方项）：一帧的时长超过 1.5 倍周期，从底画到时长（夹到量程），在脚本栈之下先画，只露出脚本之上的那段。

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CHART_HEIGHT,
  CHART_SCALE,
  CHART_WIDTH,
  COLOR_DROPPED,
  COLOR_GC,
  COLOR_SCRIPT_OVER_PERIOD,
  ColumnRects,
  LEGEND_GC,
  LEGEND_SEGMENTS,
  LEGEND_TAIL,
  PALETTE,
  budgetLineY,
  columnRects,
  formatReadout,
  formatSummary,
  segmentColorIndex,
} from './frameStatisticsChart.ts'
import { newFrameRecord, type FrameRecord, type FrameSummary } from './frameStatistics.ts'

function frame(over: Partial<FrameRecord> = {}): FrameRecord {
  return { ...newFrameRecord(), totalMs: 7.5, judgementMs: 2, pixiMs: 3, restMs: 1, hudMs: 1.5, intervalMs: 6.944, ...over }
}

function rects(rec: FrameRecord, period: number | null, x: number): Array<{ x: number; y: number; w: number; h: number; color: number }> {
  const out = new ColumnRects()
  columnRects(rec, period, x, out)
  return Array.from({ length: out.count }, (_, i) => ({ x: out.x[i]!, y: out.y[i]!, w: out.w[i]!, h: out.h[i]!, color: out.color[i]! }))
}

test('量程与比例照官方：20 ms 对应 100 px，5 px/ms；周期线在 100 − 周期 × 5 的高度上', () => {
  assert.equal(CHART_SCALE, 5)
  assert.equal(CHART_HEIGHT, 100)
  assert.equal(CHART_WIDTH, 800)
  assert.equal(budgetLineY(null), null)
  assert.ok(Math.abs(budgetLineY(6.944)! - (100 - 6.944 * 5)) < 1e-9)
})

test('分段柱从底部往上按时间顺序堆：判定推进在最底，HUD/DOM 在最上；每段高度 = 毫秒 × 5', () => {
  const r = rects(frame(), null, 10)
  assert.deepEqual(
    r.map((x) => [Math.round(x.y * 1000) / 1000, Math.round(x.h * 1000) / 1000]),
    [
      [90, 10],
      [75, 15],
      [70, 5],
      [62.5, 7.5],
    ],
  )
  assert.deepEqual(
    r.map((x) => x.color),
    [segmentColorIndex('judgement', false), segmentColorIndex('pixi', false), segmentColorIndex('rest', false), segmentColorIndex('hud', false)],
  )
  assert.ok(r.every((x) => x.x === 10))
})

test('超过周期的部分全亮，以内的乘 0.8（官方 acceptableRange）：跨过周期线的段被切成两块', () => {
  const r = rects(frame(), 6.944, 3)
  const budgetY = budgetLineY(6.944)!
  const hud = r.filter((x) => x.color === segmentColorIndex('hud', false) || x.color === segmentColorIndex('hud', true))
  assert.equal(hud.length, 2, 'HUD 段跨过周期线，应切成上下两块')
  const above = hud.find((x) => x.y < budgetY)!
  const below = hud.find((x) => x.y >= budgetY - 1e-9)!
  assert.equal(above.color, segmentColorIndex('hud', false), '超过周期的一块全亮')
  assert.equal(below.color, segmentColorIndex('hud', true), '周期以内的一块乘 0.8')
})

test('脚本超周期的帧：栈顶画一条红色短线；没超的没有', () => {
  const over = rects(frame({ totalMs: 37.5, judgementMs: 2, pixiMs: 3, restMs: 1, hudMs: 1.5 }), 6.944, 0)
  const cap = over.find((x) => x.color === COLOR_SCRIPT_OVER_PERIOD)
  assert.ok(cap, '脚本超周期应有红色短线')
  assert.equal(cap!.h, 2)
  assert.ok(Math.abs(cap!.y - (100 - 37.5)) < 1e-6, '短线在栈顶')
  const within = rects(frame(), 20, 0)
  assert.equal(within.filter((x) => x.color === COLOR_SCRIPT_OVER_PERIOD).length, 0)
})

test('近似 GC：这一帧标 gc 时，柱顶画 3×3 的方块，居中于该列', () => {
  const r = rects(frame({ gc: true }), null, 40)
  const gc = r.find((x) => x.color === COLOR_GC)
  assert.ok(gc, '应有 GC 方块')
  assert.equal(gc!.w, 3)
  assert.equal(gc!.h, 3)
  assert.equal(gc!.x, 39)
  assert.equal(gc!.y, 0)
  assert.equal(rects(frame(), null, 40).filter((x) => x.color === COLOR_GC).length, 0)
})

test('超出量程的部分裁掉，不画出栈外、高度不为负', () => {
  const r = rects(frame({ totalMs: 30, judgementMs: 15, pixiMs: 15, restMs: 0, hudMs: 0 }), null, 0)
  for (const x of r) assert.ok(x.y >= 0 && x.h > 0 && x.y + x.h <= CHART_HEIGHT + 1e-9, `矩形越界：${JSON.stringify(x)}`)
  assert.equal(Math.min(...r.map((x) => x.y)), 0, '栈顶贴到顶边为止')
})

test('没有周期时：不切段、不画红线、不画掉帧柱，颜色全亮', () => {
  const r = rects(frame(), null, 0)
  assert.equal(r.length, 4)
  assert.equal(new Set(r.map((x) => x.color)).size, 4, '四段四色')
})

test('掉帧柱：间隔超过 1.5 倍周期的帧，在脚本栈之下先画，从底到时长（夹到 20 ms 量程）的顶', () => {
  // 周期 12 ms，1.5 倍是 18 ms；时长 18.5 ms 未夹顶：顶在 100 − 18.5 × 5 = 7.5。
  const r = rects(frame({ totalMs: 2, judgementMs: 1, pixiMs: 1, restMs: 0, hudMs: 0, intervalMs: 18.5 }), 12, 10)
  assert.equal(r[0]!.color, COLOR_DROPPED, '掉帧柱是第一个矩形（先画，脚本栈盖在它上面）')
  assert.equal(r[0]!.x, 10)
  assert.ok(Math.abs(r[0]!.y - 7.5) < 1e-9)
  assert.ok(Math.abs(r[0]!.y + r[0]!.h - CHART_HEIGHT) < 1e-9, '从底边开始')
  // 时长 50 ms 超过量程：夹到顶。
  const clipped = rects(frame({ intervalMs: 50 }), 12, 10)
  assert.equal(clipped[0]!.color, COLOR_DROPPED)
  assert.equal(clipped[0]!.y, 0)
})

test('掉帧柱的判定与时长：没掉帧（间隔不超过 1.5 倍周期）、断开（超过 1000 ms）、没有周期时都不画', () => {
  assert.equal(rects(frame({ intervalMs: 17 }), 12, 0).filter((x) => x.color === COLOR_DROPPED).length, 0)
  assert.equal(rects(frame({ intervalMs: 2000 }), 12, 0).filter((x) => x.color === COLOR_DROPPED).length, 0)
  assert.equal(rects(frame({ intervalMs: 50 }), null, 0).filter((x) => x.color === COLOR_DROPPED).length, 0)
})

test('颜色表预先建好：下标与段、红线、GC、掉帧一一对应；图例里没有“超预算”的字样', () => {
  assert.equal(PALETTE.length, 11)
  assert.equal(PALETTE[segmentColorIndex('judgement', false)], 'rgb(155,212,90)')
  assert.equal(PALETTE[segmentColorIndex('hud', false)], 'rgb(224,100,154)')
  assert.equal(PALETTE[segmentColorIndex('judgement', true)], 'rgb(124,170,72)', '周期以内乘 0.8')
  assert.equal(PALETTE[COLOR_SCRIPT_OVER_PERIOD], 'rgb(255,77,79)')
  assert.equal(PALETTE[COLOR_GC], 'rgb(255,166,64)')
  assert.equal(PALETTE[COLOR_DROPPED], 'rgb(178,126,255)')
  const labels = [...LEGEND_SEGMENTS, LEGEND_GC, ...LEGEND_TAIL].map((x) => x.label)
  assert.ok(labels.every((l) => !/budget|超预算/i.test(l)), labels.join(' | '))
  assert.ok(labels.includes('Pixi render (CPU)'), '“Pixi draw”改成标明在 CPU 侧的名字')
})

test('读数与窗口统计的文字：读数照官方 FrameTimeDisplay 的格式；两个占比分开叫，没有样本或没有周期时显示占位', () => {
  assert.equal(formatReadout({ fps: 143.2, avgMs: 4.56, jitterMs: 0.12 }), '143fps (4.56ms ±0.12ms)')
  assert.equal(formatReadout({ fps: null, avgMs: null, jitterMs: null }), '…')
  const s: FrameSummary = {
    count: 10,
    p50Ms: 5,
    p95Ms: 10,
    p99Ms: 10,
    averageMs: 5.5,
    scriptOverPeriodRatio: 0.5,
    intervalCount: 8,
    droppedCount: 2,
    droppedRatio: 0.25,
  }
  assert.equal(formatSummary(s), 'p50 5.00 · p95 10.00 · p99 10.00 ms · dropped 25.0% · script>period 50.0%')
  assert.equal(
    formatSummary({ ...s, scriptOverPeriodRatio: null, droppedRatio: null }),
    'p50 5.00 · p95 10.00 · p99 10.00 ms · dropped … · script>period …',
  )
  assert.equal(formatSummary({ ...s, count: 0 }), 'sampling…')
})
