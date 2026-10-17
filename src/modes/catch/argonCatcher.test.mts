// `argonCatcher.ts` 单测（19f-a）：Argon 接盘几何（`ArgonCatcher.cs:18-86`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ARGON_CATCHER_BUMPER_HEIGHT,
  ARGON_CATCHER_LINE_ALPHA,
  ARGON_CATCHER_LINE_HEIGHT,
  ARGON_CATCHER_LINE_WIDTH_FACTOR,
  ARGON_CATCHER_PLATE_HEIGHT,
  argonCatcherCoverageAt,
  argonCatcherPxPerUnit,
  argonCatcherShapes,
  type ArgonCatcherShape,
} from './argonCatcher.ts'
import { BASE_SIZE, calculateCatchWidth, catcherScale } from './geometry.ts'

// `ALLOWED_CATCH_RANGE` 是官方的 float32 常量 0.8f（0.800000011920929），所以宽度比整数倍多 ~1e-6
const close = (a: number, b: number, eps = 1e-5): boolean => Math.abs(a - b) <= eps
const shape = (name: ArgonCatcherShape['name']): ArgonCatcherShape => {
  const s = argonCatcherShapes().find((x) => x.name === name)
  if (!s) throw new Error(name)
  return s
}

test('常量：板 10 高、bumper 4 高、长线 1.8 高 α0.25、长线宽 = 20 × body', () => {
  assert.equal(ARGON_CATCHER_PLATE_HEIGHT, 10)
  assert.equal(ARGON_CATCHER_BUMPER_HEIGHT, 4)
  assert.equal(ARGON_CATCHER_LINE_HEIGHT, 1.8)
  assert.equal(ARGON_CATCHER_LINE_ALPHA, 0.25)
  assert.equal(ARGON_CATCHER_LINE_WIDTH_FACTOR, 20)
  assert.equal(BASE_SIZE, 106.75)
})

test('五块形状的几何（body 106.75）：pill 宽 0.8·body、bumper 宽 0.1·body、长线 2135；全部垂直居中在接盘线', () => {
  const shapes = argonCatcherShapes()
  assert.deepEqual(shapes.map((s) => s.name), ['plate', 'lineLeft', 'bumperLeft', 'lineRight', 'bumperRight'])
  const plate = shape('plate')
  assert.ok(close(plate.width, 85.4) && close(plate.x, -42.7) && plate.height === 10 && plate.y === -5 && plate.radius === 5 && plate.alpha === 1)
  const bl = shape('bumperLeft')
  const br = shape('bumperRight')
  assert.ok(close(bl.width, 10.675) && close(bl.x, -53.375) && bl.height === 4 && bl.y === -2 && close(bl.radius, 2) && bl.alpha === 1)
  assert.ok(close(br.width, 10.675) && close(br.x, 42.7) && br.height === 4)
  const ll = shape('lineLeft')
  const lr = shape('lineRight')
  assert.ok(close(ll.width, 2135) && close(ll.x, -53.375 - 2135) && ll.height === 1.8 && close(ll.y, -0.9) && ll.radius === 0 && ll.alpha === 0.25)
  assert.ok(close(lr.width, 2135) && close(lr.x, 53.375))
  // 每块在 Y 方向以 0 为中心
  for (const s of shapes) assert.ok(close(s.y + s.height / 2, 0), s.name)
})

test('首尾相接且不重叠：板的右端 = 右 bumper 的左端；bumper 的外端 = 长线的内端', () => {
  const plate = shape('plate')
  assert.ok(close(plate.x + plate.width, shape('bumperRight').x))
  assert.ok(close(-plate.x, plate.x + plate.width))
  assert.ok(close(shape('bumperLeft').x + shape('bumperLeft').width, plate.x))
  assert.ok(close(shape('bumperRight').x + shape('bumperRight').width, shape('lineRight').x))
  assert.ok(close(shape('lineLeft').x + shape('lineLeft').width, shape('bumperLeft').x))
  // 左右镜像
  for (const [l, r] of [
    ['bumperLeft', 'bumperRight'],
    ['lineLeft', 'lineRight'],
  ] as const) {
    assert.ok(close(shape(l).x + shape(l).width, -shape(r).x))
    assert.equal(shape(l).width, shape(r).width)
    assert.equal(shape(l).height, shape(r).height)
  }
})

test('bodyWidth 参数：形状按比例缩放（宽度项）、高度项不变', () => {
  const s = argonCatcherShapes(200)
  const p = s.find((x) => x.name === 'plate')!
  assert.ok(close(p.width, 160))
  assert.equal(p.height, 10)
  assert.ok(close(s.find((x) => x.name === 'bumperRight')!.width, 20))
  assert.equal(s.find((x) => x.name === 'lineRight')!.width, 4000)
})

