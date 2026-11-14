// 48w 端到端夹具：旧版皮肤的 `lighting`（自造的纯白光斑、纯 ASCII 文件名）与一张「圆在 3250」的合成谱。只服务 `tests/48w-judgement-lighting.spec.ts`。
// PNG 编码与 `.osk` 打包复用 39f 的手写编码器。

import { buildOsz17b } from './osu17b-fixtures'
import { buildSkinOsk39f, pngOf, ringPng } from './skin39f'

export { buildSkinOsk39f }

/** `lighting.png` 的边长（原生像素，@1x）。 */
export const LIGHTING_PX = 256

/** 纯白的软边光斑：中心 alpha 1，向边缘按 (1 − d)^0.6 衰减（d 是到中心的归一化距离），圆外全透明。着色是 tint 的事，图本身必须无彩色。 */
function lightingPng(): Buffer {
  const c = LIGHTING_PX / 2
  return pngOf(LIGHTING_PX, LIGHTING_PX, (x, y) => {
    const d = Math.hypot(x + 0.5 - c, y + 0.5 - c) / c
    const alpha = d >= 1 ? 0 : Math.round(255 * Math.pow(1 - d, 0.6))
    return [255, 255, 255, alpha]
  })
}

/** 旧版命中圈要用的两张图（白色细环，吃连击色；接近圈用透明小图藏起来）：圆在命中后 240 ms 淡完，不挡住光斑的外圈。 */
function circleSkinFiles(): Record<string, Buffer> {
  return {
    'hitcircle.png': ringPng(128, 14, [255, 255, 255]),
    'approachcircle.png': pngOf(8, 8, () => [0, 0, 0, 0]),
  }
}

/** 带 `lighting` 的皮肤。 */
export function lightingSkinFiles(): Record<string, Buffer> {
  return { ...circleSkinFiles(), 'lighting.png': lightingPng() }
}

/** 同一套圆图、没有 `lighting`（对照）。 */
export function noLightingSkinFiles(): Record<string, Buffer> {
  return circleSkinFiles()
}

/** 圆的开始时刻：拍长 1000 ms 时 3250 是 1/4 拍位置，SY 时值色板里是蓝（22l 的字面量 0x4d8cff）。 */
export const HIT_MS = 3250
export const HIT_X = 256
export const HIT_Y = 192

/** 一个圆在屏幕中央 3250，再一个远处的 20000 让这一局不会在命中后马上结算。 */
export function lightingOsz(): Buffer {
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:48w LIGHTING
TitleUnicode:48w LIGHTING
Artist:48w
ArtistUnicode:48w
Creator:48w
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:948002

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,1000,4,1,1,100,1,0

[HitObjects]
${HIT_X},${HIT_Y},${HIT_MS},5,0,0:0:0:0:
100,100,20000,1,0,0:0:0:0:
`
  return buildOsz17b(text, '48w-lighting.osu', 40000)
}
