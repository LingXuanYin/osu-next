// 173：官方 `SmoothPath`（osu-framework `pinned-framework-2026.629.0`）的纯计算部分，不碰 Pixi，node 单测直接测。
//
// 官方怎么画一条路径（`osu.Framework/Graphics/Lines/Path.cs`、`Path.DrawNode.cs`、`SmoothPath.cs`，着色器 `sh_PathPrepass.fs`、`sh_Path.fs`）：
//   1. 预备趟：每一段画一个四边形（`buildSmoothPathQuads` 照 `PathDrawNode.updateVertexBuffer` / `drawSegment` 逐行移植），
//      片元算「离边缘的归一化距离」`clamp(1 − 到线段的距离 / 半径, 0, 1)`，编码成 RGBA 写进离屏缓冲，混合取 MAX——
//      重叠的段取最大值，所以整条路径是一张距离场，转角处不会叠色。
//   2. 着色趟：读回距离 d，到一张 1 × 宽 的「路径纹理」里按 d 取色（d = 0 在最外缘，1 在中心线）。
//      路径纹理的最外 2%（`aa_portion`）是 alpha 0 → 1 的渐变，线性采样之后就是路径边缘的抗锯齿——**官方的边缘平滑全靠这一圈，不靠多重采样**。
// Pixi 侧的网格、两趟着色器在 `smoothPathView.ts`。

/** 每个顶点的浮点数：位置 (x, y)、所在段的起点 (x, y)、终点 (x, y)（`PathVertex` 去掉半径，半径是整条路径一个 uniform）。 */
export const SMOOTH_PATH_VERTEX_FLOATS = 6

/** `PathDrawNode.precision`：小于它的段并进下一段，点到线距离小于它算共线。单位是路径的局部坐标（官方是 osu!px）。 */
const PRECISION = 0.01
/** `PathDrawNode.max_res`：转角偏转小于 π / max_res 时直接接上，不补接缝。 */
const MAX_RES = 24
/** `SmoothPath.validateTexture` 的 `aa_portion`。 */
const AA_PORTION = 0.02

/** 路径纹理的宽：`(int)Math.Max(PathRadius, 1) * 2`（`SmoothPath.cs:53`）。 */
export function smoothPathTextureWidth(radius: number): number {
  return Math.trunc(Math.max(radius, 1)) * 2
}

/** `ColourAt(position)`：position 0 是最外缘、1 是中心线；返回 sRGB 0..1 的 [r, g, b, a]（直通 alpha）。 */
export type SmoothPathColourAt = (position: number) => readonly [number, number, number, number]

const toByte = (v: number): number => Math.round(Math.min(1, Math.max(0, v)) * 255)

/**
 * 路径纹理（`SmoothPath.validateTexture`）：第 i 格 progress = i / (宽 − 1)，颜色取 `colourAt(progress)`，alpha 再乘 `min(progress / 0.02, 1)`。
 * 存成**预乘 alpha** 的 RGBA8（Pixi 按预乘混合；线性采样在预乘值上插值，边缘不会渗出底色）。`out` 长度对得上就复用。
 */
export function smoothPathTexturePixels(radius: number, colourAt: SmoothPathColourAt, out?: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  const width = smoothPathTextureWidth(radius)
  const px = out && out.length === width * 4 ? out : new Uint8Array(width * 4)
  for (let i = 0; i < width; i++) {
    const progress = i / (width - 1)
    const [r, g, b, a] = colourAt(progress)
    const alpha = a * Math.min(progress / AA_PORTION, 1)
    const o = i * 4
    px[o] = toByte(r * alpha)
    px[o + 1] = toByte(g * alpha)
    px[o + 2] = toByte(b * alpha)
    px[o + 3] = toByte(alpha)
  }
  return px
}

export interface SmoothPathPoint {
  readonly x: number
  readonly y: number
}

/** 段的起止点 + 半径算出的四个角（`PathDrawNode.DrawableSegment`）。 */
interface DrawableSegment {
  sx: number
  sy: number
  ex: number
  ey: number
  dx: number
  dy: number
  tlx: number
  tly: number
  trx: number
  try_: number
  blx: number
  bly: number
  brx: number
  bry: number
}

