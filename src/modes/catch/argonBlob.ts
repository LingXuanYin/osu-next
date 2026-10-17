// `CircularBlob` 的 alpha 场与 CPU 烘焙（19f-b，裁定 8/9）——纯函数，不 import pixi / DOM，worker 里也能跑。
//
// 出处（MIT，`THIRD-PARTY-NOTICES.md` 已列 framework；先例：36c 的 `sh_Blur.fs`、12 号票的 `PathApproximator`）：
//   仓库 ppy/osu-framework，tag `pinned-framework-2026.629.0`
//   - `osu.Framework/Resources/Shaders/sh_CircularBlobUtils.h`
//       `:12-15` `random`（`fract(sin(dot(st, (12.9898, 78.233))) * 43758.5453123)`）
//       `:17-30` `noise`（四角取值、`u = f*f*(3-2f)` 的双线性值噪声）
//       `:32-64` `blobAlphaAt`（沿圆周取 `ceil(5*complexity)` 个点、取到像素的最短距离、`smoothstep(texel, 0, d - pathRadius)`）
//   - `osu.Framework/Resources/Shaders/sh_CircularBlob.fs:28-37`：`pixelPos = v_TexCoord / resolution`（纹理空间 [0,1]²）
//   - `osu.Framework/Graphics/UserInterface/CircularBlob.cs`
//       `:26` 默认 `InnerRadius = 0.2`、`:46` `Amplitude = 0.3`、`:61` `Frequency = 1.5`
//       `:116-117` `noisePosition = (rand.NextDouble() * 1000, rand.NextDouble() * 1000)`（.NET `Random(seed)`，本仓不移植，
//                 见下面 `blobNoisePosition`）
//       `:122` `texelSize = 1.5f / ScreenSpaceDrawQuad.Size.X`（屏幕像素）
//
// **本仓的做法（A2，phase 1 §3）**：官方是逐像素着色器；Pixi 里没有等价的 per-sprite uniform 批处理，所以把有限个形状
// 在 CPU 烘进一张白色、premultiplied 的图集，运行期只剩 sprite（染色 + 加法混合）。形状集合是有限的（每个 inner radius 8 个
// seed，`argonAtlas.ts`），官方每个物件的 `RNG.Next()` 种子本来就不可复现，所以「物件 → 8 选 1」由 `RandomSeed` 经
// `statelessRng` 确定性派生（`argonPieces.ts`），不丢任何官方可观察的东西。
//
// **口径**：JS float64 复算，不是 GLSL float32 位对位——`random` 里 `sin(...)·43758` 对精度极敏感，同一个 `noisePosition`
// 在 GPU 上会得到另一种（统计上相同的）形状；这里只移植公式，不移植像素。形状在 `[0,1]²` 里，纹素中心采样，`y` 向下。
// `texelSize = 1.5 / tilePx`（tile 的显示尺寸恰为 tile 像素时与官方的 1.5 屏幕像素一致；显示得更小时边缘比官方略锐，
// 经缩小滤波后差异在亚像素内）。

import { nextSingle } from './statelessRng.ts'

const HALF_PI = 1.57079632679
const TWO_PI = 6.28318530718

/** `CircularBlob.cs:61` / `:46`（本仓所有 Argon 层都用默认值）。 */
export const BLOB_FREQUENCY = 1.5
export const BLOB_AMPLITUDE = 0.3
/** `CircularBlob.cs:122` 的 `1.5f`（屏幕像素）。 */
export const BLOB_TEXEL_PX = 1.5
/** `CircularBlob.cs:117` 的 `* 1000`。 */
export const BLOB_NOISE_RANGE = 1000

export interface BlobParams {
  readonly innerRadius: number
  readonly frequency: number
  readonly amplitude: number
  readonly noiseX: number
  readonly noiseY: number
}

/** 本仓的 `noisePosition`：第 `seedIndex` 个形状的噪声平面偏移，`statelessRng` 派生，series 40/41 只给这里用。 */
export function blobNoisePosition(seedIndex: number): { x: number; y: number } {
  return { x: nextSingle(seedIndex, 40) * BLOB_NOISE_RANGE, y: nextSingle(seedIndex, 41) * BLOB_NOISE_RANGE }
}

export function blobParams(innerRadius: number, seedIndex: number): BlobParams {
  const n = blobNoisePosition(seedIndex)
  return { innerRadius, frequency: BLOB_FREQUENCY, amplitude: BLOB_AMPLITUDE, noiseX: n.x, noiseY: n.y }
}

