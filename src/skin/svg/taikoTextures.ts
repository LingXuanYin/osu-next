// taiko 音符纹理。内置皮肤的打击音符是官方 Argon 的样子：`taikoArgonDon` / `taikoArgonKat`（339）把颜色、环、图标全部烘进贴图，
// 精灵不再被 ruleset 的 `.tint` 相乘。`taikoDon` / `taikoKat` 是旧的无彩色底（CLAUDE.md：会被 tint 的元素必须画成无彩色），
// 实际红 / 蓝由 `.tint` 乘上去；导入皮肤缺 `taikohitcircle` 时 `taiko-don` 会回落到它们，所以保留。

import { circle, donut, roundedRect, svgDataUri } from './primitives.ts'
import { TINT_BASE } from '../colours.ts'
import { ICONS } from '../../shell/icons.ts'

/**
 * 185：Argon 鼓卷 tick 的 V 形与摇铃的星号字形（官方 `SpriteIcon`，字体贴图自带抗锯齿；`ArgonTickPiece.cs:56-63`、`ArgonSwellCirclePiece.cs:23-31`）。
 * 关 MSAA（173）之后 `Graphics` 的路径填充是阶梯边，所以字形烘成贴图：把 `icons.ts` 的 path 按墨迹框裁成一张无彩色（白）的 SVG 贴图，浏览器光栅化时抗锯齿，
 * 渲染器按 `SpriteIcon` 的适配规则（墨迹框等比放进方框）摆放。贴图正好是墨迹框（没有留白），所以精灵的包围盒就是墨迹框。
 * 墨迹框是 Pixi `GraphicsPath(path).bounds` 的值（`taikoTextures.test.mts` 钉住）。
 *
 * `scale`：贴图的逻辑尺寸 = 墨迹框 × scale（`svgDataUri` 再按它的栅格倍数放大）。**不开 mipmap**：远端（Linux + NVIDIA 的 ANGLE GL）与本机（D3D11）对 mipmap 的取级 / 生成不一致，
 * 同一帧字形边缘差到 58 / 255（39d 的 T = 16 红），不开 mipmap 时两边只差 5 个像素。所以贴图按 720p 画布上的显示尺寸（V 形约 53 px 高、星号约 25 px 高）的两倍烘，
 * 常见显示缩小 ≤ 2 倍，双线性采样足够，更大的窗口 / DPR 2 放大 ≤ 2 倍。
 */
export const TAIKO_GLYPHS = {
  'taiko-glyph-chevron': { icon: 'angle-left', minX: 24.7685, minY: 96.0601, maxX: 231.2399, maxY: 415.9399, scale: 0.11 },
  'taiko-glyph-asterisk': { icon: 'asterisk', minX: 21.3418, minY: 0, maxX: 490.6583, maxY: 512, scale: 0.034 },
} as const

export type TaikoGlyphName = keyof typeof TAIKO_GLYPHS

function taikoGlyph(name: TaikoGlyphName): string {
  const g = TAIKO_GLYPHS[name]
  const width = (g.maxX - g.minX) * g.scale
  const height = (g.maxY - g.minY) * g.scale
  const body = `<g transform="scale(${g.scale}) translate(${(-g.minX).toFixed(4)} ${(-g.minY).toFixed(4)})"><path d="${ICONS[g.icon].path}" fill="${TINT_BASE[0]}"/></g>`
  return svgDataUri(width, height, body)
}

/** V 形字形（`angle-left`）。 */
export function taikoGlyphChevron(): string {
  return taikoGlyph('taiko-glyph-chevron')
}

/** 星号字形（`asterisk`）。 */
export function taikoGlyphAsterisk(): string {
  return taikoGlyph('taiko-glyph-asterisk')
}

const NOTE_SIZE = 128