test('覆盖率：板 / bumper = 1，长线 = 0.25，圆角处与长线之外为 0', () => {
  assert.equal(argonCatcherCoverageAt(0, 0), 1)
  assert.equal(argonCatcherCoverageAt(0, 4.9), 1)
  assert.equal(argonCatcherCoverageAt(0, 5.1), 0)
  assert.equal(argonCatcherCoverageAt(37, 4.9), 1)
  // 板的圆角端：(42.6, 4.9) 离端帽圆心 (37.7, 0) 的距离 6.93 > 5
  assert.equal(argonCatcherCoverageAt(42.6, 4.9), 0)
  // bumper 平段
  assert.equal(argonCatcherCoverageAt(48, 1.9), 1)
  assert.equal(argonCatcherCoverageAt(48, 2.1), 0)
  // bumper 圆角端：(-53.3, 1.9) 离端帽圆心 (-51.375, 0) 的距离 2.7 > 2
  assert.equal(argonCatcherCoverageAt(-53.3, 1.9), 0)
  // 长线
  assert.equal(argonCatcherCoverageAt(100, 0), 0.25)
  assert.equal(argonCatcherCoverageAt(-1000, 0.8), 0.25)
  assert.equal(argonCatcherCoverageAt(100, 1), 0)
  assert.equal(argonCatcherCoverageAt(2000, 0), 0.25)
  assert.equal(argonCatcherCoverageAt(2189, 0), 0)
  assert.equal(argonCatcherCoverageAt(-2189, 0), 0)
  // 相接处（边界含端点）：bumper 与长线 / 板的交界取较大者，不是先到先得
  assert.equal(argonCatcherCoverageAt(-53.375, 0), 1)
  assert.equal(argonCatcherCoverageAt(53.375, 0), 1)
  assert.equal(argonCatcherCoverageAt(42.7, 0), 1)
  assert.equal(argonCatcherCoverageAt(-42.7, 0), 1)
  // 圆角的左端也是圆的（不只是右端）：(-42.6, 4.9) 离左端帽圆心 (-37.7, 0) 的距离 6.93 > 5
  assert.equal(argonCatcherCoverageAt(-42.6, 4.9), 0)
  assert.equal(argonCatcherCoverageAt(-42.6, -4.9), 0)
  assert.equal(argonCatcherCoverageAt(42.6, -4.9), 0)
  assert.equal(argonCatcherCoverageAt(-37.7, 4.9), 1)
  // bumper 是半径 2 的药丸：平段只在 [-51.375, -44.7]；两端 2 单位内是圆帽，(-43, 1.9) 在内侧端帽的包围盒里但在圆外
  assert.equal(argonCatcherCoverageAt(-46, 1.9), 1)
  assert.equal(argonCatcherCoverageAt(46, 1.9), 1)
  assert.equal(argonCatcherCoverageAt(-43, 1.9), 0)
  assert.equal(argonCatcherCoverageAt(43, 1.9), 0)
  assert.equal(argonCatcherCoverageAt(-43, 0), 1)
  assert.equal(argonCatcherCoverageAt(53.3, -1.9), 0)
  // 板的上下边界（含边）：圆端帽在 (0, ±5) 处恰好触边，仍算覆盖；刚过一点就不算
  assert.equal(argonCatcherCoverageAt(0, 5), 1)
  assert.equal(argonCatcherCoverageAt(0, -5), 1)
  assert.equal(argonCatcherCoverageAt(0, 5.0001), 0)
  assert.equal(argonCatcherCoverageAt(0, -5.0001), 0)
  // 长线的上下边界（含边）：y = ±0.9
  assert.equal(argonCatcherCoverageAt(100, 0.9), 0.25)
  assert.equal(argonCatcherCoverageAt(100, -0.9), 0.25)
  assert.equal(argonCatcherCoverageAt(100, 0.9001), 0)
  // 左右对称
  for (const [x, y] of [
    [10, 3],
    [45, 1],
    [60, 0.5],
    [-60, 0.5],
    [-45, 1],
  ] as const) assert.equal(argonCatcherCoverageAt(x, y), argonCatcherCoverageAt(-x, y))
})

test('像素换算：1 个接盘本地单位 = catcherScale(CS) × 画布缩放', () => {
  assert.ok(close(argonCatcherPxPerUnit(0, 2.25), 3.825, 1e-5))
  assert.ok(close(argonCatcherPxPerUnit(5, 1), 1, 1e-6))
  assert.equal(argonCatcherPxPerUnit(4, 2), catcherScale(4) * 2)
})

test('与判定宽度对得上：板宽 × catcherScale(CS) = calculateCatchWidth(CS)（可捕获范围就是 Argon 的 pill）', () => {
  const plate = shape('plate')
  for (const cs of [0, 2.5, 4, 5, 7.3, 10]) {
    assert.ok(close(plate.width * catcherScale(cs), calculateCatchWidth(cs), 1e-3), `CS ${cs}: ${plate.width * catcherScale(cs)} vs ${calculateCatchWidth(cs)}`)
  }
})
