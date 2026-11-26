// 19e 号票：Argon 打击发光端到端的**测量仪器**（独立模型 + PNG 解码 + 剖面/等值点/残差分析）。
// 从 spec 拆出来，是为了能在本机（Node，不起浏览器）用合成图对仪器本身做校准与变异自检
// （`.tmp/19e-e2e/instrument.tmp.ts`）——仪器先被证明能还原已知值，再去量真 GPU 截图。
// 只 import 与本票无关的既有几何；**不** import 渲染器里本票新增的任何发光公式（见 spec 头注释第 1 条）。

import { computeTransform, toCanvas, CATCHER_LINE_Y } from '../../src/modes/catch/CatchPlayfieldRenderer.ts'
import { csScaleNoFudge, catcherScale } from '../../src/modes/catch/geometry.ts'

export const DPR = 2

// ---------------------------------------------------------------------------
// 阈值。⚠️ r1 是校准轮：下面的数是**预登记**值（写在看到任何像素之前），r1 读数出来后按
// `/<agent-pool>/shared/osu-web-evidence/19e-r1/` 的实测重定，并在这里写明依据。零差对照 ≤1 与
// 盒心到接盘线 ±1 CSS px 是 leader 裁定值，不随校准改。
// ---------------------------------------------------------------------------
export const TOL = {
  /** 零差对照：两张无发光帧在分析区内逐通道 max|Δ|（leader 裁定）。 */
  zeroDiff: 1,
  /** 饱和守卫：基线 + 预测贡献必须 < 这个值（leader 裁定）。 */
  saturation: 250,
  /** 合成等价校准：faint 单层像素上 D 对 pred 的最小二乘斜率 |slope−1|。 */
  calibrationSlope: 0.04,
  /** 合成等价校准：截距（LSB）。 */
  calibrationIntercept: 1.5,
  /** 整个分析区逐像素 |D − pred| 的上限（LSB）。 */
  residualMax: 4,
  /** 盒心到接盘线（CSS px，leader 裁定 ±1）。 */
  centreToLinePx: 1,
  /** r1b #1（leader 2026-10-05 裁定）：等值穿越 / 由穿越导出的中心量的**量化噪声项**——1 个 8 bit 量化步长（物理界；
   *  不取 r1b 远场残差最大值 1.65，那里面混有模型误差）。换算成位置：`quantLsb / (α·colour) / |d pred_norm / d pos|`
   *  （`quantTolPx`），与 `crossingAbsPx` / `crossingRel·pred`（或 `centreToLinePx`）取大，**对所有穿越统一适用**。 */
  quantLsb: 1,
  /** 等值点位置相对误差（①③ 与各比值）。 */
  crossingRel: 0.02,
  /** 等值点位置绝对误差下限（CSS px）——小尺寸（CS6）时相对误差不够用。 */
  crossingAbsPx: 0.75,
  /** 比值相对误差。 */
  ratioRel: 0.025,
  /** 钩子几何 vs 本文件绝对预测（纯浮点，应逐位一致；留极小余量给 fround 差异）。 */
  hookGeometry: 1e-6,
  /** 36c 起（前提断言，替换 r1b 的 `backdropMax: 1`）：画布四角空白处的背景值（逐通道 min）至少这么大——背景在同一个不透明帧缓冲里
   *  画出来了，`add` 才是相对一个非零背景的纯加法 `bg + ΔC`，校准斜率 ≈ 1 才有意义。默认夹具无背景图 → 兜底渐变
   *  （端点约 (28,27,33)→(15,15,18)）经默认 dim 0.7 压到约 5–8，取 3 留量化余量。 */
  backdropMin: 3,
  /** r1b 新增（预登记）：每一帧接盘条（白色回落图形）区域的最大通道值——低于它说明这一帧画布是空的（r1 #4）。 */
  catcherBarMin: 240,
} as const

// ---------------------------------------------------------------------------
// 独立模型（不 import 产品代码）
// ---------------------------------------------------------------------------

/** osu-framework `sh_Masking.h` getRoundedColor() 对 EdgeEffect Glow 四边形的复刻
 *  （`CompositeDrawable.DrawNode.cs:118-164`：效果矩形 = 盒外扩 R；圆角 = cornerRadius + R + Roundness；
 *  BlendRange = R；AlphaExponent = 2；Hollow=false）。坐标是**被遮罩容器自身的本地空间**（祖先 Scale 之前），
 *  原点在盒心。 */
export function glowFactor(x: number, y: number, W: number, H: number, cornerRadius: number, R: number, roundness: number): number {
  const hwE = W / 2 + R
  const hhE = H / 2 + R
  const Rc = cornerRadius + R + roundness
  const B = R
  const dxs = Math.abs(x) + Rc - hwE
  const dys = Math.abs(y) + Rc - hhE
  const maxD = Math.max(dxs, dys)
  const d = maxD <= 0 ? maxD : Math.hypot(Math.max(0, dxs), Math.max(0, dys))
  const rc = Rc <= 0 ? B : Math.max(0, B - Rc)
  const fadeStart = (Rc + rc) / B
  const a = Math.min(fadeStart - d / B, 1)
  if (a <= 0) return 0
  return a * a
}
export const tallF = (u: number, v: number): number => glowFactor(u, v, 2, 20, 0, 15, 15)
export const faintF = (u: number, v: number): number => glowFactor(u, v, 20, 20, 0, 50, 0)

