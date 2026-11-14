// 48r 端到端夹具：旧版皮肤的 `cursor-ripple` 与 `star2`（自造的纯色图、纯 ASCII 文件名）与一张「第一个物件很晚」的合成谱。只服务 `tests/48r-cursor-ripple-particles.spec.ts`。
// PNG 编码与 `.osk` 打包复用 39f 的手写编码器。

import { buildOsz17b } from './osu17b-fixtures'
import { buildSkinOsk39f, pngOf, ringPng } from './skin39f'

export { buildSkinOsk39f }

type Rgb = readonly [number, number, number]

export const RIPPLE_COLOUR: Rgb = [0, 255, 255]
export const RIPPLE_PX = 96
export const STAR_COLOUR: Rgb = [255, 255, 255]
export const STAR_PX = 40
/** 皮肤声明的 `StarBreakAdditive`：白色星 × 橙色 = 橙色，屏幕上用颜色认粒子。 */
export const STAR_BREAK_ADDITIVE: Rgb = [255, 128, 0]

/** `cursor-ripple`：青色圆环（外径 96、环宽 8，圆外与环内透明）。 */
export function rippleSkinFiles(): Record<string, Buffer> {
  return { 'cursor-ripple.png': ringPng(RIPPLE_PX, 8, RIPPLE_COLOUR) }
}

/** `star2`：白色五角星（外接圆直径 = 40）。 */
function starPng(size: number, rgb: Rgb): Buffer {
  const c = size / 2
  const outer = size / 2
  const inner = outer * 0.42
  const vertices: Array<[number, number]> = []
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner
    const a = -Math.PI / 2 + (i * Math.PI) / 5
    vertices.push([c + r * Math.cos(a), c + r * Math.sin(a)])
  }
  const inside = (px: number, py: number): boolean => {
    let hit = false
    for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
      const [xi, yi] = vertices[i]!
      const [xj, yj] = vertices[j]!
      if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) hit = !hit
    }
    return hit
  }
  return pngOf(size, size, (x, y) => (inside(x + 0.5, y + 0.5) ? [rgb[0], rgb[1], rgb[2], 255] : [0, 0, 0, 0]))
}

export function starSkinFiles(): Record<string, Buffer> {
  return { 'star2.png': starPng(STAR_PX, STAR_COLOUR) }
}

/** 第一个物件在 20000：开局之前（≈ 18800 之前）整段都是 break，足够测试在里面动光标。 */
export function lateObjectOsz(): Buffer {
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:48r LATE
TitleUnicode:48r LATE
Artist:48r
ArtistUnicode:48r
Creator:48r
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:948001

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
450,330,20000,1,0,0:0:0:0:
`
  return buildOsz17b(text, '48r-late.osu', 40000)
}
