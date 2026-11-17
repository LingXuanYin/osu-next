// 173：官方 `SmoothPath` / `Path` 的纯计算部分（路径纹理、顶点几何）。期望值按 framework 源码手算（`pinned-framework-2026.629.0`）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { SmoothPathQuads, smoothPathTexturePixels, smoothPathTextureWidth, SMOOTH_PATH_VERTEX_FLOATS } from './smoothPath.ts'

const white = (): [number, number, number, number] => [1, 1, 1, 1]

test('路径纹理宽 = (int)max(PathRadius, 1) × 2（`SmoothPath.cs:53`）', () => {
  assert.equal(smoothPathTextureWidth(31.4), 62)
  assert.equal(smoothPathTextureWidth(50), 100)
  assert.equal(smoothPathTextureWidth(0.3), 2)
})

test('路径纹理最外 2% 的 alpha 渐变（`SmoothPath.cs:58-66` 的 aa_portion）：最外一格透明，往里线性到 1', () => {
  // 半径 50 → 宽 100：第 i 格 progress = i / 99，alpha × min(progress / 0.02, 1)。
  const px = smoothPathTexturePixels(50, white)
  assert.equal(px.length, 100 * 4)
  assert.deepEqual([...px.slice(0, 4)], [0, 0, 0, 0], '最外一格（progress 0）全透明')
  // i = 1：progress 1/99 = 0.010101 → alpha 0.50505 → 129（预乘：白色通道同值）。
  assert.deepEqual([...px.slice(4, 8)], [129, 129, 129, 129])
  // i = 2：progress 0.0202 ≥ 0.02 → 不透明。
  assert.deepEqual([...px.slice(8, 12)], [255, 255, 255, 255])
  assert.deepEqual([...px.slice(99 * 4, 100 * 4)], [255, 255, 255, 255], '中心不透明')
})

test('路径纹理存预乘 alpha：colourAt 给的颜色乘上自己的 alpha 与边缘渐变', () => {
  // 半径 10 → 宽 20，i = 10：progress 10/19，颜色 (1, 0.5, 0, 0.7) → 预乘 (0.7, 0.35, 0, 0.7)。
  const px = smoothPathTexturePixels(10, () => [1, 0.5, 0, 0.7])
  assert.deepEqual([...px.slice(40, 44)], [179, 89, 0, 179])
})

test('colourAt 收到 progress = i / (宽 − 1)：0 在最外缘、1 在中心线', () => {
  const seen: number[] = []
  smoothPathTexturePixels(2, (p) => {
    seen.push(p)
    return [1, 1, 1, 1]
  })
  assert.deepEqual(seen, [0, 1 / 3, 2 / 3, 1])
})

type Quad = { corners: number[][]; start: number[]; end: number[] }
function quadsOf(q: SmoothPathQuads): Quad[] {
  const out: Quad[] = []
  const v = q.vertices
  for (let i = 0; i < q.quadCount; i++) {
    const corners: number[][] = []
    for (let c = 0; c < 4; c++) {
      const o = (i * 4 + c) * SMOOTH_PATH_VERTEX_FLOATS
      corners.push([v[o]!, v[o + 1]!])
    }
    const o = i * 4 * SMOOTH_PATH_VERTEX_FLOATS
    out.push({ corners, start: [v[o + 2]!, v[o + 3]!], end: [v[o + 4]!, v[o + 5]!] })
  }
  return out
}
const close = (a: number[][], b: number[][], label: string): void => {
  assert.equal(a.length, b.length, label)
  a.forEach((p, i) => p.forEach((x, j) => assert.ok(Math.abs(x - b[i]![j]!) < 1e-4, `${label}：角 ${i} 为 (${p.join(', ')})，应为 (${b[i]!.join(', ')})`)))
}

test('直线一段：一个带两端圆头延长的四边形，角序 TL、TR、BR、BL（`Path.DrawNode.cs` 的 drawSegment / drawQuad）', () => {
  const q = new SmoothPathQuads()
  q.build([{ x: 0, y: 0 }, { x: 10, y: 0 }], 2, 2)
  const quads = quadsOf(q)
  assert.equal(quads.length, 1)
  close(quads[0]!.corners, [[-2, 2], [12, 2], [12, -2], [-2, -2]], '直线段')
  assert.deepEqual(quads[0]!.start, [0, 0])
  assert.deepEqual(quads[0]!.end, [10, 0])
})

test('共线的点合并成一段（`updateVertexBuffer` 的 pDot 判据）', () => {
  const q = new SmoothPathQuads()
  q.build([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }], 3, 2)
  const quads = quadsOf(q)
  assert.equal(quads.length, 1)
  close(quads[0]!.corners, [[-2, 2], [12, 2], [12, -2], [-2, -2]], '合并后的段')
})

test('只画前 count 个点（snaking）', () => {
  const q = new SmoothPathQuads()
  q.build([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], 2, 2)
  assert.equal(q.quadCount, 1)
  q.build([{ x: 0, y: 0 }], 1, 2)
  assert.equal(q.quadCount, 0, '少于两个点不画')
})

test('直角转弯（夹角 ≤ 90°）：第二段自带起点圆头，不画接缝四边形', () => {
  const q = new SmoothPathQuads()
  q.build([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], 3, 2)
  const quads = quadsOf(q)
  assert.equal(quads.length, 2)
  close(quads[0]!.corners, [[-2, 2], [10, 2], [10, -2], [-2, -2]], '第一段：起点圆头、终点不延长')
  close(quads[1]!.corners, [[8, -2], [8, 12], [12, 12], [12, -2]], '第二段：起点圆头（dot ≥ 0）、终点圆头')
})

test('钝角转弯（偏转 > π/24）：中间补一个以拐点为圆心的接缝四边形', () => {
  const q = new SmoothPathQuads()
  q.build([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 5 }], 3, 2)
  const quads = quadsOf(q)
  assert.equal(quads.length, 3)
  assert.deepEqual(quads[1]!.start, [10, 0], '接缝四边形的距离以拐点为准')
  assert.deepEqual(quads[1]!.end, [10, 0])
  // 外侧：上一段的 BottomRight (10, -2) 接到这一段的 BottomLeft；外顶点在两者延长线的交点附近。
  close([quads[1]!.corners[0]!], [[10, -2]], '接缝从上一段的 BottomRight 起')
})