export const outQuint = (t: number): number => {
  const s = t - 1
  return s * s * s * s * s + 1
}
export const comboScale = (combo: number): number => Math.min(1.125, Math.max(0.35, combo / 200))
export function tallScale(t: number, combo: number, animates: boolean): { sx: number; sy: number } {
  if (!animates || t <= 0) return { sx: 1, sy: 1 }
  const peak = 20 * comboScale(combo)
  if (t <= 200) {
    const q = outQuint(t / 200)
    return { sx: 1 + 0.1 * q, sy: 1 + (peak - 1) * q }
  }
  const u = Math.min(1, (t - 200) / 600)
  const q = u * u
  return { sx: 1.1, sy: peak + (1 - peak) * q }
}
export const envelope = (t: number): number => (t < 0 ? 0 : Math.max(0, 1 - t / 400))

export function rgbOf(tint: number): [number, number, number] {
  return [(tint >> 16) & 255, (tint >> 8) & 255, tint & 255]
}
export function faintRgbOf(accent: readonly [number, number, number]): [number, number, number] {
  return accent.map((c) => Math.round(c + (255 - c) * 0.2)) as [number, number, number]
}
export const argmax = (c: readonly number[]): number => c.indexOf(Math.max(...c))

export interface HitLightingRender {
  pxPerUnit: number
  centreX: number
  centreY: number
  alpha: number
  tallScaleX: number
  tallScaleY: number
  tallWidthPx: number
  tallHeightPx: number
  faintWidthPx: number
  faintHeightPx: number
}
export interface HitLightingSnapshot {
  kind: string
  startTimeMs: number
  comboColourTint: number
  localOffsetX: number
  comboAtJudgement: number
  tallAnimated: boolean
  render: HitLightingRender
}

// ---------------------------------------------------------------------------
// PNG 解码（与 19b 的 decodeAndSample 同一套手写反滤镜算法；这里一次解出整张图供大量采样）
// ---------------------------------------------------------------------------

export interface Image {
  width: number
  height: number
  channels: number
  pixels: Buffer
}

export async function decodePng(png: Buffer): Promise<Image> {
  const { inflateSync } = await import('node:zlib')
  let offset = 8
  let width = 0
  let height = 0
  let colorType = 6
  const idat: Buffer[] = []
  while (offset < png.length) {
    const len = png.readUInt32BE(offset)
    const type = png.toString('ascii', offset + 4, offset + 8)
    const data = png.subarray(offset + 8, offset + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      colorType = data[9]!
    } else if (type === 'IDAT') idat.push(Buffer.from(data))
    else if (type === 'IEND') break
    offset += 12 + len
  }
  const channels = colorType === 2 ? 3 : 4
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const pixels = Buffer.alloc(height * stride)
  let prev = Buffer.alloc(stride)
  let ro = 0
  for (let y = 0; y < height; y++) {
    const filter = raw[ro]!
    ro += 1
    const row = Buffer.from(raw.subarray(ro, ro + stride))
    ro += stride
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? row[x - channels]! : 0
      const b = prev[x]!
      const c = x >= channels ? prev[x - channels]! : 0
      let pred = 0
      if (filter === 1) pred = a
      else if (filter === 2) pred = b
      else if (filter === 3) pred = Math.floor((a + b) / 2)
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      row[x] = (row[x]! + pred) & 0xff
    }
    row.copy(pixels, y * stride)
    prev = row
  }
  return { width, height, channels, pixels }
}

export const at = (img: Image, i: number, j: number, ch: number): number => img.pixels[(j * img.width + i) * img.channels + ch]!

// ---------------------------------------------------------------------------
// 一个被测发光在一张截图里的预测与测量
// ---------------------------------------------------------------------------

export interface Clip {
  x: number
  y: number
  width: number
  height: number
}

/** 被测发光的绝对模型（本文件常量算出，不读钩子的 render）。坐标全是**页面** CSS px。 */
export interface GlowModel {
  cx: number
  cy: number
  lineY: number
  k: number
  tall: [number, number, number]
  faint: [number, number, number]
  combo: number
  animates: boolean
}

export function buildModel(stage: { width: number; height: number; left: number; top: number }, circleSize: number, localOffsetX: number, accentTint: number, combo: number, animates: boolean): GlowModel {
  const transform = computeTransform(stage.width, stage.height)
  const s = csScaleNoFudge(circleSize)
  const twoS = catcherScale(circleSize)
  const k = s * twoS * transform.scale
  const centre = toCanvas(transform, 256 + localOffsetX * twoS, CATCHER_LINE_Y - 10 * s * twoS)
  const line = toCanvas(transform, 256, CATCHER_LINE_Y)
  const tall = rgbOf(accentTint)
  return { cx: stage.left + centre.x, cy: stage.top + centre.y, lineY: stage.top + line.y, k, tall, faint: faintRgbOf(tall), combo, animates }
}

