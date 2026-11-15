// 19f-b：Argon 果实 / 水滴 / 香蕉与外层变换——测试侧的独立模型（只从官方源码的常量与公式写出；不 import 渲染器、`argonPieces.ts`、
// `catchOuterTransform.ts`）。唯一的产品依赖：
//   - `statelessRng.nextSingle / nextInt`：官方 `StatelessRNG` 的逐字移植，自带与独立 Python 实现交叉的黄金向量（`statelessRng.test.mts`）；
//   - `argonBlob.blobAlphaAt / blobParams`：像素预测里当「着色器的逐行直译」用，烘焙用的快速路径与它的逐纹素一致性、以及它与另一份独立复算
//     的一致性，都在 `argonBlob.test.mts` 里钉过（138240 个纹素逐字节相同）；
//   - `argonAtlas.argonBlobTilePx`：tile 的像素边长（决定 `texelSize = 1.5 / tilePx`）；
//   - `skin/colours.comboColourAt`：默认皮肤的连击色表（夹具数据：物件「应该是什么颜色」）。
//
// 官方出处（pinned-b11b274d，`osu.Game.Rulesets.Catch/`）：
//   ArgonFruitPiece.cs:33-100、ArgonDropletPiece.cs:31-86、ArgonBananaPiece.cs:40-122、CatchHitObjectPiece.cs:41-45、
//   DrawableFruit.cs:35、DrawableDroplet.cs:38,47-48、DrawableBanana.cs:52-76、DrawableTinyDroplet.cs:8、CaughtObject.cs:61。
//   下落模型（19h-a）：DrawableCatchRuleset.cs:32,44（T）、CatchHitObject.cs:153,194-206（P）、ScrollingHitObjectContainer.cs:208-242 与
//   ConstantScrollAlgorithm.cs:8-12,21-25（L 与位置）、DrawableScrollingRuleset.cs:37-47,60-64（T 夹值）。

import { blobAlphaAt, blobParams } from '../../src/modes/catch/argonBlob.ts'
import { argonBlobTilePx } from '../../src/modes/catch/argonAtlas.ts'
import { nextInt, nextSingle } from '../../src/modes/catch/statelessRng.ts'
import { comboColourAt } from '../../src/skin/colours.ts'

export type Kind = 'fruit' | 'droplet' | 'tinyDroplet' | 'banana'

/** `csScaleNoFudge(CS) = (1 − 0.7·(CS − 5)/5) / 2`（`CatchHitObject.cs:155`，`LegacyRulesetExtensions.CalculateScaleFromCircleSize`）。 */
export const csScale = (cs: number): number => (1 - (0.7 * (cs - 5)) / 5) / 2

export const DEG = Math.PI / 180

/** 官方 `Banana.cs:38-46` 的三色。 */
export const BANANA_PALETTE = [0xfff000, 0xffc000, 0xd6dd1c] as const
export const bananaColour = (timeMs: number): number => BANANA_PALETTE[nextInt(3, Math.trunc(timeMs))]!

export const rgb = (c: number): [number, number, number] => [(c >> 16) & 255, (c >> 8) & 255, c & 255]

/** 物件的 AccentColour：香蕉固定三色，其余连击色（默认皮肤的连击色表）。`colourIndex` 是内置层的连击色序号：48g 起 catch 是 `indexInBeatmap + 1`（`PalpableCatchHitObject.cs:51`）。 */
export function accentOf(kind: Kind, colourIndex: number, timeMs: number): number {
  if (kind === 'banana') return bananaColour(timeMs)
  const c = comboColourAt(colourIndex - 1) // 39e：官方连击序号从 1 起，`DefaultSkin.getComboColour` 取表时减 1
  return (c.r << 16) | (c.g << 8) | c.b
}

// ---------------------------------------------------------------------------
// 部件表（官方构成）
// ---------------------------------------------------------------------------

export interface PartRow {
  id: string
  blend: 'normal' | 'add'
  /** `accent` = AccentColour；`white`；`hyper` = (255, 0, 0)。 */
  tint: 'accent' | 'white' | 'hyper'
  /** 局部单位（物件 128 盒子的 1/128），已含容器缩放（水滴的 0.7）。 */
  size: [number, number]
  alpha: number
  /** tile 的 key 前缀（blob 是 `blob:<innerRadius>:`，其余是 tile 名）。 */
  tile: string
  hyperOnly?: boolean
  flare?: boolean
}

