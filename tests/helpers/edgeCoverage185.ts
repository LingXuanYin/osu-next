// 185：画布不开 MSAA 之后，图元的边缘靠自带的抗锯齿平滑；这里是量「边缘有没有部分覆盖像素」的读数函数（173 的做法：硬台阶的边上几乎没有介于两色之间的像素）。
//
// 三种读法，都在设备像素里量（截图就是设备像素），都只看像素，不读产品内部的值：
//   - `lineEdgeCoverage`：直边（胶囊上下缘、中缝竖边）。给边的位置（设备像素，小数），沿边每隔一格取一个样：边所在那一行 / 列的像素，按「外侧像素 → 内侧像素」归一成覆盖率，
//     落在 (0.1, 0.9) 里的算部分覆盖。几何上边的位置落在像素中间（小数部分在 0.2–0.8），平滑的边必然给出部分覆盖，硬台阶只会是 0 或 1。
//   - `circleEdgeCoverage`：圆边。圆心、半径给定，每隔 `stepDeg` 度取一个样，同上。
//   - `regionPartialRatio`：不知道边在哪的小图形（字形）。区域里 bg、fg 两个纯色已知，既不近 bg 也不近 fg 的像素算部分覆盖，除以「不近 bg 的像素数」。

export interface Pixels {
  readonly width: number
  readonly height: number
  getPixel(x: number, y: number): readonly number[]
}

export type Rgb = readonly [number, number, number]

export interface EdgeReading {
  /** 对比度够、可以判的样点数。 */
  readonly valid: number
  /** 其中部分覆盖的样点数。 */
  readonly partial: number
  readonly ratio: number
}

const PARTIAL_LO = 0.1
const PARTIAL_HI = 0.9

function rgbAt(img: Pixels, x: number, y: number): Rgb {
  const p = img.getPixel(Math.max(0, Math.min(img.width - 1, x)), Math.max(0, Math.min(img.height - 1, y)))
  return [p[0]!, p[1]!, p[2]!]
}

/** 样点的覆盖率：`probe` 在「外侧色 → 内侧色」这条线上的位置，取对比最大的通道；对比不足 `minContrast` 返回 null。 */
function coverage(outside: Rgb, inside: Rgb, probe: Rgb, minContrast: number): number | null {
  let best = 0
  for (let c = 1; c < 3; c++) if (Math.abs(inside[c]! - outside[c]!) > Math.abs(inside[best]! - outside[best]!)) best = c
  const span = inside[best]! - outside[best]!
  if (Math.abs(span) < minContrast) return null
  return (probe[best]! - outside[best]!) / span
}

function tally(samples: Array<number | null>): EdgeReading {
  let valid = 0
  let partial = 0
  for (const f of samples) {
    if (f === null) continue
    valid += 1
    if (f > PARTIAL_LO && f < PARTIAL_HI) partial += 1
  }
  return { valid, partial, ratio: valid > 0 ? partial / valid : 0 }
}

/**
 * 水平直边：`edgeY`（设备像素）是边的位置，`inside` 是 +1（内侧在下，如上缘）或 −1（内侧在上，如下缘），x 从 `x0` 到 `x1`（设备像素，含）。
 * 外 / 内侧各取离边 3 个像素的一格。
 */
export function horizontalEdgeCoverage(img: Pixels, edgeY: number, inside: 1 | -1, x0: number, x1: number, minContrast = 30): EdgeReading {
  const row = Math.floor(edgeY)
  const out: Array<number | null> = []
  for (let x = Math.ceil(x0); x <= Math.floor(x1); x++) {
    out.push(coverage(rgbAt(img, x, row - 3 * inside), rgbAt(img, x, row + 3 * inside), rgbAt(img, x, row), minContrast))
  }
  return tally(out)
}

/** 竖直直边：`edgeX` 是边的位置，`inside` 是 +1（内侧在右）或 −1（内侧在左），y 从 `y0` 到 `y1`。 */
export function verticalEdgeCoverage(img: Pixels, edgeX: number, inside: 1 | -1, y0: number, y1: number, minContrast = 30): EdgeReading {
  const col = Math.floor(edgeX)
  const out: Array<number | null> = []
  for (let y = Math.ceil(y0); y <= Math.floor(y1); y++) {
    out.push(coverage(rgbAt(img, col - 3 * inside, y), rgbAt(img, col + 3 * inside, y), rgbAt(img, col, y), minContrast))
  }
  return tally(out)
}

/**
 * 圆边：圆心 (cx, cy)、半径 r（设备像素）。内侧取离边 `inset` 像素的一点（半径过小时取圆心），外侧取离边 3 个像素的一点。
 * `angleOk(deg)` 选哪些角度参与（避开别的图形压着的那一段）；角度从 +x 起顺时针（屏幕坐标，+y 朝下）。
 */