/** 设备像素 (i, j)（clip 内）中心处，时刻 t（相对 S）的预测加法贡献，逐通道。 */
export function predictAt(m: GlowModel, clip: Clip, i: number, j: number, t: number): [number, number, number] {
  const px = clip.x + (i + 0.5) / DPR
  const py = clip.y + (j + 0.5) / DPR
  const u = (px - m.cx) / m.k
  const v = (py - m.cy) / m.k
  const { sx, sy } = tallScale(t, m.combo, m.animates)
  const gT = tallF(u / sx, v / sy)
  const gF = faintF(u, v)
  const a = envelope(t)
  return [0, 1, 2].map((c) => a * (m.tall[c]! * gT + m.faint[c]! * gF)) as [number, number, number]
}

/** 沿一条设备像素线（横或竖）算"归一化因子" m = D/(α·C) 的测量与预测序列。
 *  `pixels` 每个元素是要**平均**的一组设备像素（横向剖面取 3 行、竖直剖面取 2 列，预测同样平均）。 */
export interface Profile {
  pos: number[] // CSS px（沿线方向，页面坐标）
  meas: number[]
  pred: number[]
  saturated: boolean[]
  /** MSAA 饱和边沿（leader 条件 3）：该样本任一像素的 3×3 邻域里有**本通道**饱和像素（基线帧、t 帧实测，
   *  或基线 + 预测）。等值穿越落在这里 ⇒ `crossingRim` 报 true，spec 判红。 */
  rim: boolean[]
  /** 1 个原始 LSB 在本剖面归一化单位里的大小（= 1/(α·colour)）。 */
  lsb: number
}

export function profile(
  glow: Image,
  base: Image,
  m: GlowModel,
  clip: Clip,
  t: number,
  ch: number,
  colour: number,
  line: readonly { pos: number; pixels: readonly [number, number][] }[],
): Profile {
  const a = envelope(t)
  const out: Profile = { pos: [], meas: [], pred: [], saturated: [], rim: [], lsb: 1 / (a * colour) }
  const satCh = (i: number, j: number): boolean => {
    if (i < 0 || j < 0 || i >= glow.width || j >= glow.height) return false
    return at(base, i, j, ch) >= TOL.saturation || at(glow, i, j, ch) >= TOL.saturation || at(base, i, j, ch) + predictAt(m, clip, i, j, t)[ch]! >= TOL.saturation
  }
  for (const p of line) {
    let dm = 0
    let dp = 0
    let sat = false
    let rim = false
    for (const [i, j] of p.pixels) {
      const pr = predictAt(m, clip, i, j, t)
      dm += at(glow, i, j, ch) - at(base, i, j, ch)
      dp += pr[ch]!
      for (let c = 0; c < 3; c++) if (at(base, i, j, c) + pr[c]! >= TOL.saturation) sat = true
      for (let dj = -1; dj <= 1 && !rim; dj++) for (let di = -1; di <= 1 && !rim; di++) if (satCh(i + di, j + dj)) rim = true
    }
    out.pos.push(p.pos)
    out.meas.push(dm / p.pixels.length / (a * colour))
    out.pred.push(dp / p.pixels.length / (a * colour))
    out.saturated.push(sat)
    out.rim.push(rim)
  }
  return out
}

/** 从 `from` 下标沿序列往后找第一次"≥level → <level"的下降穿越，线性插值出位置；找不到返回 null。 */
export function descendingCrossing(pos: readonly number[], val: readonly number[], level: number, from: number): number | null {
  for (let k = from; k + 1 < val.length; k++) {
    if (val[k]! >= level && val[k + 1]! < level) {
      const f = (val[k]! - level) / (val[k]! - val[k + 1]!)
      return pos[k]! + f * (pos[k + 1]! - pos[k]!)
    }
  }
  return null
}

/** r1b #1：去量化穿越窗口（原始 LSB）。实测像素是 8 bit 整数，剖面是台阶；在台阶上"第一个 < level 的样本"线性插值，
 *  会按 level 落在整数格的哪个位置产生最多 ±0.5 LSB 的确定性偏置（r1b：t=300 L0.5 两个连击同号 −2.4% / −2.6%，
 *  两次独立运行读数逐位相同）。改为：粗穿越两侧 |val − level| ≤ 2 LSB 的**连续**样本做最小二乘直线、解直线穿越——
 *  窗口跨 ≥4 个量化台阶，舍入误差在窗口内近似零均值。取 2 而非 1：±1 LSB 在陡剖面上凑不满 4 个样本（r1b t=16/50
 *  多处找不到穿越）；2 与 3 的结果一致（`.tmp/19e-e2e/r1b-dequant.tmp.ts`）。样本 < 4 时退回粗穿越（陡剖面上台阶
 *  宽度远小于 1px，粗穿越的量化偏置本就可忽略）。 */
