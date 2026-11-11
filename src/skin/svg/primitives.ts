// 无依赖的 SVG 构件与 data URI 编码。仓库内默认皮肤的每一张纹理都在运行期由这些函数拼出字符串，
// 不落地任何二进制文件（CLAUDE.md「素材版权边界」）。
//
// 硬约束：`svgDataUri()` 用 `btoa()`，SVG 内容必须是纯 ASCII——`btoa` 对 U+0080–U+00FF 之间的码位
// 不会抛错（Latin-1 可以直接塞进去），但那些字节写进 `data:` URI 后不是合法 UTF-8，浏览器解析
// 会得到乱码或直接拒绝渲染，所以这里在编码前额外做一次 `/^[\x00-\x7F]*$/` 校验并抛出——比"跑起来
// 才发现纹理不显示"更早暴露问题。数字/标点/英文属性名以外的任何字符（包括中文标签）都会在这里
// 被挡住，测试见 `primitives.test.mts`。

/** 单张纹理的authored 逻辑坐标系尺寸相对输出像素的放大倍数。playfield 会被 letterbox 放大到远超
 *  512×384 的屏幕像素（`PixiApp.ts` 的 letterbox 变换 + 最高 2x devicePixelRatio），矢量源码本身
 *  按更大的像素栅格化可以避免"贴图被拉伸变糊"，viewBox（形状数学用的逻辑坐标）不变，只放大
 *  输出分辨率。取值经验值，不是官方常量。 */
const RASTER_SCALE = 3

/** 把 SVG 主体包成完整文档并转成 `data:image/svg+xml;base64,...` URI。`width`/`height` 是
 *  authored 的逻辑单位（viewBox），实际光栅化尺寸按 `RASTER_SCALE` 放大。 */
export function svgDataUri(width: number, height: number, body: string): string {
  const rw = Math.round(width * RASTER_SCALE)
  const rh = Math.round(height * RASTER_SCALE)
  const markup = `<svg xmlns="http://www.w3.org/2000/svg" width="${rw}" height="${rh}" viewBox="0 0 ${width} ${height}">${body}</svg>`
  return `data:image/svg+xml;base64,${btoa(assertAscii(markup))}`
}

/** 纯 ASCII 校验（0x00–0x7F）。抛错信息带上第一个越界字符及其码位，方便定位是谁加了非 ASCII 内容。 */
export function assertAscii(text: string): string {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code > 0x7f) {
      throw new Error(
        `SVG content has a non-ASCII character U+${code.toString(16).padStart(4, '0')} (position ${i}): ` +
          `${text.slice(Math.max(0, i - 16), i + 16)}`,
      )
    }
  }
  return text
}

// ============================================================
// 形状构件——都只返回一段 SVG 标记片段，不含 xml 声明/根节点。
// ============================================================

export interface FillStrokeStyle {
  fill?: string
  fillOpacity?: number
  stroke?: string
  strokeWidth?: number
  strokeOpacity?: number
  opacity?: number
}

function styleAttrs(style: FillStrokeStyle): string {
  const parts: string[] = []
  if (style.fill !== undefined) parts.push(`fill="${style.fill}"`)
  if (style.fillOpacity !== undefined) parts.push(`fill-opacity="${style.fillOpacity}"`)
  if (style.stroke !== undefined) parts.push(`stroke="${style.stroke}"`)
  if (style.strokeWidth !== undefined) parts.push(`stroke-width="${style.strokeWidth}"`)
  if (style.strokeOpacity !== undefined) parts.push(`stroke-opacity="${style.strokeOpacity}"`)
  if (style.opacity !== undefined) parts.push(`opacity="${style.opacity}"`)
  return parts.join(' ')
}

export function circle(cx: number, cy: number, r: number, style: FillStrokeStyle = {}): string {
  return `<circle cx="${cx}" cy="${cy}" r="${r}" ${styleAttrs(style)}/>`
}

/** 圆环（只描边、中心透空）。 */
export function ring(cx: number, cy: number, r: number, stroke: string, strokeWidth: number, strokeOpacity = 1): string {
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-opacity="${strokeOpacity}"/>`
}

/** 圆环（填充中空的圆环面，非描边）：evenodd 双圆路径。taiko "kat" 音符用它与实心 "don" 区分形状，
 *  不只是靠颜色。 */
export function donut(cx: number, cy: number, outerR: number, innerR: number, style: FillStrokeStyle = {}): string {
  return `<path fill-rule="evenodd" ${styleAttrs(style)} d="
    M ${cx - outerR} ${cy} a ${outerR} ${outerR} 0 1 0 ${outerR * 2} 0 a ${outerR} ${outerR} 0 1 0 ${-outerR * 2} 0 Z
    M ${cx - innerR} ${cy} a ${innerR} ${innerR} 0 1 1 ${innerR * 2} 0 a ${innerR} ${innerR} 0 1 1 ${-innerR * 2} 0 Z
  "/>`
}

export function roundedRect(x: number, y: number, w: number, h: number, rx: number, style: FillStrokeStyle = {}): string {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" ${styleAttrs(style)}/>`
}

