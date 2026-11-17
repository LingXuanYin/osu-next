// 173：抗锯齿图元的顶点数据（`smoothShapes.ts`）。覆盖率由着色器按局部坐标算，这里核局部坐标、形状参数与角上颜色。
import test from 'node:test'
import assert from 'node:assert/strict'
import { SMOOTH_SHAPE_ARC, SMOOTH_SHAPE_DISC_RECT, SMOOTH_SHAPE_HALF_RING, SMOOTH_SHAPE_ROUND_BOX, SMOOTH_SHAPE_VERTEX_FLOATS, SmoothShapeBatch } from './smoothShapes.ts'

const vertex = (b: SmoothShapeBatch, shape: number, corner: number): number[] => {
  const o = (shape * 4 + corner) * SMOOTH_SHAPE_VERTEX_FLOATS
  return [...b.vertices.slice(o, o + SMOOTH_SHAPE_VERTEX_FLOATS)]
}
const near = (a: readonly number[], b: readonly number[], label: string): void =>
  b.forEach((w, i) => assert.ok(Math.abs(a[i]! - w) < 1e-6, `${label}[${i}]：期望 ${w}，实际 ${a[i]}`))

/** 局部坐标对位置是仿射的：用 TL、TR、BL 三个角求任意画布点的局部坐标。 */
function localAt(b: SmoothShapeBatch, shape: number, x: number, y: number): [number, number] {
  const tl = vertex(b, shape, 0)
  const tr = vertex(b, shape, 1)
  const bl = vertex(b, shape, 3)
  const fx = (x - tl[0]!) / (tr[0]! - tl[0]!)
  const fy = (y - tl[1]!) / (bl[1]! - tl[1]!)
  return [tl[2]! + fx * (tr[2]! - tl[2]!) + fy * (bl[2]! - tl[2]!), tl[3]! + fx * (tr[3]! - tl[3]!) + fy * (bl[3]! - tl[3]!)]
}

test('整环：包围框是外径再外扩 2，形状参数 = 中线半径、半宽、整圈（sin π, cos π），预乘颜色', () => {
  const b = new SmoothShapeBatch().ring(10, 20, 5, 2, { color: 0xff8000, alpha: 0.5 })
  assert.equal(b.count, 1)
  const tl = vertex(b, 0, 0)
  near(tl.slice(0, 2), [2, 12], '左上角位置')
  near(tl.slice(4, 9), [5, 1, Math.sin(Math.PI), -1, SMOOTH_SHAPE_ARC], '形状参数')
  near(tl.slice(9), [0.5, (128 / 255) * 0.5, 0, 0.5], '预乘颜色')
  near(vertex(b, 0, 2).slice(0, 2), [18, 28], '右下角位置')
})

test('圆弧：弧的中点方向转到局部 +y（着色器的 sdArc 以 +y 为对称轴），半跨度 = 跨度 / 2', () => {
  const b = new SmoothShapeBatch().arc(0, 0, 10, 0, Math.PI / 2, 4, { color: 0xffffff })
  const mid = localAt(b, 0, 10 * Math.cos(Math.PI / 4), 10 * Math.sin(Math.PI / 4))
  near(mid, [0, 10], '弧中点')
  // 起点（角 0，画布 (10, 0)）与终点（角 π/2，画布 (0, 10)）关于局部 y 轴对称。
  const s = localAt(b, 0, 10, 0)
  const e = localAt(b, 0, 0, 10)
  near([s[0]!, s[1]!], [-e[0]!, e[1]!], '两端对称')
  near(vertex(b, 0, 0).slice(4, 8), [10, 2, Math.sin(Math.PI / 4), Math.cos(Math.PI / 4)], '形状参数')
})

test('实心圆：中线半径 0、半宽 = 半径', () => {
  const b = new SmoothShapeBatch().disc(0, 0, 7, { color: 0 })
  near(vertex(b, 0, 0).slice(4, 6), [0, 7], '形状参数')
})

