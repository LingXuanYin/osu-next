// 帧统计图的绘制几何（纯函数，不碰 canvas）。官方出处：`FrameStatisticsDisplay.cs`：
//   量程 20 ms（`visible_ms_range`），5 px/ms（`scale = HEIGHT / visible_ms_range`）；
//   瞄准时间以内的区段乘 0.8 亮度，超过的全亮（`addArea` 里的 `acceptableRange`）；GC 是 3×3 方块（`GCBox`）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { CHART_HEIGHT, CHART_SCALE, CHART_WIDTH, budgetLineY, columnRects, formatReadout, formatSummary, segmentColors } from './frameStatisticsChart.ts'
import type { FrameRecord } from './frameStatistics.ts'
import { summarizeFrames } from './frameStatistics.ts'

function frame(over: Partial<FrameRecord> = {}): FrameRecord {
  return { atMs: 0, totalMs: 7.5, judgementMs: 2, pixiMs: 3, restMs: 1, hudMs: 1.5, gc: false, ...over }
}

test('量程与比例照官方：20 ms 对应 100 px，5 px/ms；周期线在 1000/周期 对应的高度上', () => {
  assert.equal(CHART_SCALE, 5)
  assert.equal(CHART_HEIGHT * 1, 100)
  assert.equal(CHART_WIDTH, 800)
  assert.equal(budgetLineY(null), null)
  assert.ok(Math.abs(budgetLineY(6.944)! - (100 - 6.944 * 5)) < 1e-9)
})

test('分段柱从底部往上按时间顺序堆：判定推进在最底，HUD/DOM 在最上；每段高度 = 毫秒 × 5', () => {
  const rects = columnRects(frame(), null, 10)
  const ys = rects.map((r) => [r.y, r.h])
  assert.deepEqual(
    ys.map(([y, h]) => [Math.round(y * 1000) / 1000, Math.round(h * 1000) / 1000]),
    [
      [90, 10],
      [75, 15],
      [70, 5],
      [62.5, 7.5],
    ],
  )
  assert.ok(rects.every((r) => r.x === 10))
})

test('超过周期的部分全亮，以内的乘 0.8（官方 acceptableRange）：跨过周期线的段被切成两块', () => {
  const rects = columnRects(frame(), 6.944, 3)
  const budgetY = budgetLineY(6.944)!
  const hud = segmentColors('hud')
  const hudParts = rects.filter((r) => r.color === hud.full || r.color === hud.dim)
  assert.equal(hudParts.length, 2, 'HUD 段跨过周期线，应切成上下两块')
  const above = hudParts.find((r) => r.y < budgetY)!
  const below = hudParts.find((r) => r.y >= budgetY - 1e-9)!
  assert.equal(above.color, hud.full, '超预算的一块全亮')
  assert.equal(below.color, hud.dim, '预算以内的一块乘 0.8')
})

test('超预算的帧：栈顶画一条红色短线；未超预算的帧没有', () => {
  const over = columnRects(frame({ totalMs: 37.5, judgementMs: 2, pixiMs: 3, restMs: 1, hudMs: 1.5 }), 6.944, 0)
  const cap = over.find((r) => r.h === 2)
  assert.ok(cap, '超预算应有红色短线')
  assert.ok(Math.abs(cap!.y - (100 - 37.5)) < 1e-6, '短线在栈顶')
  const within = columnRects(frame(), 20, 0)
  assert.equal(within.filter((r) => r.h === 2).length, 0)
})

test('近似 GC：这一帧标 gc 时，柱顶画 3×3 的方块，居中于该列', () => {
  const rects = columnRects(frame({ gc: true }), null, 40)
  const gc = rects.find((r) => r.w === 3 && r.h === 3)
  assert.ok(gc, '应有 GC 方块')
  assert.equal(gc!.x, 39)
  assert.equal(gc!.y, 0)
  assert.equal(columnRects(frame(), null, 40).filter((r) => r.w === 3).length, 0)
})

test('超出量程的部分裁掉，不画出栈外、高度不为负', () => {
  const rects = columnRects(frame({ totalMs: 30, judgementMs: 15, pixiMs: 15, restMs: 0, hudMs: 0 }), null, 0)
  for (const r of rects) {
    assert.ok(r.y >= 0 && r.h > 0 && r.y + r.h <= CHART_HEIGHT + 1e-9, `矩形越界：${JSON.stringify(r)}`)
  }
  const top = Math.min(...rects.map((r) => r.y))
  assert.equal(top, 0, '栈顶贴到顶边为止')
})

test('没有周期时：不切段、不画超预算红线、颜色全亮', () => {
  const rects = columnRects(frame(), null, 0)
  assert.equal(rects.length, 4)
  assert.equal(new Set(rects.map((r) => r.color)).size, 4, '四段四色')
})

test('读数与分位数的文字：照官方 FrameTimeDisplay 的格式；没有样本时显示占位', () => {
  assert.equal(formatReadout({ fps: 143.2, avgMs: 4.56, jitterMs: 0.12 }), '143fps (4.56ms ±0.12ms)')
  assert.equal(formatReadout({ fps: null, avgMs: null, jitterMs: null }), '…')
  const s = summarizeFrames([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 5)
  assert.equal(formatSummary(s), 'p50 5.00 · p95 10.00 · p99 10.00 ms · over budget 50%')
  assert.equal(formatSummary(summarizeFrames([], null)), 'sampling…')
})