export const DEQUANT_WINDOW_LSB = 2

/** 去量化（亚 LSB）下降穿越：`lsb` = 1 个原始 LSB 在 `val` 单位里的大小。 */
export function refinedCrossing(pos: readonly number[], val: readonly number[], level: number, from: number, lsb: number): number | null {
  let k = -1
  for (let q = from; q + 1 < val.length; q++) {
    if (val[q]! >= level && val[q + 1]! < level) {
      k = q
      break
    }
  }
  if (k < 0) return null
  const coarse = descendingCrossing(pos, val, level, from)
  const hw = DEQUANT_WINDOW_LSB * lsb
  let lo = k
  let hi = k + 1
  while (lo - 1 >= from && Math.abs(val[lo - 1]! - level) <= hw) lo--
  while (hi + 1 < val.length && Math.abs(val[hi + 1]! - level) <= hw) hi++
  const n = hi - lo + 1
  if (n < 4) return coarse
  let sx = 0
  let sy = 0
  let sxx = 0
  let sxy = 0
  for (let q = lo; q <= hi; q++) {
    sx += pos[q]!
    sy += val[q]!
    sxx += pos[q]! * pos[q]!
    sxy += pos[q]! * val[q]!
  }
  const b = (n * sxy - sx * sy) / (n * sxx - sx * sx)
  const a = (sy - b * sx) / n
  // 下降剖面里 pos 可能递增（竖条/横向右侧）也可能递减（左侧反向序列）；只要求直线在窗口内单调、能解。
  if (!Number.isFinite(b) || b === 0) return coarse
  return (level - a) / b
}

/** 量化噪声项（leader 裁定 #1）：`TOL.quantLsb` 个原始 LSB 在**预测**剖面穿越处对应的位置不确定度（CSS px）。 */
export function quantTolPx(pos: readonly number[], pred: readonly number[], level: number, from: number, lsb: number): number | null {
  for (let q = from; q + 1 < pred.length; q++) {
    if (pred[q]! >= level && pred[q + 1]! < level) {
      const slope = Math.abs((pred[q + 1]! - pred[q]!) / (pos[q + 1]! - pos[q]!))
      return slope > 0 ? (TOL.quantLsb * lsb) / slope : null
    }
  }
  return null
}

/** 等值点是否可信：穿越处 ±3 个样本内有饱和守卫命中的像素即不可信；**找不到穿越**时只要整条搜索线上
 *  有饱和样本就报饱和（r1 校准订正：CS5/CS6 剖面行落在接盘条里、全线饱和，旧逻辑却报 false + null）。 */
export function crossingSaturated(p: Profile, crossing: number | null): boolean {
  if (crossing === null) return p.saturated.some((s) => s)
  const k = p.pos.findIndex((x) => x >= crossing)
  if (k < 0) return p.saturated.some((s) => s)
  for (let q = Math.max(0, k - 3); q <= Math.min(p.saturated.length - 1, k + 3); q++) if (p.saturated[q]) return true
  return false
}

/** 等值穿越是否落在 MSAA 饱和边沿（leader 条件 3）：穿越处 ±3 个样本内有 rim 样本即 true；找不到穿越时
 *  整条线上有 rim 即 true（与 `crossingSaturated` 同一窗口，同样从严）。 */
export function crossingRim(p: Profile, crossing: number | null): boolean {
  if (crossing === null) return p.rim.some((s) => s)
  const k = p.pos.findIndex((x) => x >= crossing)
  if (k < 0) return p.rim.some((s) => s)
  for (let q = Math.max(0, k - 3); q <= Math.min(p.rim.length - 1, k + 3); q++) if (p.rim[q]) return true
  return false
}

/** clip 内设备像素列/行下标：页面 CSS 坐标 → 中心最近的设备像素。 */
export const devCol = (clip: Clip, xCss: number): number => Math.floor((xCss - clip.x) * DPR)
export const devRow = (clip: Clip, yCss: number): number => Math.floor((yCss - clip.y) * DPR)
export const colCentreCss = (clip: Clip, i: number): number => clip.x + (i + 0.5) / DPR
export const rowCentreCss = (clip: Clip, j: number): number => clip.y + (j + 0.5) / DPR

/** 分析区内零差对照（两张无发光帧逐通道 max|Δ|）。`rowFrom` 起算（香蕉只看高处）。 */
export function zeroDiff(a: Image, b: Image, rowFrom = 0, rowTo = a.height): number {
  let worst = 0
  for (let j = rowFrom; j < rowTo; j++) for (let i = 0; i < a.width; i++) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(at(a, i, j, c) - at(b, i, j, c)))
  return worst
}

export interface ResidualPixel {
  css: [number, number]
  ch: number
  d: number
  pred: number
  base: [number, number, number]
  glow: [number, number, number]
  gT: number
  gF: number
}

