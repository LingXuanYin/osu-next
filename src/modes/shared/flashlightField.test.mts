// 22h-2 单测：`flashlightHoleExtentPx` 与 `FlashlightField` 的摆放（真实 Pixi 对象，node 里可构造）。
// 纹素约定（`flashlightBake.ts` 头注释）：最外一圈纹素的中心落在形状边缘上 ⇒ 显示尺寸 D = 2·halfExtent·n/(n−1)。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { FLASHLIGHT_BAND_TEXELS, FLASHLIGHT_CIRCLE_TEXELS, FlashlightField, flashlightHalfExtentFromHolePx, flashlightHoleExtentPx } from './flashlightField.ts'

function near(actual: number, expected: number, tol = 1e-6): void {
  assert.ok(Math.abs(actual - expected) <= tol, `${actual} ≉ ${expected}`)
}

test('hole extent：128 纹素、半径 64 → 64·2·128/127 ≈ 129.008', () => {
  near(flashlightHoleExtentPx(64, 128), (128 * 128) / 127)
  assert.equal(flashlightHoleExtentPx(0, 128), 0)
})

test('hole extent 与其逆互相还原', () => {
  for (const half of [1, 62.5, 125, 512.25]) near(flashlightHalfExtentFromHolePx(flashlightHoleExtentPx(half, 128), 128), half)
  for (const half of [1, 50, 200.5]) near(flashlightHalfExtentFromHolePx(flashlightHoleExtentPx(half, FLASHLIGHT_BAND_TEXELS), FLASHLIGHT_BAND_TEXELS), half)
})

test('圆斑：洞精灵中心在 (cx, cy)，显示尺寸按纹素约定；snapshot 读回半径 = 传入的半径', () => {
  const parent = new Container()
  const f = new FlashlightField(parent, 'circle', 1.4, 800, 600)
  assert.equal(parent.children.length, 1, 'FL 容器是 parent 的一个子节点')
  f.place(400, 300, 125, 0)
  const s = f.snapshot()
  assert.equal(s.shape, 'circle')
  assert.equal(s.cx, 400)
  assert.equal(s.cy, 300)
  near(s.holeWidthPx, flashlightHoleExtentPx(125, FLASHLIGHT_CIRCLE_TEXELS))
  near(s.holeHeightPx, s.holeWidthPx)
  near(s.radiusPx, 125)
  assert.equal(s.dim, 0)
  assert.equal(s.canvasWidth, 800)
  assert.equal(s.canvasHeight, 600)
})

test('圆斑：四个遮挡矩形把洞的外接盒以外盖满（顶/底/左/右相邻、不重叠）', () => {
  const parent = new Container()
  const f = new FlashlightField(parent, 'circle', 1.4, 800, 600)
  f.place(400, 300, 50, 0)
  const [dim, top, bottom, left, right, hole] = parent.children[0].children as never as { x: number; y: number; width: number; height: number; visible: boolean }[]
  void dim
  const half = flashlightHoleExtentPx(50, FLASHLIGHT_CIRCLE_TEXELS) / 2
  near(top.y, 0)
  near(top.height, 300 - half)
  near(bottom.y, 300 + half)
  near(bottom.height, 600 - (300 + half))
  near(left.y, top.height)
  near(left.height, bottom.y - top.height)
  near(right.x, 400 + half)
  near(right.width, 800 - (400 + half))
  assert.ok(hole.visible)
})

test('洞心压在画布角上：外接盒被夹到画布内，上、左矩形消失，下、右矩形仍盖满盒外', () => {
  const parent = new Container()
  const f = new FlashlightField(parent, 'circle', 1.4, 800, 600)
  f.place(0, 0, 50, 0)
  const [, top, bottom, left, right] = parent.children[0].children as never as { x: number; y: number; width: number; height: number; visible: boolean }[]
  const half = flashlightHoleExtentPx(50, FLASHLIGHT_CIRCLE_TEXELS) / 2
  assert.equal(top.visible, false, '洞顶在画布外，上方没有可盖的区域')
  assert.equal(left.visible, false)
  near(bottom.y, half)
  near(bottom.height, 600 - half)
  near(right.x, half)
  near(right.width, 800 - half)
  near(right.height, half, 1e-6) // 夹后的盒高：[0, half]
})