/** 只在指定角上做圆角的矩形，用 path 手写四段圆弧。mania 长条音符的头/尾用它——头只圆上两角，
 *  尾只圆下两角，中段的 body 矩形完全不圆。 */
export function capsuleRect(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  corners: { topLeft?: boolean; topRight?: boolean; bottomLeft?: boolean; bottomRight?: boolean },
  style: FillStrokeStyle = {},
): string {
  const tl = corners.topLeft ? r : 0
  const tr = corners.topRight ? r : 0
  const br = corners.bottomRight ? r : 0
  const bl = corners.bottomLeft ? r : 0
  const d =
    `M ${x + tl} ${y} ` +
    `L ${x + w - tr} ${y} ` +
    (tr > 0 ? `A ${tr} ${tr} 0 0 1 ${x + w} ${y + tr} ` : `L ${x + w} ${y} `) +
    `L ${x + w} ${y + h - br} ` +
    (br > 0 ? `A ${br} ${br} 0 0 1 ${x + w - br} ${y + h} ` : `L ${x + w} ${y + h} `) +
    `L ${x + bl} ${y + h} ` +
    (bl > 0 ? `A ${bl} ${bl} 0 0 1 ${x} ${y + h - bl} ` : `L ${x} ${y + h} `) +
    `L ${x} ${y + tl} ` +
    (tl > 0 ? `A ${tl} ${tl} 0 0 1 ${x + tl} ${y} ` : `L ${x} ${y} `) +
    `Z`
  return `<path d="${d}" ${styleAttrs(style)}/>`
}

/** 正三角形（等边，尖朝上，随后由消费方用 transform 旋转）——osu! 滑条反向箭头的几何基础。 */
export function triangle(cx: number, cy: number, size: number, style: FillStrokeStyle = {}): string {
  const h = (size * Math.sqrt(3)) / 2
  const d = `M ${cx} ${cy - (2 / 3) * h} L ${cx + size / 2} ${cy + h / 3} L ${cx - size / 2} ${cy + h / 3} Z`
  return `<path d="${d}" ${styleAttrs(style)}/>`
}

/** 双线人字形（chevron），osu! 跟随点用它标出物件间的连线方向。 */
export function chevron(cx: number, cy: number, size: number, stroke: string, strokeWidth: number, opacity = 1): string {
  const half = size / 2
  return (
    `<path d="M ${cx - half} ${cy - half} L ${cx + half} ${cy} L ${cx - half} ${cy + half}" ` +
    `fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" opacity="${opacity}"/>`
  )
}

/**
 * 径向渐变 `<defs>` + 对应的 `url(#id)` 引用。`id` 由调用方显式指定（同一张纹理内多次调用时各给
 * 一个不同的字面量即可，如 `'rg1'`/`'rg2'`）——刻意不用模块级自增计数器生成 id：那种写法会让
 * "同一段生成代码在同一个进程里跑两次"产出两份 id 不同、内容却等价的 SVG，两次 `getTextureUrl()`
 * 返回的字符串就不再逐字节相等，破坏了"同一个逻辑名的纹理是确定性输出"这个隐含契约
 * （`DefaultSkin.test.mts` 有一条用例专门断言这一点）。每张纹理各自是独立 SVG 文档，id 天然不会
 * 跨文档冲突，只需要在同一个文档内部不重复。
 */
export function radialGradient(
  id: string,
  stops: Array<{ offset: number; colour: string; opacity?: number }>,
): { defs: string; ref: string } {
  const stopTags = stops
    .map((s) => `<stop offset="${s.offset}" stop-color="${s.colour}"${s.opacity !== undefined ? ` stop-opacity="${s.opacity}"` : ''}/>`)
    .join('')
  return { defs: `<radialGradient id="${id}" cx="50%" cy="50%" r="50%">${stopTags}</radialGradient>`, ref: `url(#${id})` }
}

/** 线性渐变，用途同上（滑条 body 之类的方向性渐变）。`angle` 是度数，0 = 从左到右。`id` 同样由
 *  调用方显式指定，理由见 `radialGradient`。 */
export function linearGradient(
  id: string,
  stops: Array<{ offset: number; colour: string; opacity?: number }>,
  angleDeg = 90,
): { defs: string; ref: string } {
  const rad = (angleDeg * Math.PI) / 180
  const x2 = 50 + 50 * Math.cos(rad)
  const y2 = 50 + 50 * Math.sin(rad)
  const x1 = 50 - 50 * Math.cos(rad)
  const y1 = 50 - 50 * Math.sin(rad)
  const stopTags = stops
    .map((s) => `<stop offset="${s.offset}" stop-color="${s.colour}"${s.opacity !== undefined ? ` stop-opacity="${s.opacity}"` : ''}/>`)
    .join('')
  return {
    defs: `<linearGradient id="${id}" x1="${x1}%" y1="${y1}%" x2="${x2}%" y2="${y2}%">${stopTags}</linearGradient>`,
    ref: `url(#${id})`,
  }
}

export function group(transform: string, body: string): string {
  return `<g transform="${transform}">${body}</g>`
}

export function defs(body: string): string {
  return `<defs>${body}</defs>`
}
