// taiko 音符纹理。"咚"(don) 与"咔"(kat) 官方靠**颜色**（红/蓝）区分，但这里额外让形状也不同
// （实心圆 vs 环形）——两张纹理都画成无彩色底，实际红/蓝由 ruleset 的 `.tint` 在渲染时乘上去
// （CLAUDE.md：会被 tint 的元素必须画成无彩色）；形状差异保证色觉障碍或黑白截图场景下也能分辨，
// 这是本皮肤自己的设计选择，不是抄自官方哪个具体贴图。

import { circle, donut, roundedRect, svgDataUri } from './primitives.ts'
import { TINT_BASE } from '../colours.ts'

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

/** 连打（drum roll）主体：整条可拉伸的胶囊形，随 tint 染色，中段由渲染层沿长度重复/拉伸铺满。 */
export function taikoRollBody(): string {
  const w = 128
  const h = 96
  const body = roundedRect(2, 2, w - 4, h - 4, h / 2 - 2, { fill: TINT_BASE[2], fillOpacity: 0.9 })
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