const newSegment = (): DrawableSegment => ({ sx: 0, sy: 0, ex: 0, ey: 0, dx: 1, dy: 0, tlx: 0, tly: 0, trx: 0, try_: 0, blx: 0, bly: 0, brx: 0, bry: 0 })

function setSegment(seg: DrawableSegment, sx: number, sy: number, ex: number, ey: number, radius: number): void {
  seg.sx = sx
  seg.sy = sy
  seg.ex = ex
  seg.ey = ey
  let dx = ex - sx
  let dy = ey - sy
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared < PRECISION * PRECISION) {
    dx = 1
    dy = 0
  } else {
    const l = Math.sqrt(lengthSquared)
    dx /= l
    dy /= l
  }
  seg.dx = dx
  seg.dy = dy
  // ortho = (−dir.y, dir.x)
  const ox = -dy * radius
  const oy = dx * radius
  seg.tlx = sx + ox
  seg.tly = sy + oy
  seg.trx = ex + ox
  seg.try_ = ey + oy
  seg.blx = sx - ox
  seg.bly = sy - oy
  seg.brx = ex - ox
  seg.bry = ey - oy
}

/** `PathDrawNode.SegmentStartLocation`（node 的类型剥离不支持 enum，用常量）。 */
const StartLocation = { StartOrMiddle: 0, End: 1, Outside: 2 } as const
type StartLocation = (typeof StartLocation)[keyof typeof StartLocation]

/**
 * 一条路径的顶点几何（`PathDrawNode.updateVertexBuffer` + `drawSegment` + `drawQuad`）：每个四边形 4 个顶点，角序 TL、TR、BR、BL，
 * 每个顶点带所在段的起止点（片元据此算到线段的距离）。只取前 `count` 个点（snaking）。缓冲按需增长、跨帧复用。
 */
export class SmoothPathQuads {
  vertices = new Float32Array(SMOOTH_PATH_VERTEX_FLOATS * 4 * 16)
  quadCount = 0

  private readonly drawn = newSegment()
  private readonly current = newSegment()

  build(points: readonly SmoothPathPoint[], count: number, radius: number): void {
    this.quadCount = 0
    const n = Math.min(count, points.length)
    if (n < 2) return

    // segments[i] = (points[i], points[i + 1])
    let curSx = points[0]!.x
    let curSy = points[0]!.y
    let curEx = points[1]!.x
    let curEy = points[1]!.y
    let location: StartLocation = StartLocation.Outside
    let nextLocation: StartLocation = StartLocation.End

    // 第 0 段之前的「假」段：第一次 drawSegment 时 location = Outside，用不到它的数据。
    setSegment(this.drawn, curSx, curSy, curEx, curEy, radius)

    for (let i = 1; i < n - 1; i++) {
      const dirX = curEx - curSx
      const dirY = curEy - curSy
      const lengthSquared = dirX * dirX + dirY * dirY
      const nextX = points[i + 1]!.x
      const nextY = points[i + 1]!.y

      if (lengthSquared < PRECISION) {
        curEx = nextX
        curEy = nextY
        continue
      }

      const dir2X = nextX - curSx
      const dir2Y = nextY - curSy
      const pDot = dirX * dir2Y - dirY * dir2X

      if ((pDot * pDot) / lengthSquared < PRECISION * PRECISION) {
        nextLocation = StartLocation.StartOrMiddle
        const dot = dirX * dir2X + dirY * dir2Y
        if (dot < 0) {
          curSx = nextX
          curSy = nextY
          location = StartLocation.Outside
        } else if (dot > lengthSquared) {
          curEx = nextX
          curEy = nextY
          nextLocation = StartLocation.End
        }
      } else {
        setSegment(this.current, curSx, curSy, curEx, curEy, radius)
        this.drawSegment(radius, location, nextLocation === StartLocation.StartOrMiddle)
        this.swap()
        curSx = points[i]!.x
        curSy = points[i]!.y
        curEx = nextX
        curEy = nextY
        location = nextLocation
        nextLocation = StartLocation.End
      }
    }

    setSegment(this.current, curSx, curSy, curEx, curEy, radius)
    this.drawSegment(radius, location, true)
  }