/** "咚"：实心圆，随 tint 变红/变其它色。 */
export function taikoDon(): string {
  const c = NOTE_SIZE / 2
  const body = circle(c, c, c - 2, { fill: TINT_BASE[1] }) + circle(c, c, c * 0.55, { fill: TINT_BASE[3] })
  return svgDataUri(NOTE_SIZE, NOTE_SIZE, body)
}

/** "咔"：环形（中心镂空），随 tint 变蓝/变其它色。 */
export function taikoKat(): string {
  const c = NOTE_SIZE / 2
  const body = donut(c, c, c - 2, c * 0.42, { fill: TINT_BASE[1] })
  return svgDataUri(NOTE_SIZE, NOTE_SIZE, body)
}

// --- 339：内置皮肤的 Argon 打击音符（颜色烘在贴图里，不 tint）-------------------------------------------------------------------
// 官方 `ArgonCentreCirclePiece` / `ArgonRimCirclePiece` 都继承 `ArgonCirclePiece`（构造 `:51-76`，accent 的设置 `:36-39`）。
// 自下而上：黑底 `Color4(0, 0, 0, 190)`（`:62`）铺满直径；外环 `RingPiece(20 / 70)`（`:64`）颜色 accent × 0.5 alpha（`:38`）；
// 内环 `RingPiece(5 / 70)`（`:65`）颜色 accent（`:39`）。边框厚 = 相对值 × 直径（`RingPiece.cs:37`），边框画在圆的边缘之内，
// 所以两个环都从外缘向内画。accent 是竖直渐变：顶 → 底，跨整个直径（`ArgonCentreCirclePiece.cs:18-21`、`ArgonRimCirclePiece.cs:18-21`）。
// 图标：angle-left，`Size = ICON_SIZE`（`:20`，相对直径）、`Scale = (0.8, 1)`（`ArgonCentreCirclePiece.cs:23-31`）、颜色缺省白。
// 闪层（白，加色）不在贴图里：它随 kiai 与命中变化，渲染器照常画在贴图之上（见 `TaikoPlayfieldRenderer.ts` 的 `flash`）。

/** `ArgonCirclePiece.cs:20` `ICON_SIZE = 20 / 70f`：图标方框的边长，相对直径。 */
export const ARGON_ICON_SIZE = 20 / 70
/** `ArgonCirclePiece.cs:62` 黑底 `Color4(0, 0, 0, 190)`。 */
export const ARGON_CENTRE_BASE_ALPHA = 190 / 255
/** `ArgonCirclePiece.cs:64` 外环 `RingPiece(20 / 70)`；`:38` 外环颜色为 accent × 0.5 alpha。 */
export const ARGON_RING_OUTER_RELATIVE = 20 / 70
export const ARGON_RING_OUTER_ALPHA = 0.5
/** `ArgonCirclePiece.cs:65` 内环 `RingPiece(5 / 70)`；`:39` 内环颜色为 accent。 */
export const ARGON_RING_INNER_RELATIVE = 5 / 70
/** `ArgonCentreCirclePiece.cs:30` 图标 `Scale = (0.8, 1)`（横向压窄；摇铃星号 `ArgonSwellCirclePiece.cs:30` 同一个比例）。 */
export const ARGON_ICON_SCALE_X = 0.8

/** Argon 音符贴图的逻辑尺寸（viewBox）。栅格是它的 3 倍（`svgDataUri`）：192 px，约等于 720p 下普通音符直径（89 px）的 2 倍，
 *  与上面 `TAIKO_GLYPHS` 同一条「不开 mipmap、按显示尺寸的两倍烘」的规则。 */
const ARGON_NOTE_SIZE = 64

type Rgb = readonly [number, number, number]