export function circleEdgeCoverage(img: Pixels, cx: number, cy: number, r: number, opts: { stepDeg?: number; inset?: number; minContrast?: number; angleOk?: (deg: number) => boolean } = {}): EdgeReading {
  const step = opts.stepDeg ?? 1
  const inset = opts.inset ?? 3
  const minContrast = opts.minContrast ?? 30
  const out: Array<number | null> = []
  for (let deg = 0; deg < 360; deg += step) {
    if (opts.angleOk && !opts.angleOk(deg)) continue
    const a = (deg * Math.PI) / 180
    const ux = Math.cos(a)
    const uy = Math.sin(a)
    const ri = r > inset + 1 ? r - inset : 0
    const outside = rgbAt(img, Math.round(cx + ux * (r + 3)), Math.round(cy + uy * (r + 3)))
    const inside = rgbAt(img, Math.round(cx + ux * ri), Math.round(cy + uy * ri))
    const probe = rgbAt(img, Math.floor(cx + ux * r), Math.floor(cy + uy * r))
    out.push(coverage(outside, inside, probe, minContrast))
  }
  return tally(out)
}

export interface RegionReading {
  readonly touched: number
  readonly pure: number
  readonly partial: number
  readonly ratio: number
}

function maxDiff(a: Rgb, b: Rgb): number {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]))
}

/** 区域（设备像素，含两端）里不近 `bg` 的像素里，不近 `fg` 的占多少。`tolBg` / `tolFg` 是三通道最大差。 */
export function regionPartialRatio(img: Pixels, x0: number, y0: number, x1: number, y1: number, bg: Rgb, fg: Rgb, tolBg = 10, tolFg = 14): RegionReading {
  let touched = 0
  let pure = 0
  for (let y = Math.floor(y0); y <= Math.ceil(y1); y++) {
    for (let x = Math.floor(x0); x <= Math.ceil(x1); x++) {
      const p = rgbAt(img, x, y)
      if (maxDiff(p, bg) <= tolBg) continue
      touched += 1
      if (maxDiff(p, fg) <= tolFg) pure += 1
    }
  }
  const partial = touched - pure
  return { touched, pure, partial, ratio: touched > 0 ? partial / touched : 0 }
}

/** 区域里出现最多的颜色（每通道量化到 4 级）——小图形所在的平底色。 */
export function modeColour(img: Pixels, x0: number, y0: number, x1: number, y1: number): Rgb {
  const counts = new Map<number, { n: number; rgb: Rgb }>()
  for (let y = Math.floor(y0); y <= Math.ceil(y1); y++) {
    for (let x = Math.floor(x0); x <= Math.ceil(x1); x++) {
      const p = rgbAt(img, x, y)
      const key = ((p[0] >> 2) << 16) | ((p[1] >> 2) << 8) | (p[2] >> 2)
      const e = counts.get(key)
      if (e) e.n += 1
      else counts.set(key, { n: 1, rgb: p })
    }
  }
  let best: { n: number; rgb: Rgb } = { n: 0, rgb: [0, 0, 0] }
  for (const e of counts.values()) if (e.n > best.n) best = e
  return best.rgb
}

/**
 * 两张截图（同一时刻、图层开 / 关）的差：差 ≥ `minDiff` 的像素是「这一层画的」，其中差不到最大差的 88% 的算部分覆盖（单色图形压在平底上时，满覆盖像素的差都等于最大差）。
 */
export function layerPartialRatio(on: Pixels, off: Pixels, x0: number, y0: number, x1: number, y1: number, minDiff = 10): RegionReading & { maxDiff: number } {
  let max = 0
  const diffs: number[] = []
  for (let y = Math.floor(y0); y <= Math.ceil(y1); y++) {
    for (let x = Math.floor(x0); x <= Math.ceil(x1); x++) {
      const d = maxDiff(rgbAt(on, x, y), rgbAt(off, x, y))
      if (d < minDiff) continue
      diffs.push(d)
      if (d > max) max = d
    }
  }
  let pure = 0
  for (const d of diffs) if (d >= max * 0.88) pure += 1
  const touched = diffs.length
  const partial = touched - pure
  return { touched, pure, partial, ratio: touched > 0 ? partial / touched : 0, maxDiff: max }
}

/** 边的位置的小数部分要落在 (lo, hi) 里，否则这个读数没有意义（边正好压在像素边界上，硬台阶与平滑的读数一样）。 */
export function fractionalPart(v: number): number {
  return v - Math.floor(v)
}
