// 谱面列表翻页判定（`listingPagination.ts`）。期望值照官方 `BeatmapListingOverlay.cs:366-378` 手写字面值：
//   上一页面板加载完、距上一页显示 > 500 ms（`time_between_fetches`）、`ScrollableExtent > 0`、`IsScrolledToEnd(500)` 才翻页。
// 官方逐帧检查；网页按事件检查，所以冷却内被挡下时要告诉调用方「多久后再判一次」。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decidePagination, type PaginationInput } from './listingPagination.ts'

const base: PaginationInput = {
  busy: false,
  hasMore: true,
  failed: false,
  debouncing: false,
  scrollHeight: 5000,
  clientHeight: 800,
  scrollTop: 4200,
  sinceDisplayedMs: 1000,
}

test('条件齐全：翻页', () => {
  assert.deepEqual(decidePagination(base), { kind: 'fetch' })
})

test('冷却内（距上一页显示 120 ms）：不翻，381 ms 后再判一次（要严格大于 500 ms）', () => {
  assert.deepEqual(decidePagination({ ...base, sinceDisplayedMs: 120 }), { kind: 'later', afterMs: 381 })
})

test('刚好 500 ms 仍算冷却内（官方是 > 500），再等 0 ms 会重判；到 501 ms 翻页', () => {
  assert.deepEqual(decidePagination({ ...base, sinceDisplayedMs: 500 }), { kind: 'later', afterMs: 1 })
  assert.deepEqual(decidePagination({ ...base, sinceDisplayedMs: 501 }), { kind: 'fetch' })
})

test('冷却内但没滚到底：不翻也不排定时器', () => {
  assert.deepEqual(decidePagination({ ...base, sinceDisplayedMs: 100, scrollTop: 0 }), { kind: 'none' })
})

test('距底恰好 500 不翻（官方 IsScrolledToEnd(500) 是严格小于），499 翻', () => {
  // scrollHeight - scrollTop - clientHeight
  assert.deepEqual(decidePagination({ ...base, scrollTop: 3700 }), { kind: 'none' })
  assert.deepEqual(decidePagination({ ...base, scrollTop: 3701 }), { kind: 'fetch' })
})

test('内容不足一屏（没有滚动条）：不翻', () => {
  assert.deepEqual(decidePagination({ ...base, scrollHeight: 800, clientHeight: 800, scrollTop: 0, sinceDisplayedMs: 100 }), { kind: 'none' })
})

test('正在搜索 / 加载、没有更多、失败、防抖计时器在等：都不翻', () => {
  assert.deepEqual(decidePagination({ ...base, busy: true }), { kind: 'none' })
  assert.deepEqual(decidePagination({ ...base, hasMore: false }), { kind: 'none' })
  assert.deepEqual(decidePagination({ ...base, failed: true }), { kind: 'none' })
  assert.deepEqual(decidePagination({ ...base, debouncing: true }), { kind: 'none' })
})