const CENTRE: PartRow = { id: 'centre', blend: 'normal', tint: 'white', size: [20, 20], alpha: 1, tile: 'disc' }

export const FRUIT_PARTS: PartRow[] = [
  CENTRE,
  { id: 'large', blend: 'add', tint: 'accent', size: [140.8, 140.8], alpha: 0.15, tile: 'blob:0.5:' },
  { id: 'mid', blend: 'add', tint: 'accent', size: [128, 128], alpha: 0.5, tile: 'blob:0.2:' },
  { id: 'small', blend: 'add', tint: 'accent', size: [128, 128], alpha: 1, tile: 'blob:0.05:' },
  { id: 'hyper', blend: 'add', tint: 'hyper', size: [147.2, 147.2], alpha: 1, tile: 'blob:0.08:', hyperOnly: true },
]

export const DROPLET_PARTS: PartRow[] = [
  CENTRE,
  { id: 'large', blend: 'add', tint: 'accent', size: [89.6, 89.6], alpha: 0.15, tile: 'blob:0.5:' },
  { id: 'mid', blend: 'add', tint: 'accent', size: [62.72, 62.72], alpha: 0.5, tile: 'blob:0.4:' },
  { id: 'hyper', blend: 'add', tint: 'hyper', size: [89.6, 89.6], alpha: 1, tile: 'blob:0.5:', hyperOnly: true },
]

export const BANANA_FLARE_PARTS: PartRow[] = [
  { id: 'flare-ellipse', blend: 'add', tint: 'white', size: [200, 8], alpha: 0.4, tile: 'disc', flare: true },
  // 精灵高度 = tile 的纵向覆盖范围 2 × (线高 2 / 2 + 羽化 0.5) = 3（线本体厚 2 由像素测量证明，见 19f-argon-pixels.spec.ts）
  { id: 'flare-line-left', blend: 'add', tint: 'white', size: [204.8, 3], alpha: 1, tile: 'flareLine', flare: true },
  { id: 'flare-line-right', blend: 'add', tint: 'white', size: [204.8, 3], alpha: 1, tile: 'flareLine', flare: true },
  { id: 'halo-glow', blend: 'add', tint: 'white', size: [253.6, 253.6], alpha: 0.1, tile: 'haloGlow', flare: true },
  { id: 'halo-ring', blend: 'normal', tint: 'white', size: [153.6, 153.6], alpha: 0.1, tile: 'haloRing', flare: true },
]

export function partsOf(kind: Kind): PartRow[] {
  if (kind === 'fruit') return FRUIT_PARTS
  if (kind === 'droplet' || kind === 'tinyDroplet') return DROPLET_PARTS
  return [...FRUIT_PARTS, ...BANANA_FLARE_PARTS]
}

/** `ScaleFactor`（`DrawableTinyDroplet.cs:8`）。 */
export const scaleFactor = (kind: Kind): number => (kind === 'tinyDroplet' ? 0.5 : 1)

// ---------------------------------------------------------------------------
// 下落模型（19h-a）：AR → T / P / L，位置，存活起点。独立于产品 `catchFall.ts`（不 import），只从官方公式写出。
// ---------------------------------------------------------------------------

export interface FallParams {
  /** T = `TimeRange`：不取整，夹 [50, 20000]。位置的时间尺度。 */
  readonly T: number
  /** P = `TimePreempt`：`(int)` 截断。香蕉缩放旋转、水滴自旋的进度原点是 `S − P`。 */
  readonly P: number
  /** L = T + 100·T/440：存活起点是 `S − L`；香蕉光晕的在屏时长。 */
  readonly L: number
}

/** `DifficultyRange(AR, 1800, 1200, 450)`（`IBeatmapDifficultyInfo.cs:57-65`）；AR 先 float32（官方字段是 C# `float`）。 */
export function fallParamsOfAr(approachRate: number): FallParams {
  const ar = Math.fround(approachRate)
  const raw = ar > 5 ? 1200 + (450 - 1200) * ((ar - 5) / 5) : ar < 5 ? 1200 + (1200 - 1800) * ((ar - 5) / 5) : 1200
  const T = Math.min(20000, Math.max(50, raw))
  return { T, P: Math.trunc(raw), L: T + (100 * T) / 440 }
}

/** 19f 的夹具全是 AR 9（T = P = 600，L = 736.364）。 */
export const FIXTURE_AR9: FallParams = fallParamsOfAr(9)

