// Argon 图集：tile 尺寸、版面、烘焙任务（19f-b，裁定 8 +「审 2a 后」第 1/2/4 条）——纯函数，不 import pixi / DOM，worker 里也能跑。
//
// 一张 RGBA8 **白色 premultiplied** 图集（R=G=B=A=coverage），运行期 sprite 用 `tint`（颜色）与 `alpha`（层 alpha × 时间包络）
// 染色，`normal` 部件走 Pixi 普通混合、`add` 部件走 `blendMode: 'add'`（19e `bakeGlowAlpha` + `BufferImageSource` 的同一套做法）。
//
// **tile 分辨率（裁定 8）**：每个 inner radius 的 tile 边长 = 该 radius 的各层在「CS0、1920×1080、DPR 2」下的最大显示直径，
// 向上取 16 的倍数。CS0 是物件最大的 CS（`csScaleNoFudge(0) = 0.85`），1920×1080 与 DPR 2 是支持的最大画布；更小的显示只做缩小
// 采样。**已知上限**：香蕉起始缩放最大 `0.6 + 1.6 = 2.2` 倍（`DrawableBanana.cs:52-53`），那一段 tile 被放大最多 2.2 倍，
// 边缘变软（`texelSize` 随之变成 ≤ 3.3 屏幕像素）；这与按「最大显示直径」定 tile 的裁定一致，不为香蕉再放大一档（会把图集
// 推到 200 MB 以上），在 2b 目视验收里留意。
//
// **mipmap 与 tile 间隙（「审 2a 后」第 2 条）**：图集开三线性 mipmap（`minFilter: 'linear'` + `mipmapFilter: 'linear'`，
// 资源按 `autoGenerateMipmaps` 生成，见 `argonAtlasTexture.ts`）。缩小是常态（盘上 0.5×、水滴层 0.7× / 0.49×、香蕉终值 0.6×），
// 双线性采样会混叠。缩小到 `1/2^L` 时，第 L 级的每个纹素覆盖 `2^L × 2^L` 个 0 级纹素——要让它不跨到邻 tile 的**本体**上，
// 两侧各需 `2^L` 个 0 级纹素的透明间隙（2a 的 1 像素只够 L=0）。本文件取 `ARGON_ATLAS_MIP_LEVELS = 4`（覆盖到 16× 缩小，
// 本仓所有 (CS, 画布, DPR) 组合的缩小比都 ≤ 16×，见下表），间隙因此是两侧各 16。
//
// | 场景 | tile 边长 | 显示直径 | 缩小比 |
// | --- | --- | --- | --- |
// | 果实 radius 0.5，CS0 / 1920×1080 / DPR2（定义点） | 544 | 538.6 | 1.0× |
// | 果实 radius 0.5，CS0 / 1280×720 / DPR1 | 544 | 269 | 2.0× |
// | 香蕉 radius 0.2，CS4 / 800×450 / DPR1 | 496 | 121 | 4.1× |
// | 果实 radius 0.5，CS7 / 1280×720 / DPR1（视觉循环的缩小场景） | 544 | 134.6 | 4.0× |
// | tinyDroplet 中层 radius 0.4，CS10 / 1000×1000 / DPR1 | 240 | 29.6 | 8.1× |
//
// **版面**：货架式打包，每个 tile 四周 `ARGON_ATLAS_GUTTER` 像素透明衬边；sprite 的 UV 取 tile 本体（不含衬边）。
// blob 的最外一圈纹素在实测的 16 个满尺寸 tile（radius 0.5 / 0.08 × 8 个形状）上恒为 0（`argonAtlas.test.mts`），衬边是防御性的。

import { bakeBlobRows, blobParams, type BlobParams } from './argonBlob.ts'
import { ARGON_BLOB_SEED_COUNT, ARGON_FLARE_LINE_FEATHER, ARGON_HALO_BORDER_THICKNESS, ARGON_HALO_DIAMETER, ARGON_HALO_GLOW_RADIUS, argonPieceParts } from './argonPieces.ts'
import { edgeGlowFactor } from './catchGlow.ts'
import { computeTransform } from './catchTransform.ts'
import { csScaleNoFudge } from './geometry.ts'

/** 定 tile 分辨率用的参照：CS0、1920×1080 画布、DPR 2。 */
export const ARGON_REF_CS = 0
export const ARGON_REF_CANVAS_WIDTH = 1920
export const ARGON_REF_CANVAS_HEIGHT = 1080
export const ARGON_REF_DPR = 2
export const ARGON_TILE_ROUND = 16
/** 图集边长上限（「审 2a 后」第 4 条：常见设备的下限是 4096）。 */
export const ARGON_ATLAS_MAX_SIZE = 4096
/** 用到的最高 mip 级（见文件头注释的表）。 */
export const ARGON_ATLAS_MIP_LEVELS = 4
/** tile 四周的透明间隙（0 级纹素）。`2^ARGON_ATLAS_MIP_LEVELS`：第 L 级的一个纹素不跨到邻 tile 本体上。 */
export const ARGON_ATLAS_GUTTER = 1 << ARGON_ATLAS_MIP_LEVELS