test('洞整个在画布外：只剩一块盖满全画布的矩形，没有负尺寸', () => {
  const parent = new Container()
  const f = new FlashlightField(parent, 'circle', 1.4, 800, 600)
  f.place(-100, -100, 50, 0)
  const [, top, bottom, left, right] = parent.children[0].children as never as { x: number; y: number; width: number; height: number; visible: boolean }[]
  assert.deepEqual([top.visible, left.visible, right.visible], [false, false, false])
  assert.equal(bottom.visible, true)
  assert.deepEqual([bottom.x, bottom.y, bottom.width, bottom.height], [0, 0, 800, 600])
})

test('洞整个在画布右侧外：左矩形宽被夹到画布宽（盒不越过画布右缘），右矩形消失', () => {
  const parent = new Container()
  const f = new FlashlightField(parent, 'circle', 1.4, 800, 600)
  f.place(900, 300, 50, 0)
  const [, top, bottom, left, right] = parent.children[0].children as never as { x: number; y: number; width: number; height: number; visible: boolean }[]
  const half = flashlightHoleExtentPx(50, FLASHLIGHT_CIRCLE_TEXELS) / 2
  assert.equal(left.visible, true)
  assert.equal(left.width, 800, '洞左缘 ≈ 850 在画布之外，夹到 800')
  assert.equal(right.visible, false)
  near(left.y, 300 - half)
  near(top.height, 300 - half)
  near(bottom.y, 300 + half)
})

test('光带：水平恒居画布中心，显示高度按半高换算；snapshot 读回半高 = size/2', () => {
  const parent = new Container()
  const f = new FlashlightField(parent, 'band', 1.1, 900, 700)
  f.place(123, 350, 100, 0) // cx 被忽略
  const s = f.snapshot()
  assert.equal(s.shape, 'band')
  assert.equal(s.cx, 450, '光带横向铺满：洞精灵中心恒在 W/2')
  assert.equal(s.cy, 350)
  near(s.holeWidthPx, 900, 1e-3)
  near(s.holeHeightPx, flashlightHoleExtentPx(50, FLASHLIGHT_BAND_TEXELS))
  near(s.radiusPx, 50)
})

test('dim：写进 dim 精灵的 alpha，> 0 时才可见', () => {
  const parent = new Container()
  const f = new FlashlightField(parent, 'circle', 1.4, 800, 600)
  f.place(400, 300, 125, 0.8)
  assert.equal(f.snapshot().dim, 0.8)
  const dim = (parent.children[0].children as never as { alpha: number; visible: boolean; width: number; height: number }[])[0]
  assert.equal(dim.visible, true)
  assert.equal(dim.width, 800)
  assert.equal(dim.height, 600)
  f.place(400, 300, 125, 0)
  assert.equal(dim.visible, false)
})

test('尺寸为 0：洞精灵不可见（不画零尺寸的精灵）', () => {
  const parent = new Container()
  const f = new FlashlightField(parent, 'circle', 1.4, 800, 600)
  f.place(400, 300, 0, 0)
  const hole = (parent.children[0].children as never as { visible: boolean }[])[5]
  assert.equal(hole.visible, false)
})

test('resize 之后按新画布摆放', () => {
  const parent = new Container()
  const f = new FlashlightField(parent, 'band', 1.1, 800, 600)
  f.resize(1000, 500)
  f.place(0, 250, 100, 0)
  const s = f.snapshot()
  assert.equal(s.canvasWidth, 1000)
  assert.equal(s.canvasHeight, 500)
  near(s.holeWidthPx, 1000, 1e-3)
  assert.equal(s.cx, 500)
})

test('dispose 之后 FL 容器从 parent 摘下', () => {
  const parent = new Container()
  const f = new FlashlightField(parent, 'circle', 1.4, 800, 600)
  assert.equal(parent.children.length, 1)
  f.dispose()
  assert.equal(parent.children.length, 0)
})