/** 物件中心的 playfield Y：`340 − 440·(S − t)/T`，纯线性、不钳位（`ConstantScrollAlgorithm.cs:21-22`，19h 裁定 2）。 */
export const fallY = (timeMs: number, trackTimeMs: number, timeRangeMs: number): number => 340 - (440 * (timeMs - trackTimeMs)) / timeRangeMs

/** 存活起点 `S − L`。 */
export const lifetimeStart = (timeMs: number, lifetimeLeadMs: number): number => timeMs - lifetimeLeadMs

// ---------------------------------------------------------------------------
// 时间函数
// ---------------------------------------------------------------------------

export const outQuint = (x: number): number => 1 - (1 - x) ** 5

/** `ArgonBananaPiece.cs:112-120`：`Interpolation.ValueAt(t, 1, 0, start + 0.3·d, start + 0.8·d, OutQuint)`，夹到 [0, 1]。
 *  d = `StartTime − DisplayStartTime` = 存活起点到物件时刻的间隔 = L（`DrawablePalpableCatchHitObject.cs:20`），没有默认值、不钳位。 */
export function bananaFlareWindow(objectTimeMs: number, trackTimeMs: number, lifetimeLeadMs: number): number {
  const duration = lifetimeLeadMs
  const start = objectTimeMs - duration
  const t1 = start + 0.3 * duration
  const t2 = start + 0.8 * duration
  const cur = trackTimeMs - t1
  if (cur === 0) return 1
  const v = 1 + outQuint(cur / (t2 - t1)) * (0 - 1)
  return Math.min(1, Math.max(0, v))
}

/** 外层变换（度 / 缩放倍数）。`isHit`：该物件已被命中（香蕉进度封顶 1）。
 *  进度原点是 `S − P`（`DrawableBanana.cs:68`、`DrawableDroplet.cs:47` 的 `StartTime − InitialLifetimeOffset`，`DrawableCatchHitObject.cs:23`
 *  `InitialLifetimeOffset => HitObject.TimePreempt`），分母 P（水滴 P + 2000）——**不是**存活起点 `S − L`。
 *  `timePreemptMs` 必填、没有默认值（19h 裁定 1 的理由同样适用于测试 oracle：默认值就是后门）；19f 的夹具全是 AR 9，传 `FIXTURE_AR9.P`。 */
export function outerModel(kind: Kind, timeMs: number, trackTimeMs: number, isHit: boolean, timePreemptMs: number): { rotationDeg: number; scale: number } {
  const seed = Math.trunc(timeMs)
  const alive = timeMs - timePreemptMs
  const fall = timePreemptMs
  if (kind === 'fruit') return { rotationDeg: (nextSingle(seed, 1) - 0.5) * 40, scale: 1 }
  if (kind === 'droplet' || kind === 'tinyDroplet') {
    const start = nextSingle(seed, 1) * 20
    return { rotationDeg: start + 720 * ((trackTimeMs - alive) / (fall + 2000)), scale: 1 }
  }
  let p = (trackTimeMs - alive) / fall
  if (isHit) p = Math.min(1, p)
  const s0 = 0.6 + 1.6 * nextSingle(seed, 3)
  const a0 = 180 * (nextSingle(seed, 1) * 2 - 1)
  const a1 = 180 * (nextSingle(seed, 2) * 2 - 1)
  return { rotationDeg: a0 + (a1 - a0) * p, scale: s0 + (0.6 - s0) * p }
}

// ---------------------------------------------------------------------------
// 像素预测
// ---------------------------------------------------------------------------

export interface BlobSample {
  /** 设备像素坐标（clip 内）。 */
  i: number
  j: number
  /** 各通道的预测增量（加法层之和 × 容器 alpha，未夹）。 */
  delta: [number, number, number]
}

export interface BlobLayerState {
  /** tile 标签 `blob:<radius>:<seed>`。 */
  tile: string
  /** 精灵在其父节点局部坐标里的边长（谱面单位，读自钩子）。 */
  width: number
  /** 精灵自身旋转（弧度，读自钩子）。 */
  rotation: number
  /** 部件 alpha（读自钩子）。 */
  alpha: number
  tint: number
}

/** 在图集 tile 坐标里算该页面点的覆盖率（着色器直译）。`dx, dy` = 相对物件中心的页面 px；`pageScale` = 页面 px / 谱面单位；
 *  `thetaRad` = 屏幕上的总旋转（scaler + 精灵自身）。 */