/** 整个分析区逐像素残差统计（排除饱和守卫命中的像素），以及 faint 单层像素上的 D~pred 最小二乘。
 *
 *  **MSAA 饱和边沿（r1 #3 定位结果，2026-10-05）**：画布开了 MSAA（`src/engine/PixiApp.ts:46`
 *  `antialias: true`），加法混合与 [0,255] 钳位是**逐样本**做的、resolve 时才平均。于是一个部分落在
 *  饱和物体（盘上果实、接盘条）里的边沿像素，其内侧样本已钳在 255、发光加不上去，外侧样本照常加——
 *  像素级饱和守卫（基线 + 预测 ≥ 250）看不见这种"部分饱和"。r1 实证（`.tmp/19e-e2e/r1dilate.tmp.ts`）：
 *  三个连击下 |r| > 6 LSB 的 546 个像素通道**全部**紧邻（3×3）饱和像素；最差像素用 t300 解出的覆盖率是
 *  0.750 / 0.750 / 0.743（= 4×MSAA 的 3/4 个样本，量化到四分之一），据此预测 t200 三通道与实测差 ≤ 2.5 LSB；
 *  远离饱和处 max|r| 4.5–4.9（= D64 合成项，r1b 已隐去背景）。
 *
 *  所以这里**不盲删**这些像素：某通道的 3×3 邻域里有该通道饱和的像素 ⇒ 该像素该通道记为 "rim"，
 *  不进 maxAbs / rms / 校准回归，改做**物理界检查**——逐样本钳位只能让加上去的量变少、不能变负：
 *  `−TOL.residualMax ≤ D ≤ pred + TOL.residualMax`（即 `r ∈ [−pred − tol, +tol]`）。越界计入
 *  `rimViolations`（断言为 0）。阈值沿用 `TOL.residualMax`，没有新增数字。
 *
 *  leader 2026-10-05 批准，附条件：
 *   1. rim 掩码 = **基线帧、t 帧实测**与"基线 + 预测"三者中本通道饱和像素的并集再 3×3 膨胀（发光自己也会把像素推饱和）。
 *   2. rim 不得无界增长：真正**用到**豁免的像素（某个 rim 通道 |r| > TOL.residualMax）计为 absorbed，
 *      数目必须 ≤ `rimCapPx(cs)`（预登记的几何上限，见该函数），并报告其坐标包络；全部 rim 像素数与包络同样报告。
 *   3. 等值穿越落在 rim 内判红（`crossingRim`）。 */
export interface Envelope {
  xMin: number
  xMax: number
  yMin: number
  yMax: number
}

/** leader 条件 2 的预登记上限（写进 r1b 预测附录后才上云）：饱和四边形 = 盘上果实的贴图四边形，r1 CS4 实测其上、下
 *  两条边在 547.25 / 601.75 CSS（四边形边长 54.5 CSS = 109 device px，贴图为正方形）。上限 = 2 条边 × 边长 × 3。
 *  其它 CS 按 **S 比**缩放：产品的盘上果实尺寸 ∝ `csScaleNoFudge`（`texturedKindSize` 乘 S，`updatePlateVisual`
 *  调用处另乘常数 0.5）；S 比（CS6/CS4 = 0.754）大于 S² 比（0.569），所以即便实际按 S² 缩放，上限也只会偏宽不会偏窄。 */
export const RIM_EDGE_CS4_CSS = 601.75 - 547.25
export function rimCapPx(cs: number): number {
  return Math.ceil(2 * 3 * RIM_EDGE_CS4_CSS * DPR * (csScaleNoFudge(cs) / csScaleNoFudge(4)))
}

