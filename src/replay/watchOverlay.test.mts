// 27-3a-1：watchOverlay.ts 的单测。区间内外、两个边界、拖拽。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EXPANDED_WIDTH_PX, EXPAND_DURATION_MS, COG_INITIAL, cogClick, cogExpanded, cogHover, expandedByPointerX, OVERLAY_FADE_MS } from './watchOverlay.ts'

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

// 75：面板展开状态 = 悬停 + 钉住（`watchOverlay.ts` 头注释）。三条路径：鼠标（先悬停再点）、触屏（没有悬停）、键盘 / 程序化点击（没有悬停）。
test('鼠标：悬停展开，移开收起；悬停后点一下钉住，移开不收（原来的 bug：悬停后点击会收起）', () => {
  let s = cogHover(COG_INITIAL, true)
  assert.equal(cogExpanded(s, false), true, '悬停展开')
  s = cogClick(s)
  assert.equal(s.pinned, true)
  assert.equal(cogExpanded(s, false), true, '悬停后点击，仍展开')
  s = cogHover(s, false)
  assert.equal(cogExpanded(s, false), true, '钉住后移开不收')
  s = cogHover(s, true)
  assert.equal(cogExpanded(s, false), true)
})

test('鼠标：钉住后再点一下取消钉住并收起，指针还在里面也收；离开再进来才又悬停展开', () => {
  let s = cogClick(cogHover(COG_INITIAL, true))
  s = cogClick(s)
  assert.equal(s.pinned, false)
  assert.equal(cogExpanded(s, false), false, '指针仍在面板区，取消钉住即收起')
  s = cogHover(s, false)
  assert.equal(cogExpanded(s, false), false)
  s = cogHover(s, true)
  assert.equal(cogExpanded(s, false), true, '离开再进来：悬停展开')
})

test('鼠标：没钉住时移开就收起', () => {
  let s = cogHover(COG_INITIAL, true)
  s = cogHover(s, false)
  assert.equal(cogExpanded(s, false), false)
})

test('触屏 / 键盘 / 程序化点击（没有悬停）：点一下钉住、再点一下收起，不读任何坐标', () => {
  let s = cogClick(COG_INITIAL)
  assert.equal(cogExpanded(s, false), true)
  assert.equal(s.pinned, true)
  s = cogClick(s)
  assert.equal(cogExpanded(s, false), false)
  assert.equal(s.suppressed, false, '没有悬停就没有要压住的东西')
  s = cogClick(s)
  assert.equal(cogExpanded(s, false), true, '第三次又钉住')
})

test('拖滑块：不论悬停 / 钉住都保持展开（ReplaySettingsOverlay.cs:126-127）', () => {
  assert.equal(cogExpanded(COG_INITIAL, true), true)
  assert.equal(cogExpanded(cogHover(COG_INITIAL, false), true), true)
})

test('cogHover：状态不变时返回同一个对象；离开会清掉压制', () => {
  assert.equal(cogHover(COG_INITIAL, false), COG_INITIAL)
  const s = cogClick(cogClick(cogHover(COG_INITIAL, true)))
  assert.equal(s.suppressed, true)
  assert.equal(cogHover(s, false).suppressed, false)
})
