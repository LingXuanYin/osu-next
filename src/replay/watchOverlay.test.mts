// 27-3a-1：watchOverlay.ts 的单测。区间内外、两个边界、拖拽。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EXPANDED_WIDTH_PX, EXPAND_DURATION_MS, expandedAfterCogActivation, expandedByPointerX, OVERLAY_FADE_MS } from './watchOverlay.ts'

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

// 75：点齿轮。官方 `Action = () => Expanded.Toggle()`（:76）与鼠标移动时的 `checkExpanded`（:100-104）会打架：指针一落到齿轮上面板就按指针规则展开，
// 紧接着的点击又把它切回收起，之后要等下一次鼠标移动才会再展开——合成点击（先移动再点击）和没有微动的触屏点按因此看不到面板。
// 本仓的处理：鼠标 / 触屏点齿轮时按指针规则定（指针就在齿轮上，必在区间内），键盘触发（没有指针）才切换。
test('expandedAfterCogActivation：指针在齿轮上点击，已展开也保持展开（不被切回收起）', () => {
  assert.equal(expandedAfterCogActivation(true, 450, 400, 690, false), true)
  assert.equal(expandedAfterCogActivation(false, 450, 400, 690, false), true)
})

test('expandedAfterCogActivation：键盘触发（没有指针）才切换', () => {
  assert.equal(expandedAfterCogActivation(false, null, 400, 690, false), true)
  assert.equal(expandedAfterCogActivation(true, null, 400, 690, false), false)
})

test('expandedAfterCogActivation：指针不在区间内（理论上不会发生）时仍按指针规则，不展开', () => {
  assert.equal(expandedAfterCogActivation(true, 300, 400, 690, false), false)
})