test('圆角矩形：局部坐标以中心为原点、不转；参数 = 半宽、半高、圆角（夹到半边长）', () => {
  const b = new SmoothShapeBatch().roundRect(0, 0, 40, 10, 8, { color: 0xffffff })
  const tl = vertex(b, 0, 0)
  near(tl.slice(0, 4), [-2, -2, -22, -7], '左上角位置与局部坐标')
  near(tl.slice(4, 9), [20, 5, 5, 5, SMOOTH_SHAPE_ROUND_BOX], '形状参数（上 / 下半圆角同为 5）')
})

test('两色渐变：图元外缘上正好是 from / to（外扩的角上按比例外推）', () => {
  const b = new SmoothShapeBatch().disc(0, 0, 10, { from: 0xff0000, to: 0x0000ff, direction: 'x' })
  const left = vertex(b, 0, 0).slice(9)
  const right = vertex(b, 0, 1).slice(9)
  // 外扩到 ±12：t = 0.5 ∓ 0.6 → −0.1 / 1.1；在 x = ±10（外缘）插值回 0 / 1。
  near(left, [1.1, 0, -0.1, 1], '左角外推')
  near(right, [-0.1, 0, 1.1, 1], '右角外推')
  near(vertex(b, 0, 3).slice(9), left, '同一列上下同色')
})

test('clear 之后从头写，缓冲按需增长', () => {
  const b = new SmoothShapeBatch()
  for (let i = 0; i < 20; i++) b.disc(i, 0, 1, { color: 0 })
  assert.equal(b.count, 20)
  near(vertex(b, 19, 0).slice(0, 2), [16, -3], '第 20 个')
  b.clear()
  assert.equal(b.count, 0)
})

test('包围盒是图元本身（不含抗锯齿外扩）；一端平切的胶囊：上 / 下半圆角分开给', () => {
  const b = new SmoothShapeBatch().ring(10, 20, 5, 2, { color: 0 }).roundRect(0, 30, 4, 10, 0, { color: 0 }, 2)
  near([b.minX, b.minY, b.maxX, b.maxY], [0, 14, 16, 40], '两个图元的并（环 x 4..16、y 14..26；矩形 x 0..4、y 30..40）')
  near(vertex(b, 1, 0).slice(6, 8), [0, 2], '上半 0、下半 2')
  assert.deepEqual(b.records.map((r) => [r.kind, r.radius]), [['arc', 6], ['roundRect', 2]])
  b.clear()
  near([b.minX, b.minY, b.maxX, b.maxY], [0, 0, 0, 0], '清空后全 0')
})

test('185 平头半环：形状参数 = 中线半径、半宽；半环朝向（中点角）转到局部 +y（右半 = 角 0，左半 = 角 π）', () => {
  const b = new SmoothShapeBatch().halfRing(0, 0, 10, 4, 0, { color: 0xffffff }).halfRing(0, 0, 10, 4, Math.PI, { color: 0xffffff })
  near(vertex(b, 0, 0).slice(4, 6), [10, 2], '右半：中线半径、半宽')
  assert.equal(vertex(b, 0, 0)[8], SMOOTH_SHAPE_HALF_RING)
  near(localAt(b, 0, 10, 0), [0, 10], '右半：(10, 0) 是半环中点')
  near(localAt(b, 1, -10, 0), [0, 10], '左半：(−10, 0) 是半环中点')
  assert.equal(b.records[0]!.kind, 'halfRing')
  assert.equal(b.records[0]!.radius, 12)
})

test('185 圆与居中矩形的交：参数 = 圆半径、半宽、半高（夹到圆半径），包围框按夹后的矩形外扩 2', () => {
  const b = new SmoothShapeBatch().discRect(0, 0, 10, 3, 50, { color: 0 })
  const tl = vertex(b, 0, 0)
  near(tl.slice(0, 2), [-5, -12], '左上角位置（半宽 3 + 2、半高夹到 10 + 2）')
  near(tl.slice(4, 9), [10, 3, 10, 0, SMOOTH_SHAPE_DISC_RECT], '形状参数')
  assert.deepEqual([b.minX, b.maxX, b.minY, b.maxY], [-3, 3, -10, 10])
})