/** `sh_CircularBlobUtils.h:12-15`。 */
function random(x: number, y: number): number {
  const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453123
  return v - Math.floor(v)
}

/** `sh_CircularBlobUtils.h:17-30`。 */
function noise(x: number, y: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const a = random(ix, iy)
  const b = random(ix + 1, iy)
  const c = random(ix, iy + 1)
  const d = random(ix + 1, iy + 1)
  const ux = fx * fx * (3 - 2 * fx)
  const uy = fy * fy * (3 - 2 * fy)
  return a + (b - a) * ux + (c - a) * uy * (1 - ux) + (d - b) * ux * uy
}

/** GLSL `smoothstep(e0, e1, x)`（`e0 > e1` 时同式：着色器依赖这一点）。 */
function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

/** 路径半宽 `innerRadius * 0.25`（`sh_CircularBlobUtils.h:44`）。 */
export function blobPathRadius(innerRadius: number): number {
  return innerRadius * 0.25
}

/** `sh_CircularBlobUtils.h:32-64` 的逐行直译：纹理空间 (px, py) ∈ [0,1]² 处的 alpha。
 *  慢（每次 ~40 次 sin），只给单点查询与测试对拍用；烘焙走 `bakeBlobRows`。 */
export function blobAlphaAt(px: number, py: number, texelSize: number, p: BlobParams): number {
  let pixelAngle = Math.atan2(0.5 - py, 0.5 - px) - HALF_PI
  if (pixelAngle < 0) pixelAngle += TWO_PI
  const complexity = (p.frequency + p.amplitude) * 0.5 + 1
  const pointCount = Math.ceil(5 * complexity)
  const searchRange = 0.1 * complexity
  const pathRadius = blobPathRadius(p.innerRadius)
  let shortest = 1
  const startAngle = pixelAngle - searchRange * 0.5
  for (let i = 0; i < pointCount; i++) {
    const angle = startAngle + (searchRange * i) / pointCount
    const csx = Math.cos(angle - HALF_PI)
    const csy = Math.sin(angle - HALF_PI)
    const n = noise(p.noiseX + csx * p.frequency, p.noiseY + csy * p.frequency)
    const r = 0.5 - pathRadius - texelSize - n * 0.5 * p.amplitude
    const dx = px - (0.5 + csx * r)
    const dy = py - (0.5 + csy * r)
    shortest = Math.min(shortest, Math.hypot(dx, dy))
  }
  return smoothstep(texelSize, 0, shortest - pathRadius)
}

/** alpha 恒为 0 的半径带（`r = |pixelPos - 0.5|`）：`r >= outer` 或 `r <= inner` 时 `blobAlphaAt` 恰为 0。
 *  证明：采样点半径 `ρ ∈ [0.5 - pathR - texel - amp/2, 0.5 - pathR - texel]`（`noise ∈ [0,1)`），像素到任一采样点的距离
 *  `>= |r - ρ|`；alpha > 0 需要 `d - pathR < texel`。⇒ `r < 0.5`，且 `r > 0.5 - 2 pathR - 2 texel - amp/2`。 */
export function blobZeroBand(innerRadius: number, amplitude: number, texelSize: number): { inner: number; outer: number } {
  const pathR = blobPathRadius(innerRadius)
  return { inner: 0.5 - 2 * pathR - 2 * texelSize - 0.5 * amplitude, outer: 0.5 }
}

/** 预先算好的单个形状的烘焙上下文（与 tile 像素数无关的部分）。 */
interface BlobBakeContext {
  readonly pointCount: number
  readonly searchRange: number
  readonly step: number
  readonly cosStep: number
  readonly sinStep: number
  readonly pathR: number
  readonly lattice: Float64Array
  readonly latticeSize: number
  readonly latticeX0: number
  readonly latticeY0: number
}

function makeContext(p: BlobParams): BlobBakeContext {
  const complexity = (p.frequency + p.amplitude) * 0.5 + 1
  const pointCount = Math.ceil(5 * complexity)
  const searchRange = 0.1 * complexity
  const step = searchRange / pointCount
  // `noisePosition + cs * frequency` 的 x、y 都落在 [n - f, n + f]；`noise` 取 floor 与 floor+1 两个整数格。
  const latticeX0 = Math.floor(p.noiseX - p.frequency)
  const latticeY0 = Math.floor(p.noiseY - p.frequency)
  const latticeSize = Math.floor(p.noiseX + p.frequency) - latticeX0 + 3
  const lattice = new Float64Array(latticeSize * latticeSize)
  for (let j = 0; j < latticeSize; j++) for (let i = 0; i < latticeSize; i++) lattice[j * latticeSize + i] = random(latticeX0 + i, latticeY0 + j)
  return { pointCount, searchRange, step, cosStep: Math.cos(step), sinStep: Math.sin(step), pathR: blobPathRadius(p.innerRadius), lattice, latticeSize, latticeX0, latticeY0 }
}

