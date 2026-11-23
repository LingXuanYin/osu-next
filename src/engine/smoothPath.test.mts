// 173：官方 `SmoothPath` / `Path` 的纯计算部分（路径纹理、顶点几何）。期望值按 framework 源码手算（`pinned-framework-2026.629.0`）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { SmoothPathQuads, smoothPathSubPath, smoothPathTexturePixels, smoothPathTextureWidth, SMOOTH_PATH_VERTEX_FLOATS, type SmoothPathPoint } from './smoothPath.ts'
import { computeSliderGeometry, parseSliderPath, positionAtProgress } from '../beatmap/sliderPath.ts'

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

// ---------------------------------------------------------------------------------------------
// 173 · [p0, p1] 子区间：官方 `SliderPath.GetPathToProgress`，`SnakingSliderBody.setRange` 用它切出要画的那一段。
// 期望值手算：cum 为累计弧长，distance 为总长（官方 `SliderPath.Distance` = `cumulativeLength[^1]`），d = progress × distance。
// ---------------------------------------------------------------------------------------------

function sub(points: readonly SmoothPathPoint[], cum: readonly number[], p0: number, p1: number): SmoothPathPoint[] {
  const out: SmoothPathPoint[] = []
  const n = smoothPathSubPath(points, cum, cum[cum.length - 1]!, p0, p1, out)
  return out.slice(0, n)
}
const pts = (...xy: number[]): SmoothPathPoint[] => {
  const out: SmoothPathPoint[] = []
  for (let i = 0; i < xy.length; i += 2) out.push({ x: xy[i]!, y: xy[i + 1]! })
  return out
}
const LINE = pts(0, 0, 10, 0)
const LINE_CUM = [0, 10]
const BENT = pts(0, 0, 10, 0, 10, 10)
const BENT_CUM = [0, 10, 20]

test('子区间（直线）：[0.25, 0.75] 切出两端都在段中间的两点（GetPathToProgress 的 interpolateVertices）', () => {
  assert.deepEqual(sub(LINE, LINE_CUM, 0.25, 0.75), [{ x: 2.5, y: 0 }, { x: 7.5, y: 0 }])
})

test('子区间（多段）：端点落在不同的段上，区间内的顶点原样保留', () => {
  // d0 = 5 落在第一段中点，d1 = 15 落在第二段中点，顶点 (10, 0)（累计 10）在区间内。
  assert.deepEqual(sub(BENT, BENT_CUM, 0.25, 0.75), [{ x: 5, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }])
})

test('子区间（多段）：两端都在第二段上时区间内没有顶点', () => {
  // d0 = 12、d1 = 14，都在 (10,0)→(10,10) 上，离 (10,0) 分别 2 与 4。
  assert.deepEqual(sub(BENT, BENT_CUM, 0.6, 0.7), [{ x: 10, y: 2 }, { x: 10, y: 4 }])
})

test('子区间：[0, 1] 是整条路径；首尾的插值点与顶点重合，所以首尾各出现两次（官方同样如此）', () => {
  assert.deepEqual(sub(BENT, BENT_CUM, 0, 1), [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 10, y: 10 }])
})

test('子区间：超出 [0, 1] 的进度夹紧（progressToDistance 的 Math.Clamp）', () => {
  assert.deepEqual(sub(BENT, BENT_CUM, -0.5, 2), sub(BENT, BENT_CUM, 0, 1))
})

test('子区间：端点正好落在顶点上时不丢段（插值得到的顶点与区间内的顶点各一个）', () => {
  // d0 = 10 正好是 (10,0)：插值得到 (10,0)，区间内再保留 (10,0)（cum ≤ d1）。
  assert.deepEqual(sub(BENT, BENT_CUM, 0.5, 1), [{ x: 10, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 10, y: 10 }])
})

// 重复顶点（累计 [0, 10, 10, 20]）：第 1、2 个顶点之间是零长段，两个顶点都在 (10, 0)。
const DUP = pts(0, 0, 10, 0, 10, 0, 20, 0)
const DUP_CUM = [0, 10, 10, 20]

test('子区间（零长段）：区间跨过零长段：两端按弧长插值（d = 5、15），区间内两个重复顶点都保留', () => {
  assert.deepEqual(sub(DUP, DUP_CUM, 0.25, 0.75), [{ x: 5, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 0 }, { x: 15, y: 0 }])
})

test('子区间（零长段）：端点落在零长段的起点（d = 10）：插值点与区间内的顶点都在 (10, 0)，不丢段、不出 NaN', () => {
  // d0 = 10 时 i 停在第 1 个顶点上，插值走第一段的终点；d1 = 20 是整条路径的终点，末尾两个点都是 (20, 0)。
  assert.deepEqual(sub(DUP, DUP_CUM, 0.5, 1), [{ x: 10, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 0 }])
})

test('子区间（零长段）：退化区间落在零长段上（p0 = p1 = 0.5）：四个点都是 (10, 0)；零长段上的插值取前一个点，不除零', () => {
  assert.deepEqual(sub(DUP, DUP_CUM, 0.5, 0.5), [{ x: 10, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 0 }])
})

test('子区间（贝塞尔）：两端就是 PositionAt(p0)、PositionAt(p1)；区间内的点都是折线原有的顶点', () => {
  // 头 (0,0)，控制点 (50,80)、(100,0) 的二次贝塞尔；几何同样来自 computeSliderGeometry。
  const controlPoints = parseSliderPath('B|50:80|100:0', { x: 0, y: 0 }, 128)
  const geometry = computeSliderGeometry(controlPoints, null)
  const path: SmoothPathPoint[] = geometry.calculatedPath.map((p) => ({ x: p.x, y: p.y }))
  assert.ok(path.length > 4, '贝塞尔要折线化成多个顶点')
  for (const [p0, p1] of [[0.3, 0.8], [0.05, 0.5], [0.61, 0.62]] as const) {
    const out = sub(path, geometry.cumulativeLength, p0, p1)
    const a = positionAtProgress(geometry, p0)
    const b = positionAtProgress(geometry, p1)
    const first = out[0]!
    const last = out[out.length - 1]!
    assert.ok(Math.abs(first.x - a.x) < 1e-4 && Math.abs(first.y - a.y) < 1e-4, `p0=${p0}：起点 (${first.x}, ${first.y}) 应为 PositionAt (${a.x}, ${a.y})`)
    assert.ok(Math.abs(last.x - b.x) < 1e-4 && Math.abs(last.y - b.y) < 1e-4, `p1=${p1}：终点 (${last.x}, ${last.y}) 应为 PositionAt (${b.x}, ${b.y})`)
    for (const v of out.slice(1, -1)) assert.ok(path.some((q) => q.x === v.x && q.y === v.y), `区间内的点 (${v.x}, ${v.y}) 应是折线的顶点`)
  }
})

test('子路径退化成一点（p0 = p1，两端落在同一个顶点上）：仍画成一个圆头方块，不丢段（零长段取 dir = UnitX，`Path.DrawNode.cs` 的 DrawableSegment）', () => {
  const q = new SmoothPathQuads()
  q.build(sub(LINE, LINE_CUM, 1, 1), 2, 2)
  const quads = quadsOf(q)
  assert.equal(quads.length, 1)
  close(quads[0]!.corners, [[8, 2], [12, 2], [12, -2], [8, -2]], '退化段')
})