export function residuals(glow: Image, base: Image, m: GlowModel, clip: Clip, t: number, rowFrom = 0, topN = 12): {
  maxAbs: number
  rms: number
  counted: number
  saturatedExcluded: number
  faintOnly: { n: number; slope: number; intercept: number }
  top: ResidualPixel[]
  rim: {
    channels: number
    pixels: number
    envelope: Envelope | null
    maxAbs: number
    violations: number
    absorbedPixels: number
    absorbedEnvelope: Envelope | null
    top: ResidualPixel[]
  }
} {
  const W = glow.width
  const H = glow.height
  // 第一遍：逐通道预测；satC = 像素排除判据（与旧版相同：基线 + 预测 ≥ TOL.saturation）；
  // rimSrc = rim 掩码源（条件 1：satC ∪ 基线帧实测饱和 ∪ t 帧实测饱和，逐通道）。
  const pred = new Float32Array(W * H * 3)
  const satC = new Uint8Array(W * H * 3)
  const rimSrc = new Uint8Array(W * H * 3)
  for (let j = rowFrom; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const pr = predictAt(m, clip, i, j, t)
      for (let c = 0; c < 3; c++) {
        const q = (j * W + i) * 3 + c
        pred[q] = pr[c]!
        if (at(base, i, j, c) + pr[c]! >= TOL.saturation) satC[q] = 1
        if (satC[q] === 1 || at(base, i, j, c) >= TOL.saturation || at(glow, i, j, c) >= TOL.saturation) rimSrc[q] = 1
      }
    }
  }
  const pixelSat = (i: number, j: number): boolean => {
    const q = (j * W + i) * 3
    return satC[q] === 1 || satC[q + 1] === 1 || satC[q + 2] === 1
  }
  const grow = (e: Envelope | null, x: number, y: number): Envelope =>
    e === null ? { xMin: x, xMax: x, yMin: y, yMax: y } : { xMin: Math.min(e.xMin, x), xMax: Math.max(e.xMax, x), yMin: Math.min(e.yMin, y), yMax: Math.max(e.yMax, y) }
  const rimChannel = (i: number, j: number, c: number): boolean => {
    for (let dj = -1; dj <= 1; dj++) {
      const y = j + dj
      if (y < rowFrom || y >= H) continue
      for (let di = -1; di <= 1; di++) {
        const x = i + di
        if ((di === 0 && dj === 0) || x < 0 || x >= W) continue
        if (rimSrc[(y * W + x) * 3 + c] === 1) return true
      }
    }
    return false
  }
  const pushTop = (list: ResidualPixel[], n: number, item: ResidualPixel): void => {
    if (list.length >= n && Math.abs(item.d - item.pred) <= Math.abs(list[list.length - 1]!.d - list[list.length - 1]!.pred)) return
    list.push(item)
    list.sort((a, b) => Math.abs(b.d - b.pred) - Math.abs(a.d - a.pred))
    if (list.length > n) list.length = n
  }
  const top: ResidualPixel[] = []
  const rimTop: ResidualPixel[] = []
  let maxAbs = 0
  let sq = 0
  let counted = 0
  let satEx = 0
  let rimChannels = 0
  let rimPixels = 0
  let rimEnvelope: Envelope | null = null
  let absorbedPixels = 0
  let absorbedEnvelope: Envelope | null = null
  let rimMaxAbs = 0
  let rimViolations = 0
  let n = 0
  let sx = 0
  let sy = 0
  let sxx = 0
  let sxy = 0
  const { sx: tx, sy: ty } = tallScale(t, m.combo, m.animates)
  for (let j = rowFrom; j < H; j++) {
    for (let i = 0; i < W; i++) {
      if (pixelSat(i, j)) {
        satEx++
        continue
      }
      const u = (colCentreCss(clip, i) - m.cx) / m.k
      const v = (rowCentreCss(clip, j) - m.cy) / m.k
      const gT = tallF(u / tx, v / ty)
      const gF = faintF(u, v)
      const faintOnly = gT === 0 && gF > 0.05
      let pixelIsRim = false
      let pixelAbsorbed = false
      for (let c = 0; c < 3; c++) {
        const p = pred[(j * W + i) * 3 + c]!
        const d = at(glow, i, j, c) - at(base, i, j, c)
        const r = d - p
        const item = (): ResidualPixel => ({
          css: [colCentreCss(clip, i), rowCentreCss(clip, j)],
          ch: c,
          d,
          pred: p,
          base: [at(base, i, j, 0), at(base, i, j, 1), at(base, i, j, 2)],
          glow: [at(glow, i, j, 0), at(glow, i, j, 1), at(glow, i, j, 2)],
          gT,
          gF,
        })
        if (rimChannel(i, j, c)) {
          rimChannels++
          pixelIsRim = true
          if (Math.abs(r) > TOL.residualMax) pixelAbsorbed = true
          rimMaxAbs = Math.max(rimMaxAbs, Math.abs(r))
          if (r > TOL.residualMax || r < -p - TOL.residualMax) rimViolations++
          if (rimTop.length < 6 || Math.abs(r) > Math.abs(rimTop[rimTop.length - 1]!.d - rimTop[rimTop.length - 1]!.pred)) pushTop(rimTop, 6, item())
          continue
        }
        if (top.length < topN || Math.abs(r) > Math.abs(top[top.length - 1]!.d - top[top.length - 1]!.pred)) pushTop(top, topN, item())
        maxAbs = Math.max(maxAbs, Math.abs(r))
        sq += r * r
        counted++
        if (faintOnly) {
          n++
          sx += p
          sy += d
          sxx += p * p
          sxy += p * d
        }
      }
      if (pixelIsRim) {
        rimPixels++
        rimEnvelope = grow(rimEnvelope, colCentreCss(clip, i), rowCentreCss(clip, j))
      }
      if (pixelAbsorbed) {
        absorbedPixels++
        absorbedEnvelope = grow(absorbedEnvelope, colCentreCss(clip, i), rowCentreCss(clip, j))
      }
    }
  }
  const slope = n > 1 ? (n * sxy - sx * sy) / (n * sxx - sx * sx) : NaN
  const intercept = n > 1 ? (sy - slope * sx) / n : NaN
  return {
    maxAbs,
    rms: Math.sqrt(sq / Math.max(1, counted)),
    counted,
    saturatedExcluded: satEx,
    faintOnly: { n, slope, intercept },
    top,
    rim: {
      channels: rimChannels,
      pixels: rimPixels,
      envelope: rimEnvelope,
      maxAbs: rimMaxAbs,
      violations: rimViolations,
      absorbedPixels,
      absorbedEnvelope,
      top: rimTop,
    },
  }
}