/** 参照条件下 1 个局部单位 = 多少设备像素：`computeTransform` 的画布缩放 × `csScaleNoFudge(0)` × DPR。 */
export function argonRefDevicePxPerLocal(): number {
  const t = computeTransform(ARGON_REF_CANVAS_WIDTH, ARGON_REF_CANVAS_HEIGHT)
  return t.scale * csScaleNoFudge(ARGON_REF_CS) * ARGON_REF_DPR
}

function roundUp(v: number, to: number): number {
  return Math.ceil(v / to) * to
}

/** 所有 Argon 部件里用到的 blob inner radius（去重、降序）。 */
export function argonBlobRadii(): readonly number[] {
  const set = new Set<number>()
  for (const kind of ['fruit', 'droplet', 'banana'] as const) for (const p of argonPieceParts(kind)) if (p.tile.kind === 'blob') set.add(p.tile.innerRadius)
  return [...set].sort((a, b) => b - a)
}

/** 该 inner radius 的 tile 边长（设备像素）。 */
export function argonBlobTilePx(innerRadius: number): number {
  let maxLocal = 0
  for (const kind of ['fruit', 'droplet', 'banana'] as const) for (const p of argonPieceParts(kind)) if (p.tile.kind === 'blob' && p.tile.innerRadius === innerRadius) maxLocal = Math.max(maxLocal, p.width, p.height)
  if (maxLocal === 0) throw new RangeError(`argonBlobTilePx: no part uses innerRadius ${innerRadius}`)
  return roundUp(maxLocal * argonRefDevicePxPerLocal(), ARGON_TILE_ROUND)
}

/** 支持 tile 的边长。 */
export const ARGON_DISC_TILE_PX = 128
export const ARGON_HALO_GLOW_TILE_PX = 192
export const ARGON_HALO_RING_TILE_PX = 256
export const ARGON_FLARE_LINE_TILE_W = 256
export const ARGON_FLARE_LINE_TILE_H = 12
/** `flareLine` tile 覆盖的纵向范围（局部单位，±）：线高 2（±1）外加 0.5 的羽化。 */
export { ARGON_FLARE_LINE_FEATHER }

export type ArgonTileKey = string
export function argonBlobTileKey(innerRadius: number, seedIndex: number): ArgonTileKey {
  return `blob:${innerRadius}:${seedIndex}`
}
export const ARGON_DISC_KEY: ArgonTileKey = 'disc'
export const ARGON_HALO_GLOW_KEY: ArgonTileKey = 'haloGlow'
export const ARGON_HALO_RING_KEY: ArgonTileKey = 'haloRing'
export const ARGON_FLARE_LINE_KEY: ArgonTileKey = 'flareLine'

export interface AtlasSlot {
  readonly key: ArgonTileKey
  readonly w: number
  readonly h: number
}

/** 全部 tile 槽位。`tileScale < 1` 只给单测用（缩小烘焙量）：blob / disc / halo 的边长乘它再向上取整。 */
export function argonAtlasSlots(tileScale = 1): AtlasSlot[] {
  const s = (v: number): number => (tileScale === 1 ? v : Math.max(8, Math.ceil(v * tileScale)))
  const slots: AtlasSlot[] = []
  for (const r of argonBlobRadii()) {
    const px = s(argonBlobTilePx(r))
    for (let k = 0; k < ARGON_BLOB_SEED_COUNT; k++) slots.push({ key: argonBlobTileKey(r, k), w: px, h: px })
  }
  slots.push({ key: ARGON_DISC_KEY, w: s(ARGON_DISC_TILE_PX), h: s(ARGON_DISC_TILE_PX) })
  slots.push({ key: ARGON_HALO_GLOW_KEY, w: s(ARGON_HALO_GLOW_TILE_PX), h: s(ARGON_HALO_GLOW_TILE_PX) })
  slots.push({ key: ARGON_HALO_RING_KEY, w: s(ARGON_HALO_RING_TILE_PX), h: s(ARGON_HALO_RING_TILE_PX) })
  slots.push({ key: ARGON_FLARE_LINE_KEY, w: s(ARGON_FLARE_LINE_TILE_W), h: ARGON_FLARE_LINE_TILE_H })
  return slots
}

export interface AtlasRect {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}
export interface AtlasLayout {
  readonly width: number
  readonly height: number
  readonly rects: ReadonlyMap<ArgonTileKey, AtlasRect>
}

