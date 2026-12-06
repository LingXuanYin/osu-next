// #159：taiko 触屏鼓区的几何、分区命中与多指跟踪（`touchDrum.ts`）。
//
// 期望值按官方 `DrumTouchInputArea.cs`（`latest-20261126`）手算：
//   - 鼓区容器锚在底边中点、高 0.45 × 屏幕高、`Y = 20`（往下挪 20 单位）；四块 `DrumSegment` 都是 `FillMode.Fit` 的正方形（边长 = min(宽, 0.45 × 高)），
//     原点在右下角、锚在底边中点，左边两块 `X = −2`、右边两块 `X = 2` 并转 90°；里面的圆 `Scale = 2`，圆心就在正方形的右下角 ⇒ 四分之一圆，
//     圆心 (宽/2 ∓ 2, 高 + 20)，边圈半径 = 边长，中心半径 = 0.8 × 边长（`centre_region`）。单位 = min(宽/1024, 高/768) 像素。
//   - 命中（`getTaikoActionFromPosition`）：落在任一中心圆内 = 中心，否则边；左右按 x 与屏幕中线比。整块屏幕都是输入区。
//   - 默认方案 KDDK：左边 = LeftRim、左中 = LeftCentre、右中 = RightCentre、右边 = RightRim。
//   - 纵向（#159 新增）：两块四分之一圆并起来正好铺满屏幕宽（边长 = min(宽/2 − 2 单位, 0.45 × 高)）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeDrumTouchGeometry, drumSegmentBaseColour, drumTouchActionAt, drumTouchReservePx, DrumTouchTracker, orderedActionsForScheme } from './touchDrum.ts'

const close = (a: number, b: number, msg: string, tol = 1e-9): void => assert.ok(Math.abs(a - b) < tol, `${msg}：${a} ≠ ${b}`)

test('横屏几何照官方：844×390 → 边长 = 0.45 × 高，圆心在底边下 20 单位、中线两侧 2 单位', () => {
  const g = computeDrumTouchGeometry(844, 390, 'horizontal')
  const u = Math.min(844 / 1024, 390 / 768)
  close(g.rimRadius, 0.45 * 390, '边圈半径')
  close(g.centreRadius, 0.8 * 0.45 * 390, '中心半径')
  close(g.centreY, 390 + 20 * u, '圆心 y')
  close(g.leftX, 422 - 2 * u, '左圆心 x')
  close(g.rightX, 422 + 2 * u, '右圆心 x')
  // 宽比 0.45 × 高还窄时，正方形按宽封顶（`FillMode.Fit`）。
  const narrow = computeDrumTouchGeometry(300, 1000, 'horizontal')
  close(narrow.rimRadius, 300, '窄屏按宽封顶')
})

test('纵向几何（#159）：两块四分之一圆铺满屏幕宽；预留 = 鼓区顶边到屏幕底边', () => {
  const W = 390
  const H = 844
  const g = computeDrumTouchGeometry(W, H, 'vertical')
  const u = Math.min(W / 1024, H / 768)
  close(g.rimRadius, W / 2 - 2 * u, '边圈半径 = 半屏宽 − 2 单位')
  close(g.leftX - g.rimRadius, 0, '左圈外缘贴屏幕左缘')
  close(g.rightX + g.rimRadius, W, '右圈外缘贴屏幕右缘')
  close(drumTouchReservePx(g), g.rimRadius - 20 * u, '预留 = 半径 − 20 单位')
  // 很矮的竖屏（不会出现，但不越过 0.45 × 高）。
  const squat = computeDrumTouchGeometry(1000, 1001, 'vertical')
  close(squat.rimRadius, 0.45 * 1001, '仍不超过 0.45 × 高')
})

test('分区命中：左右按中线分，中心圆内为咚、圆外（含远离鼓的地方）为咔；KDDK 的动作', () => {
  const g = computeDrumTouchGeometry(390, 844, 'vertical')
  const bottom = 840
  assert.equal(drumTouchActionAt(g, 150, bottom, 'KDDK'), 'centreLeft')
  assert.equal(drumTouchActionAt(g, 240, bottom, 'KDDK'), 'centreRight')
  assert.equal(drumTouchActionAt(g, 5, bottom - g.rimRadius * 0.95, 'KDDK'), 'rimLeft')
  assert.equal(drumTouchActionAt(g, 385, bottom - g.rimRadius * 0.95, 'KDDK'), 'rimRight')
  // 远离鼓区（屏幕上半）也是输入：官方整个区域都接触摸，中心圆外一律算边。
  assert.equal(drumTouchActionAt(g, 20, 100, 'KDDK'), 'rimLeft')
  assert.equal(drumTouchActionAt(g, 370, 100, 'KDDK'), 'rimRight')
  // 中心圆的边界：圆心正上方 0.8 × 半径以内是咚、以外是咔。
  const above = g.centreY - g.centreRadius
  assert.equal(drumTouchActionAt(g, g.leftX, above + 1, 'KDDK'), 'centreLeft')
  assert.equal(drumTouchActionAt(g, g.leftX, above - 1, 'KDDK'), 'rimLeft')
  // 中线左侧但落在右中心圆里：中心看任一中心圆，左右只看中线（官方 `leftSide` 与 `centreHit` 分开算）。
  assert.equal(drumTouchActionAt(g, 194, bottom, 'KDDK'), 'centreLeft')
})