/** largeFaint 横向剖面（过盒心那一行，取 3 个设备行平均）：左右两侧 0.25 等值点 ⇒ 半宽 w25 与横向中心。
 *  该处 tall 不贡献（tall 横向可见半宽 15.58·sx ≤ 17.2 本地单位，0.25 等值点在 35 单位）。 */
export function faintHorizontal(glow: Image, base: Image, m: GlowModel, clip: Clip, t: number, rowCss: number): {
  w25Meas: number | null
  w25Pred: number | null
  centreXMeas: number | null
  saturatedAtCrossing: boolean
  rimAtCrossing: boolean
  noiseTolPx: number | null
} {
  const ch = argmax(m.faint)
  const j0 = devRow(clip, rowCss)
  const rows = [j0 - 1, j0, j0 + 1]
  const side = (dir: 1 | -1): { meas: number | null; pred: number | null; sat: boolean; rim: boolean; q: number | null } => {
    const start = devCol(clip, m.cx + dir * 20 * m.k)
    const end = devCol(clip, m.cx + dir * 58 * m.k)
    const line: { pos: number; pixels: [number, number][] }[] = []
    for (let i = start; dir > 0 ? i <= end : i >= end; i += dir) line.push({ pos: Math.abs(colCentreCss(clip, i) - m.cx), pixels: rows.map((j) => [i, j] as [number, number]) })
    const p = profile(glow, base, m, clip, t, ch, m.faint[ch]!, line)
    const meas = refinedCrossing(p.pos, p.meas, 0.25, 0, p.lsb)
    const pred = descendingCrossing(p.pos, p.pred, 0.25, 0)
    return { meas, pred, sat: crossingSaturated(p, meas), rim: crossingRim(p, meas), q: quantTolPx(p.pos, p.pred, 0.25, 0, p.lsb) }
  }
  const r = side(1)
  const l = side(-1)
  const w25Meas = r.meas !== null && l.meas !== null ? (r.meas + l.meas) / 2 : null
  const w25Pred = r.pred !== null && l.pred !== null ? (r.pred + l.pred) / 2 : null
  const centreXMeas = r.meas !== null && l.meas !== null ? m.cx + (r.meas - l.meas) / 2 : null
  const noiseTolPx = r.q !== null && l.q !== null ? Math.max(r.q, l.q) : null
  return { w25Meas, w25Pred, centreXMeas, saturatedAtCrossing: r.sat || l.sat, rimAtCrossing: r.rim || l.rim, noiseTolPx }
}

/** largeFaint 竖直剖面（盒心右侧 25 本地单位那一列，2 列平均）：上下 `level` 等值点 ⇒ 纵向中心与半跨度。
 *  该列 tall 不贡献。r1 校准订正：默认 level 由 0.25（离盒心 30 单位）改为 **0.15**（36.7 单位）——
 *  接盘条（白色、约 573–591 CSS px）横贯整个发光宽度，CS6 时 0.25 的下等值点（593）只离条下沿 2px，
 *  条的抗锯齿边把下穿越拉高、盒心读数偏高 0.6px（r1 CS6 读 6.14 vs 5.55）；0.15 的下等值点离条 ≥6px。 */
export function faintVertical(glow: Image, base: Image, m: GlowModel, clip: Clip, t: number, level = 0.15): {
  centreYMeas: number | null
  halfSpanMeas: number | null
  halfSpanPred: number | null
  saturatedAtCrossing: boolean
  rimAtCrossing: boolean
  noiseTolPx: number | null
} {
  const ch = argmax(m.faint)
  const i0 = devCol(clip, m.cx + 25 * m.k)
  const cols = [i0, i0 + 1]
  const side = (dir: 1 | -1): { meas: number | null; pred: number | null; sat: boolean; rim: boolean; q: number | null } => {
    const start = devRow(clip, m.cy + dir * 12 * m.k)
    const end = devRow(clip, m.cy + dir * 58 * m.k)
    const line: { pos: number; pixels: [number, number][] }[] = []
    for (let j = start; dir > 0 ? j <= end : j >= end; j += dir) line.push({ pos: Math.abs(rowCentreCss(clip, j) - m.cy), pixels: cols.map((i) => [i, j] as [number, number]) })
    const p = profile(glow, base, m, clip, t, ch, m.faint[ch]!, line)
    // 下行方向会先穿过接盘条（饱和 ⇒ D≈0），从最后一个饱和样本之后才开始找穿越。
    let from = 0
    for (let q = 0; q < p.saturated.length; q++) if (p.saturated[q]) from = q + 1
    if (dir < 0) from = 0
    const meas = refinedCrossing(p.pos, p.meas, level, from, p.lsb)
    const pred = descendingCrossing(p.pos, p.pred, level, from)
    return { meas, pred, sat: crossingSaturated(p, meas), rim: crossingRim(p, meas), q: quantTolPx(p.pos, p.pred, level, from, p.lsb) }
  }
  const down = side(1)
  const up = side(-1)
  return {
    centreYMeas: down.meas !== null && up.meas !== null ? m.cy + (down.meas - up.meas) / 2 : null,
    halfSpanMeas: down.meas !== null && up.meas !== null ? (down.meas + up.meas) / 2 : null,
    halfSpanPred: down.pred !== null && up.pred !== null ? (down.pred + up.pred) / 2 : null,
    saturatedAtCrossing: down.sat || up.sat,
    rimAtCrossing: down.rim || up.rim,
    noiseTolPx: down.q !== null && up.q !== null ? Math.max(down.q, up.q) : null,
  }
}