/** 货架式打包：按高度降序（同高按 key），一行放不下换行；每个 tile 四周留 `gutter`。结果与输入顺序无关。 */
export function layoutAtlas(slots: readonly AtlasSlot[], maxWidth = ARGON_ATLAS_MAX_SIZE, gutter = ARGON_ATLAS_GUTTER): AtlasLayout {
  const sorted = [...slots].sort((a, b) => b.h - a.h || b.w - a.w || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  const rects = new Map<ArgonTileKey, AtlasRect>()
  let x = 0
  let y = 0
  let rowH = 0
  let width = 0
  for (const s of sorted) {
    const cellW = s.w + 2 * gutter
    const cellH = s.h + 2 * gutter
    if (cellW > maxWidth) throw new RangeError(`layoutAtlas: tile ${s.key} width ${cellW} exceeds the maximum width ${maxWidth}`)
    if (x + cellW > maxWidth) {
      x = 0
      y += rowH
      rowH = 0
    }
    rects.set(s.key, { x: x + gutter, y: y + gutter, w: s.w, h: s.h })
    x += cellW
    rowH = Math.max(rowH, cellH)
    width = Math.max(width, x)
  }
  return { width, height: y + rowH, rects }
}

export function atlasUv(layout: AtlasLayout, key: ArgonTileKey): { u0: number; v0: number; u1: number; v1: number } {
  const r = layout.rects.get(key)
  if (!r) throw new RangeError(`atlasUv: no tile ${key}`)
  return { u0: r.x / layout.width, v0: r.y / layout.height, u1: (r.x + r.w) / layout.width, v1: (r.y + r.h) / layout.height }
}

// ---------------------------------------------------------------------------------------------------------------
// 支持 tile 的 alpha 场

/** 白点：边长 `size` 的圆（`Circle`），纹素中心 1 像素羽化。 */
export function discCoverageAt(i: number, j: number, size: number): number {
  const R = size / 2
  return Math.min(1, Math.max(0, R - Math.hypot(i + 0.5 - R, j + 0.5 - R) + 0.5))
}

/** 香蕉光环的 Glow 部分在半径 `r`（局部单位）处的系数（0..1；`ARGON_HALO_GLOW_ALPHA` 在 sprite alpha 里乘）：
 *  `EdgeEffect` Glow（`Hollow=false`，R50，AlphaExponent 2；`Circle` 直径 153.6、圆角 76.8）——复用 19e 的 `edgeGlowFactor`。 */
export function haloGlowFactorAt(r: number): number {
  const half = ARGON_HALO_DIAMETER / 2
  return edgeGlowFactor(r, 0, ARGON_HALO_DIAMETER, ARGON_HALO_DIAMETER, half, ARGON_HALO_GLOW_RADIUS, 0)
}

/** 描边部分在半径 `r` 处的覆盖率（0..1；`ARGON_HALO_BORDER_ALPHA` 在 sprite alpha 里乘）：`BorderThickness 3` 画在圆内缘
 *  （`r ∈ [half-3, half]`），两侧边缘按一个纹素（`texelLocal` 局部单位）线性羽化。 */
export function haloRingCoverageAt(r: number, texelLocal: number): number {
  const half = ARGON_HALO_DIAMETER / 2
  return Math.min(1, Math.max(0, Math.min(r - (half - ARGON_HALO_BORDER_THICKNESS), half - r) / texelLocal + 0.5))
}

/** `flareLine` tile 在 (u, vLocal) 处的 alpha：`u ∈ [0,1]` 从盒心向外，横向 `0.8 × (1 - u)`（官方左右渐变线，镜像）；
 *  `vLocal` 是距线中心的局部单位距离，`|v| ≤ 1` 满值，`1 → 1.5` 线性羽化到 0（近似轴对齐矩形的边缘抗锯齿；
 *  右半 `Circle` 圆角半径 1 的端帽是亚像素量级，不单独建模）。 */
export function flareLineAlphaAt(u: number, vLocal: number): number {
  const feather = Math.min(1, Math.max(0, (1 + ARGON_FLARE_LINE_FEATHER - Math.abs(vLocal)) / ARGON_FLARE_LINE_FEATHER))
  return 0.8 * (1 - u) * feather
}

// ---------------------------------------------------------------------------------------------------------------
// 烘焙任务

export type ArgonBakeJob =
  | { readonly key: ArgonTileKey; readonly rect: AtlasRect; readonly kind: 'blob'; readonly params: BlobParams }
  | { readonly key: ArgonTileKey; readonly rect: AtlasRect; readonly kind: 'disc' }
  | { readonly key: ArgonTileKey; readonly rect: AtlasRect; readonly kind: 'haloGlow' }
  | { readonly key: ArgonTileKey; readonly rect: AtlasRect; readonly kind: 'haloRing' }
  | { readonly key: ArgonTileKey; readonly rect: AtlasRect; readonly kind: 'flareLine' }

/** 与 `layout` 一一对应的烘焙任务（顺序 = 槽位生成顺序：blob 按 radius 降序、seed 升序，再是支持 tile）。 */
export function argonBakeJobs(layout: AtlasLayout, tileScale = 1): ArgonBakeJob[] {
  const jobs: ArgonBakeJob[] = []
  for (const slot of argonAtlasSlots(tileScale)) {
    const rect = layout.rects.get(slot.key)
    if (!rect) throw new RangeError(`argonBakeJobs: the layout has no ${slot.key}`)
    if (slot.key === ARGON_DISC_KEY) jobs.push({ key: slot.key, rect, kind: 'disc' })
    else if (slot.key === ARGON_HALO_GLOW_KEY) jobs.push({ key: slot.key, rect, kind: 'haloGlow' })
    else if (slot.key === ARGON_HALO_RING_KEY) jobs.push({ key: slot.key, rect, kind: 'haloRing' })
    else if (slot.key === ARGON_FLARE_LINE_KEY) jobs.push({ key: slot.key, rect, kind: 'flareLine' })
    else {
      const [, r, k] = slot.key.split(':')
      jobs.push({ key: slot.key, rect, kind: 'blob', params: blobParams(Number(r), Number(k)) })
    }
  }
  return jobs
}

/** 烘一个任务的 `[rowFrom, rowTo)` 行（任意切分与一次烘完逐字节相同）。`out` 是整张图集的 RGBA8，每行 `atlasWidth` 像素。 */
export function runArgonBakeJob(out: Uint8Array | Uint8ClampedArray, atlasWidth: number, job: ArgonBakeJob, rowFrom = 0, rowTo = job.rect.h): void {
  const { x, y, w, h } = job.rect
  if (job.kind === 'blob') {
    // blob tile 恒为正方形
    bakeBlobRows(out, atlasWidth, x, y, w, job.params, rowFrom, rowTo)
    return
  }
  for (let j = rowFrom; j < rowTo; j++) {
    let o = ((y + j) * atlasWidth + x) * 4
    for (let i = 0; i < w; i++, o += 4) {
      let c: number
      if (job.kind === 'disc') c = discCoverageAt(i, j, w)
      else if (job.kind === 'haloGlow' || job.kind === 'haloRing') {
        // glow tile 覆盖 [-ext, ext]²（ext = 光环半径 + 光晕半径）；ring tile 覆盖 [-half, half]²（描边在圆内）
        const ext = job.kind === 'haloGlow' ? ARGON_HALO_DIAMETER / 2 + ARGON_HALO_GLOW_RADIUS : ARGON_HALO_DIAMETER / 2
        const texelLocal = (2 * ext) / w
        const px = -ext + (i + 0.5) * texelLocal
        const py = -ext + (j + 0.5) * texelLocal
        const r = Math.hypot(px, py)
        c = job.kind === 'haloGlow' ? haloGlowFactorAt(r) : haloRingCoverageAt(r, texelLocal)
      } else {
        const u = (i + 0.5) / w
        const v = -(1 + ARGON_FLARE_LINE_FEATHER) + ((j + 0.5) / h) * 2 * (1 + ARGON_FLARE_LINE_FEATHER)
        c = flareLineAlphaAt(u, v)
      }
      const a = Math.round(255 * c)
      out[o] = out[o + 1] = out[o + 2] = out[o + 3] = a
    }
  }
}

/** 同步烘整张图集（测量与单测用；运行期按 `argonBakeJobs` + `runArgonBakeJob` 切到 worker 或分帧，见 `argonAtlasBake.ts`）。 */
export function bakeArgonAtlas(tileScale = 1): { layout: AtlasLayout; data: Uint8Array } {
  const layout = argonAtlasLayout(tileScale)
  const data = new Uint8Array(layout.width * layout.height * 4)
  for (const job of argonBakeJobs(layout, tileScale)) runArgonBakeJob(data, layout.width, job)
  return { layout, data }
}

/** 整张图集的版面；超过 `ARGON_ATLAS_MAX_SIZE` 直接抛错（「审 2a 后」第 4 条，单测另钉）。`tileScale < 1` 只给单测用。 */
export function argonAtlasLayout(tileScale = 1): AtlasLayout {
  const layout = layoutAtlas(argonAtlasSlots(tileScale))
  if (layout.width > ARGON_ATLAS_MAX_SIZE || layout.height > ARGON_ATLAS_MAX_SIZE) {
    throw new RangeError(`argonAtlasLayout: atlas ${layout.width}x${layout.height} exceeds ${ARGON_ATLAS_MAX_SIZE}`)
  }
  return layout
}