export function blobCoverage(layer: BlobLayerState, dx: number, dy: number, pageScale: number, thetaRad: number): number {
  const m = /^blob:([0-9.]+):(\d+)$/.exec(layer.tile)
  if (!m) throw new Error(`不是 blob tile：${layer.tile}`)
  const radius = Number(m[1])
  const seedIndex = Number(m[2])
  const c = Math.cos(thetaRad)
  const s = Math.sin(thetaRad)
  const qx = dx * c + dy * s
  const qy = -dx * s + dy * c
  const w = layer.width * pageScale
  const u = 0.5 + qx / w
  const v = 0.5 + qy / w
  if (u < 0 || u > 1 || v < 0 || v > 1) return 0
  return blobAlphaAt(u, v, 1.5 / argonBlobTilePx(radius), blobParams(radius, seedIndex))
}

/** 选「正期望」采样像素：三层 blob 在该点及其邻域（`offsets` 或间隔 `nbhd` 设备 px 的 3×3）里，每层的覆盖率处处与中心点相同，且是 0 或 1（高原或空白，
 *  不在边缘渐变上——mip 滤波与亚像素位置都不会改变它），且预测增量至少 `minDelta`（有东西可量）。 */
export function pickPlateauSamples(args: {
  layers: BlobLayerState[]
  centreX: number
  centreY: number
  /** 页面 px / 谱面单位（`transform.scale × scalerScale × …` 已含，只剩谱面单位 → 页面）。 */
  pageScale: number
  scalerRotationRad: number
  containerAlpha: number
  clip: { x: number; y: number; width: number; height: number }
  dpr: number
  /** 中心白点半径（页面 px，+ 余量）内不取样。 */
  excludeRadiusPx: number
  minDelta: number
  nbhd?: number
  /** 显式给一组邻域偏移（设备 px）；不给时用半径 `nbhd` 的 3×3（含中心）。 */
  offsets?: readonly (readonly [number, number])[]
  stride?: number
  max?: number
  /** 'positive'（默认）= 预测增量非零的高原点；'zero' = 预测增量为零、且落在 `zeroRadiusPx` 以内的空白点（形状被画胖会在这里露馅）。 */
  want?: 'positive' | 'zero'
  zeroRadiusPx?: number
}): BlobSample[] {
  const { layers, pageScale, scalerRotationRad, containerAlpha, clip, dpr } = args
  const nbhd = args.nbhd ?? 2
  const stride = args.stride ?? 3
  const out: BlobSample[] = []
  const W = Math.round(clip.width * dpr)
  const H = Math.round(clip.height * dpr)
  const offsets: [number, number][] = args.offsets ? args.offsets.map((o) => [o[0], o[1]] as [number, number]) : [[0, 0]]
  if (!args.offsets) for (const a of [-nbhd, 0, nbhd]) for (const b of [-nbhd, 0, nbhd]) if (a !== 0 || b !== 0) offsets.push([a, b])
  for (let j = 0; j < H; j += stride) {
    for (let i = 0; i < W; i += stride) {
      const xCss = clip.x + (i + 0.5) / dpr
      const yCss = clip.y + (j + 0.5) / dpr
      const dx = xCss - args.centreX
      const dy = yCss - args.centreY
      if (Math.hypot(dx, dy) <= args.excludeRadiusPx) continue
      let ok = true
      let delta: [number, number, number] = [0, 0, 0]
      for (const layer of layers) {
        const theta = scalerRotationRad + layer.rotation
        let centreCov = 0
        for (let k = 0; k < offsets.length && ok; k++) {
          const [ox, oy] = offsets[k]!
          const cov = blobCoverage(layer, dx + ox / dpr, dy + oy / dpr, pageScale, theta)
          if (k === 0) centreCov = cov
          // 高原 = 邻域里每个偏移的覆盖率都与中心点相同（且是 0 或 1）；只检查「每个偏移各自是 0 或 1」会放过恰好落在细环两侧的点（首版的缺陷）。
          if (!(cov >= 0.995 || cov <= 0.005) || Math.abs(cov - centreCov) > 0.005) ok = false
        }
        if (!ok) break
        const [r, g, b] = rgb(layer.tint)
        delta = [delta[0] + layer.alpha * r * centreCov * containerAlpha, delta[1] + layer.alpha * g * centreCov * containerAlpha, delta[2] + layer.alpha * b * centreCov * containerAlpha]
      }
      if (!ok) continue
      if (args.want === 'zero') {
        if (Math.max(...delta) > 0 || Math.hypot(dx, dy) > (args.zeroRadiusPx ?? 0)) continue
      } else if (Math.max(...delta) < args.minDelta) continue
      out.push({ i, j, delta })
    }
  }
  // 等间隔抽样到 `max` 个（不偏向图像上部）
  if (args.max && out.length > args.max) {
    const picked: BlobSample[] = []
    for (let n = 0; n < args.max; n++) picked.push(out[Math.floor((n * out.length) / args.max)]!)
    return picked
  }
  return out
}

