// 39g 端到端夹具：自造的 skin.ini 行为键皮肤（纯色 PNG、纯 ASCII 文件名）与三张小谱面。只服务 `tests/39g-skin-ini-behaviour.spec.ts`。
// PNG 编码与 `.osk` 打包复用 39f 的手写编码器（`skin39f.ts`，只多导出了 `pngOf`）。
//
// 每个部件一种颜色，屏幕上的位置、尺寸、转角靠「某种颜色的像素」从真实画布截图里量出来。

import { buildSolidColorPng } from './skin39d'
import { buildOsz17b } from './osu17b-fixtures'
import { buildSkinOsk39f, pngOf, solidPng } from './skin39f'

export { buildSkinOsk39f }

type Rgb = readonly [number, number, number]

// ---------------------------------------------------------------------------------------------
// 谱面（CS 5、AR 5、HP 0；节拍 500 ms，滑条速度 1.4 × 100 / 500 = 0.28 osu 像素 / ms）
// ---------------------------------------------------------------------------------------------

function mapText(title: string, setId: number, objects: readonly string[]): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:39g
ArtistUnicode:39g
Creator:39g
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${setId}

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
${objects.join('\n')}
`
}

const NO_SAMPLE = '0:0:0:0:'

/** 光标用例：唯一的物件在 9000，远离光标活动的区域（舞台中央），光标探针在它出现之前做完。 */
export function cursorOsz(): Buffer {
  return buildOsz17b(mapText('39g CURSOR', 939701, [`450,330,9000,1,0,${NO_SAMPLE}`]), '39g-cursor.osu', 16000)
}

/** 物件用例：圆 (100, 100) @ 3000；滑条头 (200, 200) @ 5000、长 200 向右，结束于 5714.29。 */
export const OBJECTS_MAP = { circle: { x: 100, y: 100, t: 3000 }, slider: { x: 200, y: 200, t: 5000, lengthPx: 200 } } as const
export function objectsOsz(): Buffer {
  const objects = [`${OBJECTS_MAP.circle.x},${OBJECTS_MAP.circle.y},${OBJECTS_MAP.circle.t},1,0,${NO_SAMPLE}`, `${OBJECTS_MAP.slider.x},${OBJECTS_MAP.slider.y},${OBJECTS_MAP.slider.t},6,0,L|${OBJECTS_MAP.slider.x + OBJECTS_MAP.slider.lengthPx}:${OBJECTS_MAP.slider.y},1,${OBJECTS_MAP.slider.lengthPx}`]
  return buildOsz17b(mapText('39g OBJECTS', 939702, objects), '39g-objects.osu', 12000)
}

/** 打击音用例：圆在屏幕中央 2500，`hitSound = 2`（whistle）——官方在它上面隐式加一个 `isLayered` 的 hitnormal。 */
export const LAYERED_MAP = { x: 256, y: 192, t: 2500 } as const
export function layeredOsz(): Buffer {
  return buildOsz17b(mapText('39g LAYERED', 939703, [`${LAYERED_MAP.x},${LAYERED_MAP.y},${LAYERED_MAP.t},1,2,${NO_SAMPLE}`]), '39g-layered.osu', 9000)
}

// ---------------------------------------------------------------------------------------------
// 光标皮肤：cursor 64 × 64 洋红圆盘、右缘一块绿色记号（转角靠记号的方位量）；cursormiddle 16 × 16 青；cursortrail 32 × 32 黄
// ---------------------------------------------------------------------------------------------

export const CURSOR_COLOUR = { disc: [255, 0, 255], marker: [0, 255, 0], middle: [0, 255, 255], trail: [255, 255, 0] } as const satisfies Record<string, Rgb>
export const CURSOR_DISC_PX = 64
export const CURSOR_MIDDLE_PX = 16
export const CURSOR_TRAIL_PX = 32

/** 洋红圆盘（直径 64，圆外透明）；右缘中段（x ∈ [50, 62)，y ∈ [26, 38)）是绿色记号，记号在圆内。 */
function markedDiscPng(): Buffer {
  const c = CURSOR_DISC_PX / 2
  return pngOf(CURSOR_DISC_PX, CURSOR_DISC_PX, (x, y) => {
    if (Math.hypot(x + 0.5 - c, y + 0.5 - c) > c) return [0, 0, 0, 0]
    const marker = x >= 50 && x < 62 && y >= 26 && y < 38
    const rgb = marker ? CURSOR_COLOUR.marker : CURSOR_COLOUR.disc
    return [rgb[0], rgb[1], rgb[2], 255]
  })
}

export function cursorSkinFiles(): Record<string, Buffer> {
  return {
    'cursor.png': markedDiscPng(),
    'cursormiddle.png': solidPng(CURSOR_MIDDLE_PX, CURSOR_MIDDLE_PX, CURSOR_COLOUR.middle),
    'cursortrail.png': solidPng(CURSOR_TRAIL_PX, CURSOR_TRAIL_PX, CURSOR_COLOUR.trail),
  }
}

// ---------------------------------------------------------------------------------------------
// 物件皮肤：命中圈（128 白方块吃连击色）、overlay（128 不透明深灰，盖住整个圈与数字）、approach（全透明）、滑条球
// ---------------------------------------------------------------------------------------------

export const OVERLAY_RGB = [24, 24, 24] as const satisfies Rgb
export const BALL_PX = 70
/** 球的三帧灰度：sliderb0 / sliderb1 / sliderb2（着色前）。 */
export const BALL_GREYS = [255, 170, 85] as const

function circleFiles(): Record<string, Buffer> {
  return {
    'hitcircle.png': solidPng(128, 128, [255, 255, 255]),
    'hitcircleoverlay.png': solidPng(128, 128, OVERLAY_RGB),
    'approachcircle.png': buildSolidColorPng(8, 8, [0, 0, 0, 0]),
  }
}

/** `frames = true`：sliderb0 / 1 / 2 三帧灰度；否则只有单张白色 `sliderb.png`。 */
export function objectsSkinFiles(frames: boolean): Record<string, Buffer> {
  const ball: Record<string, Buffer> = frames
    ? Object.fromEntries(BALL_GREYS.map((g, i) => [`sliderb${i}.png`, solidPng(BALL_PX, BALL_PX, [g, g, g])]))
    : { 'sliderb.png': solidPng(BALL_PX, BALL_PX, [255, 255, 255]) }
  return { ...circleFiles(), ...ball }
}