test('方案：KDDK / DDKK / KKDD 的四个位置（左边、左中、右中、右边）照官方 `getOrderedActionsForScheme`', () => {
  assert.deepEqual(orderedActionsForScheme('KDDK'), ['rimLeft', 'centreLeft', 'centreRight', 'rimRight'])
  assert.deepEqual(orderedActionsForScheme('DDKK'), ['centreLeft', 'centreRight', 'rimLeft', 'rimRight'])
  assert.deepEqual(orderedActionsForScheme('KKDD'), ['rimLeft', 'rimRight', 'centreLeft', 'centreRight'])
  const g = computeDrumTouchGeometry(390, 844, 'vertical')
  assert.equal(drumTouchActionAt(g, 150, 840, 'DDKK'), 'centreRight', 'DDKK 的左中心是 RightCentre')
  assert.equal(drumTouchActionAt(g, 5, 300, 'KKDD'), 'rimLeft')
  assert.equal(drumTouchActionAt(g, 385, 300, 'KKDD'), 'centreRight', 'KKDD 的右边是 RightCentre')
})

test('底色：颜色 × 1.4（每个通道封顶 1）再 Darken(2.8)（÷ 3.8），官方 `colour.Multiply(1.4f).Darken(2.8f)`', () => {
  assert.equal(drumSegmentBaseColour(0xff66aa), (Math.round(255 / 3.8) << 16) | (Math.round(Math.min(255, 0x66 * 1.4) / 3.8) << 8) | Math.round(Math.min(255, 0xaa * 1.4) / 3.8))
  assert.equal(drumSegmentBaseColour(0x000000), 0)
})

test('多指：每根手指按下各发一次 press（带自己的 pointerId 与动作），抬起各发一次 release；同一 pointerId 重复按下被忽略', () => {
  const g = computeDrumTouchGeometry(390, 844, 'vertical')
  const t = new DrumTouchTracker((x, y) => drumTouchActionAt(g, x, y, 'KDDK'))
  // 两指同时：左中心 + 右边。
  assert.deepEqual(t.down(1, 150, 840, 100), [{ kind: 'press', action: 'centreLeft', pointerId: 1, time: 100 }])
  assert.deepEqual(t.down(2, 385, 600, 100), [{ kind: 'press', action: 'rimRight', pointerId: 2, time: 100 }])
  assert.equal(t.activePointerCount, 2)
  assert.ok(t.isHeld('centreLeft') && t.isHeld('rimRight'))
  // 同一区第二根手指：照官方逐指触发（去重在判定输入那一层按 `SimultaneousBindingMode.Unique` 做）。
  assert.deepEqual(t.down(3, 160, 830, 110), [{ kind: 'press', action: 'centreLeft', pointerId: 3, time: 110 }])
  // 官方 `trackedActions.TryAdd` 失败即返回：同一根手指重复按下不再触发。
  assert.deepEqual(t.down(3, 380, 100, 115), [])
  // 抬起：各自的动作。
  assert.deepEqual(t.up(1, 120), [{ kind: 'release', action: 'centreLeft', pointerId: 1, time: 120 }])
  assert.ok(t.isHeld('centreLeft'), '手指 3 还按在左中心')
  assert.deepEqual(t.up(99, 121), [], '没跟踪过的手指抬起不发事件')
  // 全部释放：剩下的每根手指各一个 release。
  const all = t.releaseAll(130)
  assert.deepEqual(all.map((e) => [e.pointerId, e.action, e.kind]).sort(), [[2, 'rimRight', 'release'], [3, 'centreLeft', 'release']])
  assert.equal(t.activePointerCount, 0)
  assert.ok(!t.isHeld('centreLeft') && !t.isHeld('rimRight'))
})

test('多指：手指按下时的动作就是它的动作，滑动不换区（官方按下时定 `trackedActions[source]`）', () => {
  let g = computeDrumTouchGeometry(390, 844, 'vertical')
  const t = new DrumTouchTracker((x, y) => drumTouchActionAt(g, x, y, 'KDDK'))
  t.down(7, 150, 840, 0)
  // 几何变了（旋转屏幕）也不影响已按下手指的松开。
  g = computeDrumTouchGeometry(844, 390, 'horizontal')
  assert.deepEqual(t.up(7, 10), [{ kind: 'release', action: 'centreLeft', pointerId: 7, time: 10 }])
})