/** 点 (px, py)（页面 CSS px）相对一个旋转矩形的「内深度」（CSS px）：> 0 在内、< 0 在外，绝对值 = 到最近一条边的距离（沿该边法向）。
 *  矩形中心 (cx, cy)、半宽半高 (hw, hh)、顺时针旋转 `thetaRad`（Pixi / 屏幕 y 向下的约定）。 */
export function rectDepth(px: number, py: number, cx: number, cy: number, hw: number, hh: number, thetaRad: number): number {
  const c = Math.cos(thetaRad)
  const s = Math.sin(thetaRad)
  const dx = px - cx
  const dy = py - cy
  const qx = dx * c + dy * s
  const qy = -dx * s + dy * c
  return Math.min(hw - Math.abs(qx), hh - Math.abs(qy))
}

/** 逐通道相乘（0..255 的整数近似，容器 tint × 部件 tint）。 */
export function mulPacked(a: number, b: number): number {
  const [ar, ag, ab] = rgb(a)
  const [br, bg, bb] = rgb(b)
  return (Math.round((ar * br) / 255) << 16) | (Math.round((ag * bg) / 255) << 8) | Math.round((ab * bb) / 255)
}

/** 钩子里的 Argon 部件 → 像素预测用的 blob 层（只取可见的 blob 部件；`mulTint` = 祖先容器的 tint，如盘上层的接盘色）。 */
export function blobLayersOf(parts: readonly { visible: boolean; tile: string; width: number; rotation: number; alpha: number; tint: number }[], mulTint = 0xffffff): BlobLayerState[] {
  return parts
    .filter((p) => p.visible && p.tile.startsWith('blob:'))
    .map((p) => ({ tile: p.tile, width: p.width, rotation: p.rotation, alpha: p.alpha, tint: mulPacked(p.tint, mulTint) }))
}

/** 单个设备像素 (i, j) 上的预测增量（各 blob 层加法之和 × 容器 alpha，未夹）——与 `pickPlateauSamples` 同一套坐标约定，
 *  用来在**同一批测得的像素**上换一份「错误模型」（换形状、不带旋转……）再算一遍，证明仪器分得出对错。 */
export function predictBlobDelta(args: {
  layers: BlobLayerState[]
  i: number
  j: number
  centreX: number
  centreY: number
  pageScale: number
  scalerRotationRad: number
  containerAlpha: number
  clip: { x: number; y: number }
  dpr: number
}): [number, number, number] {
  const xCss = args.clip.x + (args.i + 0.5) / args.dpr
  const yCss = args.clip.y + (args.j + 0.5) / args.dpr
  const dx = xCss - args.centreX
  const dy = yCss - args.centreY
  let out: [number, number, number] = [0, 0, 0]
  for (const layer of args.layers) {
    const cov = blobCoverage(layer, dx, dy, args.pageScale, args.scalerRotationRad + layer.rotation)
    const [r, g, b] = rgb(layer.tint)
    out = [out[0] + layer.alpha * r * cov * args.containerAlpha, out[1] + layer.alpha * g * cov * args.containerAlpha, out[2] + layer.alpha * b * cov * args.containerAlpha]
  }
  return out
}

/** 最小二乘直线 y = slope·x + intercept。 */
export function linearFit(xs: readonly number[], ys: readonly number[]): { slope: number; intercept: number; n: number } {
  const n = xs.length
  if (n < 2) return { slope: Number.NaN, intercept: Number.NaN, n }
  const mx = xs.reduce((a, b) => a + b, 0) / n
  const my = ys.reduce((a, b) => a + b, 0) / n
  let sxx = 0
  let sxy = 0
  for (let k = 0; k < n; k++) {
    sxx += (xs[k]! - mx) ** 2
    sxy += (xs[k]! - mx) * (ys[k]! - my)
  }
  const slope = sxy / sxx
  return { slope, intercept: my - slope * mx, n }
}
