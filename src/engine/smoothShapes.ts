// 173：带抗锯齿的圆、环、圆头弧、圆角矩形——顶替靠 MSAA 抹边的 Pixi `Graphics`（画布 173 起 `antialias:false`）。
//
// 官方这类图元都不靠多重采样：圆 / 圆角矩形是 `CircularContainer` / `Container.Masking` 的遮罩着色器（`sh_Masking.h` 的 `getRoundedColor`，
// 按到圆角边缘的距离做约 1 像素的平滑），圆弧是 `CircularProgress`（`sh_CircularProgressUtils.h` 的 `progressAlphaAt`，`smoothstep(texelSize, 0, 距离)`）。
// 这里同一个做法：每个图元画一个包围四边形，片元算到图元边缘的有符号距离，按一个设备像素宽的线性坡度给覆盖率（`fwidth`），
// 颜色按四个角插值（两色线性渐变就是角上颜色不同），乘覆盖率后以预乘 alpha 输出。
//
// 本文件是纯计算（顶点数据），node 单测直接测；Pixi 网格与着色器在 `smoothShapesView.ts`。

/** 每个顶点的浮点数：位置 (x, y)、相对图元的局部坐标 (u, v)、形状参数 ×4（圆弧带：中线半径、半宽、sin / cos 半跨度；圆角矩形：半宽、半高、上 / 下半圆角）、形状种类、预乘颜色 rgba。 */
export const SMOOTH_SHAPE_VERTEX_FLOATS = 13

/** 形状种类（着色器里同名分支）：圆弧带（含整环、实心圆）、圆角矩形、平头半环（185）、圆与矩形的交（185）。 */
export const SMOOTH_SHAPE_ARC = 0
export const SMOOTH_SHAPE_ROUND_BOX = 1
export const SMOOTH_SHAPE_HALF_RING = 2
export const SMOOTH_SHAPE_DISC_RECT = 3

/** 包围四边形比图元外缘再外扩的量（局部单位）：覆盖率坡度在边缘外侧有半个像素。 */
const MARGIN = 2

/** 一种填充：纯色，或沿局部 x / y 方向的两色线性渐变（`from` 在左 / 上，`to` 在右 / 下）。颜色 0xRRGGBB，alpha 0..1。 */
export type SmoothFill =
  | { readonly color: number; readonly alpha?: number }
  | { readonly from: number; readonly fromAlpha?: number; readonly to: number; readonly toAlpha?: number; readonly direction: 'x' | 'y' }

type Rgba = [number, number, number, number]

function premul(color: number, alpha: number, out: Rgba): Rgba {
  out[0] = (((color >> 16) & 255) / 255) * alpha
  out[1] = (((color >> 8) & 255) / 255) * alpha
  out[2] = ((color & 255) / 255) * alpha
  out[3] = alpha
  return out
}

/** 画过的一个图元（测试与读数用：哪种形状、多大、什么填充）。 */
export interface SmoothShapeRecord {
  readonly kind: 'arc' | 'roundRect' | 'halfRing' | 'discRect'
  /** 圆弧带：中线半径 + 半宽（= 外径）；圆角矩形：上 / 下半的圆角半径里较大的那个。 */
  readonly radius: number
  readonly fill: SmoothFill
}

export class SmoothShapeBatch {
  vertices = new Float32Array(SMOOTH_SHAPE_VERTEX_FLOATS * 4 * 8)
  count = 0
  /** 图元本身（不含抗锯齿外扩）的局部包围盒；没有图元时全 0。 */
  minX = 0
  minY = 0
  maxX = 0
  maxY = 0
  readonly records: SmoothShapeRecord[] = []

  private readonly c0: Rgba = [0, 0, 0, 0]
  private readonly c1: Rgba = [0, 0, 0, 0]

  clear(): void {
    this.count = 0
    this.records.length = 0
    this.minX = this.minY = this.maxX = this.maxY = 0
  }

  /**
   * 圆心 (cx, cy)、中线半径 `radius`、宽 `width` 的圆弧带，两端圆头；角度同 Pixi `Graphics.arc`（从 +x 轴起，顺时针为正，从 `start` 画到 `end`）。
   * 跨度 ≥ 2π 时是整环。
   */
  arc(cx: number, cy: number, radius: number, start: number, end: number, width: number, fill: SmoothFill): this {
    const half = Math.min(Math.PI, Math.abs(end - start) / 2)
    const centre = (start + end) / 2
    return this.arcShape(cx, cy, radius, width / 2, centre, half, fill)
  }

  /** 整环：中线半径 `radius`、宽 `width`（与 `Graphics.circle(r).stroke({ width })` 同一几何）。 */
  ring(cx: number, cy: number, radius: number, width: number, fill: SmoothFill): this {
    return this.arcShape(cx, cy, radius, width / 2, -Math.PI / 2, Math.PI, fill)
  }

  /** 实心圆。 */
  disc(cx: number, cy: number, radius: number, fill: SmoothFill): this {
    return this.arcShape(cx, cy, 0, radius, -Math.PI / 2, Math.PI, fill)
  }

  /** 圆角矩形（左上角 (x, y)、宽高、圆角半径；与 `Graphics.roundRect` 同一几何）。`bottomRadius` 给了时下半两个角用它、上半用 `radius`（一端平切的胶囊）。 */
  roundRect(x: number, y: number, w: number, h: number, radius: number, fill: SmoothFill, bottomRadius = radius): this {
    const hw = w / 2
    const hh = h / 2
    const rt = Math.max(0, Math.min(radius, hw, hh))
    const rb = Math.max(0, Math.min(bottomRadius, hw, hh))
    // 局部坐标以矩形中心为原点、轴向不转（+y 朝下）。
    this.quad(x + hw, y + hh, hw + MARGIN, hh + MARGIN, 1, 0, hw, hh, rt, rb, SMOOTH_SHAPE_ROUND_BOX, fill)
    this.records.push({ kind: 'roundRect', radius: Math.max(rt, rb), fill })
    return this
  }