  /** 刚画完的段成为「上一段」。 */
  private swap(): void {
    const d = this.drawn
    const c = this.current
    d.sx = c.sx
    d.sy = c.sy
    d.ex = c.ex
    d.ey = c.ey
    d.dx = c.dx
    d.dy = c.dy
    d.tlx = c.tlx
    d.tly = c.tly
    d.trx = c.trx
    d.try_ = c.try_
    d.blx = c.blx
    d.bly = c.bly
    d.brx = c.brx
    d.bry = c.bry
  }

  /** `drawSegment(ref segment, ref prevSegment, location, endCap)`：`this.current` 是这一段，`this.drawn` 是上一段。 */
  private drawSegment(radius: number, location: StartLocation, endCap: boolean): void {
    const seg = this.current
    const prev = this.drawn
    let startCap = location === StartLocation.Outside

    let tlx = seg.tlx
    let tly = seg.tly
    let trx = seg.trx
    let try_ = seg.try_
    let blx = seg.blx
    let bly = seg.bly
    let brx = seg.brx
    let bry = seg.bry
    const offX = seg.dx * radius
    const offY = seg.dy * radius

    if (location === StartLocation.End) {
      const dir2X = -prev.dx
      const dir2Y = -prev.dy
      const dot = seg.dx * dir2X + seg.dy * dir2Y
      if (dot >= 0) {
        startCap = true
      } else {
        const pDot = seg.dx * dir2Y - seg.dy * dir2X
        const thetaDiff = Math.abs(Math.atan(pDot / dot))
        if (thetaDiff < Math.PI / MAX_RES) {
          if (pDot < 0) {
            tlx = prev.trx
            tly = prev.try_
          } else {
            blx = prev.brx
            bly = prev.bry
          }
        } else {
          const ox = seg.sx
          const oy = seg.sy
          const fromX = pDot < 0 ? prev.trx : prev.brx
          const fromY = pDot < 0 ? prev.try_ : prev.bry
          const toX = pDot < 0 ? tlx : blx
          const toY = pDot < 0 ? tly : bly
          const t = Math.tan(thetaDiff * 0.5)
          const outerX = toX - offX * t
          const outerY = toY - offY * t
          // Vector2.Lerp(outer, origin, 1.1)：比拐点再往里一点，补上两段不共用顶点时可能漏掉的像素。
          const innerX = outerX + (ox - outerX) * 1.1
          const innerY = outerY + (oy - outerY) * 1.1
          // drawQuad(toConnect.StartPoint, outerVertex, innerVertex, toConnect.EndPoint, origin, origin)
          this.quad(fromX, fromY, outerX, outerY, innerX, innerY, toX, toY, ox, oy, ox, oy)
        }
      }
    }

    if (startCap) {
      tlx -= offX
      tly -= offY
      blx -= offX
      bly -= offY
    }
    if (endCap) {
      trx += offX
      try_ += offY
      brx += offX
      bry += offY
    }

    this.quad(tlx, tly, trx, try_, blx, bly, brx, bry, seg.sx, seg.sy, seg.ex, seg.ey)
  }

  /** `drawQuad(topLeft, topRight, bottomLeft, bottomRight, start, end)`：顶点按 TL、TR、BR、BL 入批。 */
  private quad(tlx: number, tly: number, trx: number, try_: number, blx: number, bly: number, brx: number, bry: number, sx: number, sy: number, ex: number, ey: number): void {
    const stride = SMOOTH_PATH_VERTEX_FLOATS * 4
    const need = (this.quadCount + 1) * stride
    if (need > this.vertices.length) {
      const grown = new Float32Array(Math.max(need, this.vertices.length * 2))
      grown.set(this.vertices)
      this.vertices = grown
    }
    const v = this.vertices
    let o = this.quadCount * stride
    const put = (x: number, y: number): void => {
      v[o] = x
      v[o + 1] = y
      v[o + 2] = sx
      v[o + 3] = sy
      v[o + 4] = ex
      v[o + 5] = ey
      o += SMOOTH_PATH_VERTEX_FLOATS
    }
    put(tlx, tly)
    put(trx, try_)
    put(brx, bry)
    put(blx, bly)
    this.quadCount += 1
  }
}