function argonNoteSvg(top: Rgb, bottom: Rgb): string {
  const size = ARGON_NOTE_SIZE
  const c = size / 2
  const hex = (rgb: Rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`
  // 竖直渐变（objectBoundingBox：跨整个直径，y = 0 顶、y = 1 底）。两个环共用它。
  const defs = `<defs><linearGradient id="accent" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${hex(top)}"/><stop offset="1" stop-color="${hex(bottom)}"/></linearGradient></defs>`
  const base = circle(c, c, c, { fill: '#000000', fillOpacity: ARGON_CENTRE_BASE_ALPHA })
  const outerRing = donut(c, c, c, c - ARGON_RING_OUTER_RELATIVE * size, { fill: 'url(#accent)', fillOpacity: ARGON_RING_OUTER_ALPHA })
  const innerRing = donut(c, c, c, c - ARGON_RING_INNER_RELATIVE * size, { fill: 'url(#accent)' })
  // 图标：与 `fitGlyph` 同一条规则——墨迹框等比适配进 ICON_SIZE × 直径的方框，墨迹中心落在圆心，再横向 × 0.8。
  const glyph = TAIKO_GLYPHS['taiko-glyph-chevron']
  const inkW = glyph.maxX - glyph.minX
  const inkH = glyph.maxY - glyph.minY
  const box = ARGON_ICON_SIZE * size
  const s = Math.min(box / inkW, box / inkH)
  const icon = `<g transform="translate(${c} ${c}) scale(${s * ARGON_ICON_SCALE_X} ${s}) translate(${-(glyph.minX + glyph.maxX) / 2} ${-(glyph.minY + glyph.maxY) / 2})"><path d="${ICONS[glyph.icon].path}" fill="#ffffff"/></g>`
  return svgDataUri(size, size, defs + base + outerRing + innerRing + icon)
}

/** 339：Argon 的 "咚"（`ArgonCentreCirclePiece`，accent 顶 (241,0,0) → 底 (167,0,0)）。 */
export function taikoArgonDon(): string {
  return argonNoteSvg([241, 0, 0], [167, 0, 0])
}

/** 339：Argon 的 "咔"（`ArgonRimCirclePiece`，accent 顶 (0,161,241) → 底 (0,111,167)）。 */
export function taikoArgonKat(): string {
  return argonNoteSvg([0, 161, 241], [0, 111, 167])
}

/**
 * 连打（drum roll）主体：满幅胶囊（无彩色，随 tint 染色）。**不是整张拉伸的圆角矩形**：渲染层（`TaikoPlayfieldRenderer`）把它当
 * 九宫格用——左右各 `h / 2` 宽的半圆端头按屏上半高等比缩放、不随长度变形，中段拉伸铺满（D224）。所以圆角半径必须恰为半高、
 * 图形必须顶满整张图（不留透明边），切片边界才落在半圆与中段的交界上。宽取 `2h`，只为让左右两个半圆之间留出一段中段。
 */
export function taikoRollBody(): string {
  const h = 96
  const w = 2 * h
  // 18b（D240）：满白不透明——ruleset 按官方色值（#eeaa00 / #cc6600）tint，底图必须是 TINT_BASE[0] 才显出那个色本身（原 70% 灰 × 0.9 把它压暗）。
  const body = roundedRect(0, 0, w, h, h / 2, { fill: TINT_BASE[0] })
  return svgDataUri(w, h, body)
}

/** 分割巨音（swell）：中心圆 + 放射短线，视觉上呼应"需要连续敲击直到填满"的转盘式物件。 */
export function taikoSwell(): string {
  const size = 200
  const c = size / 2
  const spokes = 12
  let lines = ''
  for (let i = 0; i < spokes; i++) {
    const angle = (i / spokes) * Math.PI * 2
    const innerR = c * 0.5
    const outerR = c * 0.88
    const x1 = c + Math.cos(angle) * innerR
    const y1 = c + Math.sin(angle) * innerR
    const x2 = c + Math.cos(angle) * outerR
    const y2 = c + Math.sin(angle) * outerR
    lines += `<line x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}" stroke="${TINT_BASE[1]}" stroke-width="4" stroke-linecap="round"/>`
  }
  const body = circle(c, c, c * 0.48, { fill: TINT_BASE[3] }) + lines
  return svgDataUri(size, size, body)
}
