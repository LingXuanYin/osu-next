// mania 音符与舞台纹理。`columns.ts`（未来 mania ruleset 票）负责把这些纹理按列宽拉伸/铺放，
// 这里只给 authored 在一个通用宽度下的静态形状。长条音符按官方三段式（头/身/尾）拆成三张独立纹理，
// 身体用平铺矩形——真正的"贴图沿长度重复"由渲染层决定，不在纹理里预先烘任何图案。
//
// 特殊列（DJ 台键，官方 `SpecialColumnPosition`）与按键提示条固定为中性色、不参与 `.tint`：
// 这两者的语义是"这是特殊列/这是按键状态"，跟"这是第几个连击"无关，被连击色染色反而会误导。

import { capsuleRect, roundedRect, svgDataUri } from './primitives.ts'
import { NEUTRAL_DIM, NEUTRAL_LIGHT, NEUTRAL_WHITE, TINT_BASE } from '../colours.ts'

const NOTE_WIDTH = 80
const NOTE_HEIGHT = 28
const CAP_HEIGHT = 20

/** 单点（tap）音符：随所在列的皮肤/连击色 tint。 */
export function maniaNoteNormal(): string {
  const body = roundedRect(2, 2, NOTE_WIDTH - 4, NOTE_HEIGHT - 4, 6, { fill: TINT_BASE[1] })
  return svgDataUri(NOTE_WIDTH, NOTE_HEIGHT, body)
}

/** 长条音符头：顶部圆角，底部方正好跟随后铺开的 body 无缝衔接。 */
export function maniaNoteHead(): string {
  const body = capsuleRect(2, 2, NOTE_WIDTH - 4, CAP_HEIGHT - 2, 6, { topLeft: true, topRight: true }, { fill: TINT_BASE[1] })
  return svgDataUri(NOTE_WIDTH, CAP_HEIGHT, body)
}

/** 长条音符身：纯色矩形，渲染层沿长条实际时值纵向拉伸/平铺。 */
export function maniaNoteBody(): string {
  const h = 16
  const body = `<rect x="2" y="0" width="${NOTE_WIDTH - 4}" height="${h}" fill="${TINT_BASE[2]}" fill-opacity="0.85"/>`
  return svgDataUri(NOTE_WIDTH, h, body)
}

/** 长条音符尾：底部圆角。 */
export function maniaNoteTail(): string {
  const body = capsuleRect(2, 0, NOTE_WIDTH - 4, CAP_HEIGHT - 2, 6, { bottomLeft: true, bottomRight: true }, { fill: TINT_BASE[1] })
  return svgDataUri(NOTE_WIDTH, CAP_HEIGHT, body)
}

/** 特殊列（DJ 台键）音符：固定浅灰，不随连击色变化，跟普通列拉开辨识度。 */
export function maniaNoteSpecial(): string {
  const body = roundedRect(2, 2, NOTE_WIDTH - 4, NOTE_HEIGHT - 4, 4, { fill: NEUTRAL_LIGHT })
  return svgDataUri(NOTE_WIDTH, NOTE_HEIGHT, body)
}

/** 按键提示条（静息态）：命中线下方、随本列按键按下与否切换亮度的条状提示，静息帧偏暗。 */
export function maniaKey(): string {
  const w = NOTE_WIDTH
  const h = 40
  const body = `<rect x="0" y="0" width="${w}" height="${h}" fill="${NEUTRAL_DIM}" fill-opacity="0.5"/>`
  return svgDataUri(w, h, body)
}

/** 按键提示条（按下态）：同一形状，亮度更高，供渲染层在按键按下时切换。 */
export function maniaKeyPressed(): string {
  const w = NOTE_WIDTH
  const h = 40
  const body = `<rect x="0" y="0" width="${w}" height="${h}" fill="${NEUTRAL_WHITE}" fill-opacity="0.85"/>`
  return svgDataUri(w, h, body)
}

/** 命中线：横贯舞台宽度的一条细线，标出判定发生的固定 y 位置。 */
export function maniaStageHint(): string {
  const w = 512
  const h = 6
  const body = `<rect x="0" y="0" width="${w}" height="${h}" fill="${NEUTRAL_WHITE}" fill-opacity="0.9"/>`
  return svgDataUri(w, h, body)
}