  /**
   * 185：平头半环（中线半径 `radius`、宽 `width`，切线过圆心，两端是平头，不是圆头）。`centreAngle` 是半环中点的角度（0 = 右半，π = 左半），角度约定同 `arc`。
   * 回放分析层点击标记 / 逐帧标记里的黄色半环（官方 `HalfRing`）就是这个形状。
   */
  halfRing(cx: number, cy: number, radius: number, width: number, centreAngle: number, fill: SmoothFill): this {
    const rb = width / 2
    const ext = radius + rb + MARGIN
    const phi = Math.PI / 2 - centreAngle
    this.quad(cx, cy, ext, ext, Math.cos(phi), Math.sin(phi), radius, rb, 1, 0, SMOOTH_SHAPE_HALF_RING, fill)
    this.records.push({ kind: 'halfRing', radius: radius + rb, fill })
    return this
  }

  /**
   * 185：圆（圆心 (cx, cy)、半径 `radius`）与以圆心为中心、半宽 `halfWidth`、半高 `halfHeight` 的轴向矩形的交。taiko 鼓面中缝的外圈段（官方 `ArgonInputDrum` 的竖条被圆形容器裁掉）。
   */
  discRect(cx: number, cy: number, radius: number, halfWidth: number, halfHeight: number, fill: SmoothFill): this {
    const hw = Math.min(halfWidth, radius)
    const hh = Math.min(halfHeight, radius)
    this.quad(cx, cy, hw + MARGIN, hh + MARGIN, 1, 0, radius, hw, hh, 0, SMOOTH_SHAPE_DISC_RECT, fill)
    this.records.push({ kind: 'discRect', radius, fill })
    return this
  }

  /** 圆弧带：`rb` 是半宽，`centre` 是弧中点的角度，`half` 是半跨度（π 为整环）。局部坐标转成「弧中点朝 +y」（着色器里的 iq `sdArc`）。 */
  private arcShape(cx: number, cy: number, ra: number, rb: number, centre: number, half: number, fill: SmoothFill): this {
    const ext = ra + rb + MARGIN
    // 把方向 (cos c, sin c) 转到 (0, 1)：转角 φ = π/2 − c。
    const phi = Math.PI / 2 - centre
    this.quad(cx, cy, ext, ext, Math.cos(phi), Math.sin(phi), ra, rb, Math.sin(half), Math.cos(half), SMOOTH_SHAPE_ARC, fill)
    this.records.push({ kind: 'arc', radius: ra + rb, fill })
    return this
  }

  /** 以 (cx, cy) 为中心、半宽 ex / ey 的轴向包围框；局部坐标 = 把 (dx, dy) 按 (cos, sin) 转过去。角序 TL、TR、BR、BL。 */
  private quad(cx: number, cy: number, ex: number, ey: number, cos: number, sin: number, p0: number, p1: number, p2: number, p3: number, kind: number, fill: SmoothFill): void {
    const stride = SMOOTH_SHAPE_VERTEX_FLOATS * 4
    const need = (this.count + 1) * stride
    if (need > this.vertices.length) {
      const grown = new Float32Array(Math.max(need, this.vertices.length * 2))
      grown.set(this.vertices)
      this.vertices = grown
    }
    let a: Rgba
    let b: Rgba
    let alongX = true
    if ('color' in fill) {
      a = premul(fill.color, fill.alpha ?? 1, this.c0)
      b = a
    } else {
      a = premul(fill.from, fill.fromAlpha ?? 1, this.c0)
      b = premul(fill.to, fill.toAlpha ?? 1, this.c1)
      alongX = fill.direction === 'x'
    }
    // 包围盒按图元本身（外扩之前）。
    const x0 = cx - (ex - MARGIN)
    const x1 = cx + (ex - MARGIN)
    const y0 = cy - (ey - MARGIN)
    const y1 = cy + (ey - MARGIN)
    if (this.count === 0) {
      this.minX = x0
      this.maxX = x1
      this.minY = y0
      this.maxY = y1
    } else {
      this.minX = Math.min(this.minX, x0)
      this.maxX = Math.max(this.maxX, x1)
      this.minY = Math.min(this.minY, y0)
      this.maxY = Math.max(this.maxY, y1)
    }
    const v = this.vertices
    let o = this.count * stride
    // 渐变的两端落在图元外缘（不是外扩后的包围框）上：角上的颜色按外扩比例外推。
    const span = alongX ? ex : ey
    const inner = span - MARGIN
    const t0 = inner > 0 ? 0.5 - (0.5 * span) / inner : 0
    const t1 = inner > 0 ? 0.5 + (0.5 * span) / inner : 1
    for (let corner = 0; corner < 4; corner++) {
      const sx = corner === 0 || corner === 3 ? -1 : 1
      const sy = corner < 2 ? -1 : 1
      const dx = sx * ex
      const dy = sy * ey
      const t = (alongX ? sx : sy) < 0 ? t0 : t1
      v[o] = cx + dx
      v[o + 1] = cy + dy
      v[o + 2] = dx * cos - dy * sin
      v[o + 3] = dx * sin + dy * cos
      v[o + 4] = p0
      v[o + 5] = p1
      v[o + 6] = p2
      v[o + 7] = p3
      v[o + 8] = kind
      for (let k = 0; k < 4; k++) v[o + 9 + k] = a[k]! + t * (b[k]! - a[k]!)
      o += SMOOTH_SHAPE_VERTEX_FLOATS
    }
    this.count += 1
  }
}