export const PILLAR_LEVELS = [0.5, 0.35, 0.25, 0.15] as const

/** tall 竖条（盒心那一列，跨 cx 的 2 个设备列平均）向上的等值点高度（离盒心，CSS px）。
 *  只从 `minAbovePx` 以上开始找（避开 largeFaint 与香蕉炸开的低处）。 */
export function pillarUp(glow: Image, base: Image, m: GlowModel, clip: Clip, t: number, minAbovePx: number): {
  meas: Record<string, number | null>
  pred: Record<string, number | null>
  saturated: boolean
  rim: boolean
  noiseTol: Record<string, number | null>
} {
  const ch = argmax(m.tall)
  const i0 = devCol(clip, m.cx - 0.25)
  const cols = [i0, i0 + 1]
  const start = devRow(clip, m.cy - minAbovePx)
  const line: { pos: number; pixels: [number, number][] }[] = []
  for (let j = start; j >= 0; j--) line.push({ pos: m.cy - rowCentreCss(clip, j), pixels: cols.map((i) => [i, j] as [number, number]) })
  const p = profile(glow, base, m, clip, t, ch, m.tall[ch]!, line)
  const meas: Record<string, number | null> = {}
  const pred: Record<string, number | null> = {}
  const noiseTol: Record<string, number | null> = {}
  let satAtCrossing = false
  let rimAtCrossing = false
  for (const L of PILLAR_LEVELS) {
    meas[L] = refinedCrossing(p.pos, p.meas, L, 0, p.lsb)
    pred[L] = descendingCrossing(p.pos, p.pred, L, 0)
    noiseTol[L] = quantTolPx(p.pos, p.pred, L, 0, p.lsb)
    if (pred[L] !== null && crossingSaturated(p, meas[L]!)) satAtCrossing = true
    if (pred[L] !== null && crossingRim(p, meas[L]!)) rimAtCrossing = true
  }
  return { meas, pred, saturated: satAtCrossing, rim: rimAtCrossing, noiseTol }
}

/** 测得等值点相对预测的误差是否在容差内。 */
export function crossingOk(meas: number | null, pred: number | null, noiseTolPx: number | null = null): boolean {
  if (meas === null || pred === null) return false
  return Math.abs(meas - pred) <= crossingTolPx(pred, noiseTolPx)
}

/** 穿越容差 = max(预登记 `crossingAbsPx`, 预登记 `crossingRel·pred`, 量化噪声项)。 */
export function crossingTolPx(pred: number, noiseTolPx: number | null = null): number {
  return Math.max(TOL.crossingAbsPx, TOL.crossingRel * pred, noiseTolPx ?? 0)
}

/** 由穿越导出的中心量（横向中心、盒心到接盘线）的容差 = max(预登记 `centreToLinePx`, 量化噪声项)。 */
export function centreTolPx(noiseTolPx: number | null = null): number {
  return Math.max(TOL.centreToLinePx, noiseTolPx ?? 0)
}

/** 各等值点的测量/预测比值的均值（用于跨 M 的比值）。 */
export function meanRatio(a: Record<string, number | null>, b: Record<string, number | null>): number | null {
  const rs: number[] = []
  for (const L of PILLAR_LEVELS) {
    const x = a[L]
    const y = b[L]
    if (x !== null && x !== undefined && y !== null && y !== undefined && y > 0) rs.push(x / y)
  }
  return rs.length === 0 ? null : rs.reduce((s, r) => s + r, 0) / rs.length
}

export function clipAround(cx: number, cy: number, above: number, below: number, halfWidth: number): Clip {
  const x = Math.floor(cx - halfWidth)
  const y = Math.max(0, Math.floor(cy - above))
  return { x, y, width: Math.ceil(cx + halfWidth) - x, height: Math.ceil(cy + below) - y }
}

/** 钩子几何 vs 本文件绝对预测（"代码以为画在哪"）。返回最大偏差。 */
export function hookVsModel(r: HitLightingRender, m: GlowModel, stage: { left: number; top: number }, t: number): number {
  const { sx, sy } = tallScale(t, m.combo, m.animates)
  return Math.max(
    Math.abs(r.pxPerUnit - m.k),
    Math.abs(stage.left + r.centreX - m.cx),
    Math.abs(stage.top + r.centreY - m.cy),
    Math.abs(r.alpha - envelope(t)),
    Math.abs(r.tallScaleX - sx),
    Math.abs(r.tallScaleY - sy) / Math.max(1, sy),
  )
}
