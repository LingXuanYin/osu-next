// 任意 CSS 颜色写法 → Pixi 的 0xRRGGBB（段 4 修复轮 F2，裁定 1 的画布归一化）。
//
// 令牌在 `app.css` 里写的是 `hsl(...)`，但生产构建的 CSS 压缩器会把它改写成 `#rrggbb`，`getPropertyValue()` 读到的就是 hex。
// 只认 `hsl()` 的解析器因此把每个令牌都回落成白色（段 4 第 1 轮的判定字全白）。这里不去认写法，而是把值交给 2D 画布的
// `fillStyle`：它接受任何 CSS 颜色，读回的字符串是规范形式（不透明时是 `#rrggbb`，有 alpha 时是 `rgba(r, g, b, a)`）。

/** 能接收 `fillStyle` 的对象（2D 画布上下文就是）。不依赖 DOM 类型，单测里可以给桩。 */
export interface FillStyleTarget {
  fillStyle: unknown
}

/** 两个哨兵值：画布对无效值会保留上一次的 `fillStyle`，先赋哨兵、再赋值，读回仍是哨兵就说明写法无效。 */
const SENTINEL_A = '#000001'
const SENTINEL_B = '#000002'

/** 把 `value` 交给 `target.fillStyle` 归一化，返回读回的规范串；写法无效返回 null。两个不同哨兵各试一次：两次读回一样才算有效。 */
export function readCanvasColour(target: FillStyleTarget, value: string): string | null {
  target.fillStyle = SENTINEL_A
  target.fillStyle = value
  const first = String(target.fillStyle)
  target.fillStyle = SENTINEL_B
  target.fillStyle = value
  const second = String(target.fillStyle)
  return first === second ? first : null
}

/** 画布读回的规范串 → 0xRRGGBB（alpha 不参与：判定字的 tint 只取颜色）。认不出的串返回 null。 */
export function canvasReadbackToPixi(readback: string): number | null {
  const s = readback.trim()
  const hex = /^#([0-9a-fA-F]{6})$/.exec(s)
  if (hex) return parseInt(hex[1]!, 16)
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*[\d.]+%?\s*)?\)$/.exec(s)
  if (rgb) {
    const r = Number(rgb[1])
    const g = Number(rgb[2])
    const b = Number(rgb[3])
    if (r > 255 || g > 255 || b > 255) return null
    return (r << 16) | (g << 8) | b
  }
  return null
}

/** 1×1 的归一化画布上下文，按文档对象惰性建一次复用（换了文档就重建）。没有 DOM 或建不出 2D 上下文（纯单测）时为 null，且不缓存 null。 */
let cached: { readonly doc: object; readonly ctx: FillStyleTarget } | null = null
function normaliserContext(): FillStyleTarget | null {
  if (typeof document === 'undefined' || typeof document?.createElement !== 'function') return null
  if (cached !== null && cached.doc === document) return cached.ctx
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  const ctx = canvas.getContext('2d')
  if (ctx === null) return null
  cached = { doc: document, ctx }
  return ctx
}

/** 任意 CSS 颜色写法（`hsl()`、`#rrggbb`、`rgb()` 等）→ 0xRRGGBB；写法无效或没有画布时返回 null。 */
export function cssColourToPixi(value: string): number | null {
  const ctx = normaliserContext()
  if (ctx === null) return null
  const readback = readCanvasColour(ctx, value.trim())
  return readback === null ? null : canvasReadbackToPixi(readback)
}
