// 27-3a-1：watchOverlay.ts 的单测。区间内外、两个边界、拖拽。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EXPANDED_WIDTH_PX, EXPAND_DURATION_MS, expandedByPointerX, OVERLAY_FADE_MS } from './watchOverlay.ts'

test('常量与官方一致：展开宽 290（ReplaySettingsOverlay.cs:24-28）；展开时长 500（ExpandingContainer.cs:17）；显隐 200（ReplayOverlay.cs:19）', () => {
  assert.equal(EXPANDED_WIDTH_PX, 290)
  assert.equal(EXPAND_DURATION_MS, 500)
  assert.equal(OVERLAY_FADE_MS, 200)
})

test('expandedByPointerX：区间内展开，区间外不展开（:120-128）', () => {
  assert.equal(expandedByPointerX(500, 400, 690, false), true)
  assert.equal(expandedByPointerX(399, 400, 690, false), false)
  assert.equal(expandedByPointerX(691, 400, 690, false), false)
})

test('expandedByPointerX：两个边界都是闭区间', () => {
  assert.equal(expandedByPointerX(400, 400, 690, false), true)
  assert.equal(expandedByPointerX(690, 400, 690, false), true)
})

test('expandedByPointerX：拖拽中恒为真，不论指针在哪（:126-127）', () => {
  assert.equal(expandedByPointerX(100, 400, 690, true), true)
  assert.equal(expandedByPointerX(900, 400, 690, true), true)
})