// ---------------------------------------------------------------------------------------------
// 子路径（173 之后的 325）：蛇形只画路径的一段，`SnakingSliderBody.setRange` 调的是 `SliderPath.GetPathToProgress`。
// ---------------------------------------------------------------------------------------------

/** 子路径插值的结果（模块内复用，避免每帧分配）。 */
const interpolated = { x: 0, y: 0 }

/**
 * 官方 `SliderPath.interpolateVertices`（`SliderPath.cs:500-522`）：第 `i` 个顶点之前、累计弧长 `d` 处的位置，写进 `interpolated`。
 * `i ≤ 0` 取第一个点，`i ≥ n` 取最后一个点；两点距离近似为 0 时取前一个点。
 */
function interpolateInto(points: readonly SmoothPathPoint[], cumulativeLength: readonly number[], n: number, i: number, d: number): void {
  if (i <= 0) {
    interpolated.x = points[0]!.x
    interpolated.y = points[0]!.y
    return
  }
  if (i >= n) {
    interpolated.x = points[n - 1]!.x
    interpolated.y = points[n - 1]!.y
    return
  }
  const p0 = points[i - 1]!
  const p1 = points[i]!
  const d0 = cumulativeLength[i - 1]!
  const d1 = cumulativeLength[i]!
  if (Math.abs(d1 - d0) < 1e-10) {
    interpolated.x = p0.x
    interpolated.y = p0.y
    return
  }
  const w = (d - d0) / (d1 - d0)
  interpolated.x = p0.x + (p1.x - p0.x) * w
  interpolated.y = p0.y + (p1.y - p0.y) * w
}

/** 写进 `out[i]`：对象原地改写，`out` 不够长时追加（顺序填，所以 `out.length ≥ i` 恒成立）。 */
function setPointAt(out: { x: number; y: number }[], i: number, x: number, y: number): void {
  const o = out[i]
  if (o === undefined) out.push({ x, y })
  else {
    o.x = x
    o.y = y
  }
}

/**
 * 子路径（官方 `SliderPath.GetPathToProgress`，`SliderPath.cs:177-198`）：路径进度 `[p0, p1]`（0..1，按累计弧长）上的折线，写进 `out`，返回点数。
 * `points[i]` 到起点的累计弧长是 `cumulativeLength[i]`，全长是 `distance`；进度先夹到 [0, 1]。
 * 与官方一样：两端各是按弧长插值的点（端点在顶点上时可能与相邻顶点重合，不去重），中间是落在区间内的原顶点。
 * 调用方只用返回的前 `count` 个点。
 */
export function smoothPathSubPath(points: readonly SmoothPathPoint[], cumulativeLength: readonly number[], distance: number, p0: number, p1: number, out: { x: number; y: number }[]): number {
  const n = Math.min(points.length, cumulativeLength.length)
  if (n === 0) return 0
  const d0 = Math.min(1, Math.max(0, p0)) * distance
  const d1 = Math.min(1, Math.max(0, p1)) * distance
  let count = 0
  let i = 0
  while (i < n && cumulativeLength[i]! < d0) i++
  interpolateInto(points, cumulativeLength, n, i, d0)
  setPointAt(out, count++, interpolated.x, interpolated.y)
  while (i < n && cumulativeLength[i]! <= d1) {
    setPointAt(out, count++, points[i]!.x, points[i]!.y)
    i++
  }
  interpolateInto(points, cumulativeLength, n, i, d1)
  setPointAt(out, count++, interpolated.x, interpolated.y)
  return count
}
