import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeVisibleRange, totalContentHeight, leadingSpacerHeight, trailingSpacerHeight } from './songSelectVirtualList.ts'

test('computeVisibleRange: totalRows<=0 返回空范围', () => {
  assert.deepEqual(computeVisibleRange({ scrollTop: 0, viewportHeight: 500, rowHeight: 50, totalRows: 0 }), { start: 0, end: 0 })
})

test('computeVisibleRange: rowHeight<=0 返回空范围', () => {
  assert.deepEqual(computeVisibleRange({ scrollTop: 0, viewportHeight: 500, rowHeight: 0, totalRows: 100 }), { start: 0, end: 0 })
})

test('computeVisibleRange: 顶部（scrollTop=0）按 overscan 裁剪到 0，不会出现负下标', () => {
  const range = computeVisibleRange({ scrollTop: 0, viewportHeight: 500, rowHeight: 50, totalRows: 1000, overscan: 4 })
  // firstVisible=0, visibleCount=ceil(500/50)+1=11, start=max(0,0-4)=0, end=min(1000,0+11+4)=15
  assert.deepEqual(range, { start: 0, end: 15 })
})

test('computeVisibleRange: 中间滚动位置按公式算出 start/end', () => {
  const range = computeVisibleRange({ scrollTop: 1000, viewportHeight: 500, rowHeight: 50, totalRows: 1000, overscan: 4 })
  // firstVisible=floor(1000/50)=20, visibleCount=11, start=max(0,20-4)=16, end=min(1000,20+11+4)=35
  assert.deepEqual(range, { start: 16, end: 35 })
})

test('computeVisibleRange: 滚动到底部时 end 被裁剪到 totalRows，不会溢出', () => {
  const range = computeVisibleRange({ scrollTop: 49000, viewportHeight: 500, rowHeight: 50, totalRows: 1000, overscan: 4 })
  // firstVisible=floor(49000/50)=980, visibleCount=11, start=max(0,980-4)=976, end=min(1000,980+11+4)=995
  assert.deepEqual(range, { start: 976, end: 995 })
})

test('computeVisibleRange: scrollTop 为负数时按 0 处理（safeScrollTop 兜底）', () => {
  const negative = computeVisibleRange({ scrollTop: -200, viewportHeight: 500, rowHeight: 50, totalRows: 1000, overscan: 4 })
  const zero = computeVisibleRange({ scrollTop: 0, viewportHeight: 500, rowHeight: 50, totalRows: 1000, overscan: 4 })
  assert.deepEqual(negative, zero)
})

test('computeVisibleRange: scrollTop 远超内容总高度时 start 被裁剪到不超过 totalRows', () => {
  const range = computeVisibleRange({ scrollTop: 1_000_000, viewportHeight: 500, rowHeight: 50, totalRows: 100, overscan: 4 })
  assert.equal(range.start, 100)
  assert.equal(range.end, 100)
})

test('computeVisibleRange: overscan 默认值为 4', () => {
  const withDefault = computeVisibleRange({ scrollTop: 1000, viewportHeight: 500, rowHeight: 50, totalRows: 1000 })
  const withExplicit4 = computeVisibleRange({ scrollTop: 1000, viewportHeight: 500, rowHeight: 50, totalRows: 1000, overscan: 4 })
  assert.deepEqual(withDefault, withExplicit4)
})

test('totalContentHeight 直接是 行数*行高，非正数兜底为 0', () => {
  assert.equal(totalContentHeight(1000, 50), 50000)
  assert.equal(totalContentHeight(0, 50), 0)
  assert.equal(totalContentHeight(-5, 50), 0)
  assert.equal(totalContentHeight(1000, -1), 0)
})

test('leadingSpacerHeight/trailingSpacerHeight 与 computeVisibleRange 的 start/end 一致', () => {
  const totalRows = 1000
  const rowHeight = 50
  const range = computeVisibleRange({ scrollTop: 1000, viewportHeight: 500, rowHeight, totalRows, overscan: 4 })
  assert.equal(leadingSpacerHeight(range, rowHeight), range.start * rowHeight)
  assert.equal(trailingSpacerHeight(range, rowHeight, totalRows), (totalRows - range.end) * rowHeight)
  // 三段高度加起来应该正好等于总高度（含真正渲染的那一段）。
  const renderedHeight = (range.end - range.start) * rowHeight
  assert.equal(
    leadingSpacerHeight(range, rowHeight) + renderedHeight + trailingSpacerHeight(range, rowHeight, totalRows),
    totalContentHeight(totalRows, rowHeight),
  )
})

test('trailingSpacerHeight 在 end 已经等于 totalRows 时返回 0', () => {
  const range = { start: 90, end: 100 }
  assert.equal(trailingSpacerHeight(range, 50, 100), 0)
})