/** 把形状烘进 `out`（RGBA8，**白色 premultiplied**：R=G=B=A=round(255·alpha)）的 `[originX, originX+tilePx) ×
 *  [originY + rowFrom, originY + rowTo)` 区域。`out` 每行 `outWidthPx` 像素。`rowFrom/rowTo` 让调用方分帧或分 worker：
 *  任意切分的结果与一次烘完逐字节相同（每个纹素只依赖自己的坐标）。
 *
 *  与 `blobAlphaAt` 数学等价（`argonBlob.test.mts` 用独立复算对拍），提速手段：①`random` 的整数格表预先算好；
 *  ②10 个采样点的方向用旋转递推（`cs(i+1) = R(step)·cs(i)`）代替每点 cos/sin；③`blobZeroBand` 之外直接写 0；
 *  ④距离比较用平方，最后只开一次根。 */
export function bakeBlobRows(out: Uint8Array | Uint8ClampedArray, outWidthPx: number, originX: number, originY: number, tilePx: number, p: BlobParams, rowFrom = 0, rowTo = tilePx): void {
  const ctx = makeContext(p)
  const texel = BLOB_TEXEL_PX / tilePx
  const band = blobZeroBand(p.innerRadius, p.amplitude, texel)
  const outer2 = band.outer * band.outer
  const inner2 = band.inner > 0 ? band.inner * band.inner : -1
  const { pointCount, searchRange, cosStep, sinStep, pathR, lattice, latticeSize, latticeX0, latticeY0 } = ctx
  const f = p.frequency
  const halfAmp = 0.5 * p.amplitude
  const rBase = 0.5 - pathR - texel
  for (let j = rowFrom; j < rowTo; j++) {
    const py = (j + 0.5) / tilePx
    let o = ((originY + j) * outWidthPx + originX) * 4
    for (let i = 0; i < tilePx; i++, o += 4) {
      const px = (i + 0.5) / tilePx
      const rx = px - 0.5
      const ry = py - 0.5
      const r2 = rx * rx + ry * ry
      if (r2 >= outer2 || r2 <= inner2) {
        out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0
        continue
      }
      let pixelAngle = Math.atan2(-ry, -rx) - HALF_PI
      if (pixelAngle < 0) pixelAngle += TWO_PI
      const startAngle = pixelAngle - searchRange * 0.5 - HALF_PI
      let cx = Math.cos(startAngle)
      let cy = Math.sin(startAngle)
      let best2 = 1
      for (let k = 0; k < pointCount; k++) {
        // 值噪声（`sh_CircularBlobUtils.h:17-30`）
        const sx = p.noiseX + cx * f
        const sy = p.noiseY + cy * f
        const fx0 = Math.floor(sx)
        const fy0 = Math.floor(sy)
        const tx = sx - fx0
        const ty = sy - fy0
        const li = (fy0 - latticeY0) * latticeSize + (fx0 - latticeX0)
        const a = lattice[li]
        const b = lattice[li + 1]
        const c = lattice[li + latticeSize]
        const d = lattice[li + latticeSize + 1]
        const ux = tx * tx * (3 - 2 * tx)
        const uy = ty * ty * (3 - 2 * ty)
        const n = a + (b - a) * ux + (c - a) * uy * (1 - ux) + (d - b) * ux * uy
        const rad = rBase - n * halfAmp
        const dx = rx - cx * rad
        const dy = ry - cy * rad
        const d2 = dx * dx + dy * dy
        if (d2 < best2) best2 = d2
        const ncx = cx * cosStep - cy * sinStep
        cy = cy * cosStep + cx * sinStep
        cx = ncx
      }
      const t = Math.min(1, Math.max(0, (Math.sqrt(best2) - pathR - texel) / -texel))
      const v = Math.round(255 * (t * t * (3 - 2 * t)))
      out[o] = out[o + 1] = out[o + 2] = out[o + 3] = v
    }
  }
}
