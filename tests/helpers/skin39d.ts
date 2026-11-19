// 39d 号票专用测试夹具——osu! / taiko / mania 三模式共用。PNG 编解码与 `.osk`/`.osz` 打包手法
// 复制自 `tests/39b-imported-skin-gameplay.spec.ts`/`tests/helpers/skin39c-mania.ts`/
// `tests/helpers/skin39c-catch.ts` 同一套手写编码器（逐字同构，这里独立复制一份，不 import 任何
// 既有 spec/helper——CLAUDE.md「本仓不改」的既有文件所有权边界，见票面「地盘」）。只服务
// `tests/39d-*.spec.ts`，不供其它 spec 复用。

import { zipSync } from 'fflate'
import { deflateSync, inflateSync } from 'node:zlib'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'

// ---------------------------------------------------------------------
// 手写 PNG 编码/解码（与 36b/39b/39c 同一套，逐字复制）
// ---------------------------------------------------------------------

function crc32(buf: Buffer): number {
  let c: number
  const table: number[] = []
  for (let n = 0; n < 256; n++) {
    c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typeAndData), 0)
  return Buffer.concat([len, typeAndData, crc])
}

function ihdrChunk(w: number, h: number): Buffer {
  const ihdrData = Buffer.alloc(13)
  ihdrData.writeUInt32BE(w, 0)
  ihdrData.writeUInt32BE(h, 4)
  ihdrData[8] = 8 // bit depth
  ihdrData[9] = 6 // colour type 6 = RGBA
  ihdrData[10] = 0
  ihdrData[11] = 0
  ihdrData[12] = 0
  return chunk('IHDR', ihdrData)
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** 纯色（可带 alpha）PNG——用于「贴图自身显示尺寸参与计算」的非标准尺寸样例，与「贴图裁切」
 *  测试里的底色（无需边框图案的那一张，例如透明占位的另一层）。 */
export function buildSolidColorPng(w: number, h: number, rgba: [number, number, number, number]): Buffer {
  const ihdr = ihdrChunk(w, h)
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(w).fill(rgba).flat())])
  const raw = Buffer.concat(Array(h).fill(row))
  const idat = chunk('IDAT', deflateSync(raw))
  const iend = chunk('IEND', Buffer.alloc(0))
  return Buffer.concat([PNG_SIG, ihdr, idat, iend])
}

/** 39d 号票：裁切 vs 缩放测试用——外圈 `borderPx` 宽的边框色、中心方块另一种颜色，两者都不透明。
 *  裁到 `size - 2*borderPx` 见方时（官方 `WithMaximumSize` 语义：原生像素坐标系居中裁切，1:1
 *  显示），裁切结果应该是**纯中心色**，一点边框色都不剩；若实现退化成「整图缩放进小盒子」，
 *  边框色仍会按比例可见——与 `tests/helpers/skin39c-catch.ts` 的 `buildFramedSquarePng` 同一手法，
 *  独立复制（那份归 catch 的文件所有权）。 */
export function buildFramedSquarePng(size: number, borderPx: number, borderRgb: [number, number, number], centerRgb: [number, number, number]): Buffer {
  const ihdr = ihdrChunk(size, size)
  const rows: Buffer[] = []
  for (let y = 0; y < size; y++) {
    const isBorderY = y < borderPx || y >= size - borderPx
    const rowBytes: number[] = [0]
    for (let x = 0; x < size; x++) {
      const isBorderX = x < borderPx || x >= size - borderPx
      const rgb = isBorderY || isBorderX ? borderRgb : centerRgb
      rowBytes.push(rgb[0], rgb[1], rgb[2], 255)
    }
    rows.push(Buffer.from(rowBytes))
  }
  const raw = Buffer.concat(rows)
  const idat = chunk('IDAT', deflateSync(raw))
  const iend = chunk('IEND', Buffer.alloc(0))
  return Buffer.concat([PNG_SIG, ihdr, idat, iend])
}

/** 39d 修复轮 3：中心对称的分环贴图（外环 `ringWidthPx` 宽的环、内芯另一种颜色）——供**会旋转**的
 *  采样点用（大音符图标 `icon.rotation = (trackTimeMs/250)%(2π)`，`TaikoPlayfieldRenderer.ts:636`）：
 *  方框边图案旋转后会挪位，同心圆环旋转后不变。裁到 `~size*0.586` 见方时（45px 边框等价）外环被
 *  整块丢弃、只剩内芯。 */
export function buildConcentricRingsPng(size: number, ringWidthPx: number, ringRgb: [number, number, number], centerRgb: [number, number, number]): Buffer {
  const ihdr = ihdrChunk(size, size)
  const c = (size - 1) / 2
  const outerR = size / 2
  const innerR = outerR - ringWidthPx
  const rows: Buffer[] = []
  for (let y = 0; y < size; y++) {
    const rowBytes: number[] = [0]
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c)
      const rgb = d <= innerR ? centerRgb : ringRgb
      rowBytes.push(rgb[0], rgb[1], rgb[2], 255)
    }
    rows.push(Buffer.from(rowBytes))
  }
  const raw = Buffer.concat(rows)
  const idat = chunk('IDAT', deflateSync(raw))
  const iend = chunk('IEND', Buffer.alloc(0))
  return Buffer.concat([PNG_SIG, ihdr, idat, iend])
}

/** Chromium 截图固定用这个形状（8-bit、色彩类型 2/6、非隔行）——完整解码器，处理全部 5 种 PNG
 *  行内滤波类型（screenshot 是 Chromium 自己的编码器产出，不保证只用 filter 0）。 */
export function decodePng(buf: Buffer): { width: number; height: number; getPixel: (x: number, y: number) => [number, number, number, number] } {
  let offset = 8
  let width = 0
  let height = 0
  let colorType = 6
  const idatChunks: Buffer[] = []
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset)
    const type = buf.toString('ascii', offset + 4, offset + 8)
    const data = buf.subarray(offset + 8, offset + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      colorType = data[9]!
    } else if (type === 'IDAT') {
      idatChunks.push(Buffer.from(data))
    }
    offset += 12 + len
  }
  const channels = colorType === 2 ? 3 : 4
  const raw = inflateSync(Buffer.concat(idatChunks))
  const stride = width * channels
  const pixels = Buffer.alloc(height * stride)
  let prevRow = Buffer.alloc(stride)
  let rawOffset = 0
  for (let y = 0; y < height; y++) {
    const filterType = raw[rawOffset]!
    rawOffset += 1
    const row = Buffer.from(raw.subarray(rawOffset, rawOffset + stride))
    rawOffset += stride
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? row[x - channels]! : 0
      const b = prevRow[x]!
      const c = x >= channels ? prevRow[x - channels]! : 0
      let pred = 0
      if (filterType === 1) pred = a
      else if (filterType === 2) pred = b
      else if (filterType === 3) pred = Math.floor((a + b) / 2)
      else if (filterType === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      row[x] = (row[x]! + pred) & 0xff
    }
    row.copy(pixels, y * stride)
    prevRow = row
  }
  return {
    width,
    height,
    getPixel: (x: number, y: number) => {
      const i = y * stride + x * channels
      return [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!, channels === 4 ? pixels[i + 3]! : 255]
    },
  }
}

export function dataUriToBytes(dataUri: string): Uint8Array {
  const base64 = dataUri.slice(dataUri.indexOf(',') + 1)
  return Uint8Array.from(Buffer.from(base64, 'base64'))
}

// ---------------------------------------------------------------------
// 通用像素游程扫描——水平/垂直各一个，找「满足 isColour 的最长连续游程」，用于测量真实渲染出来的
// 贴图宽/高（比单点采样更抗噪：能分辨「尺寸算错但采样点仍落在贴图内」）。与
// `tests/39c-mania-skin.spec.ts` 的 `scanKeyStripRuns` 同一手法，泛化成水平/垂直通用、只找一条
// 最长游程（本票每次只有一个目标贴图，不像那边要同时切 4 列）。
// ---------------------------------------------------------------------

interface Decoded {
  readonly width: number
  readonly height: number
  readonly getPixel: (x: number, y: number) => [number, number, number, number]
}

/** 沿水平方向（固定 y，扫 x）找满足 `isColour` 的最长连续游程，返回 `{start,end}`（含端点，画布
 *  像素坐标）或 `null`（整行都没有）。`mergeGapPx` 容忍抗锯齿边缘造成的短暂断裂。 */
export function scanHorizontalRun(decoded: Decoded, y: number, xStart: number, xEnd: number, isColour: (p: [number, number, number, number]) => boolean, mergeGapPx = 2): { start: number; end: number } | null {
  let best: { start: number; end: number } | null = null
  let runStart: number | null = null
  let lastHit: number | null = null
  for (let x = xStart; x <= xEnd; x++) {
    const hit = isColour(decoded.getPixel(x, y))
    if (hit) {
      if (runStart === null) runStart = x
      lastHit = x
    } else if (runStart !== null && lastHit !== null && x - lastHit > mergeGapPx) {
      if (best === null || lastHit - runStart > best.end - best.start) best = { start: runStart, end: lastHit }
      runStart = null
      lastHit = null
    }
  }
  if (runStart !== null && lastHit !== null) {
    if (best === null || lastHit - runStart > best.end - best.start) best = { start: runStart, end: lastHit }
  }
  return best
}

/** 沿竖直方向（固定 x，扫 y）找满足 `isColour` 的最长连续游程——`scanHorizontalRun` 的转置版，
 *  供 mania 下落音符（高度是本票要测的量）使用。 */
export function scanVerticalRun(decoded: Decoded, x: number, yStart: number, yEnd: number, isColour: (p: [number, number, number, number]) => boolean, mergeGapPx = 2): { start: number; end: number } | null {
  let best: { start: number; end: number } | null = null
  let runStart: number | null = null
  let lastHit: number | null = null
  for (let y = yStart; y <= yEnd; y++) {
    const hit = isColour(decoded.getPixel(x, y))
    if (hit) {
      if (runStart === null) runStart = y
      lastHit = y
    } else if (runStart !== null && lastHit !== null && y - lastHit > mergeGapPx) {
      if (best === null || lastHit - runStart > best.end - best.start) best = { start: runStart, end: lastHit }
      runStart = null
      lastHit = null
    }
  }
  if (runStart !== null && lastHit !== null) {
    if (best === null || lastHit - runStart > best.end - best.start) best = { start: runStart, end: lastHit }
  }
  return best
}

/** 沿水平方向找「最左命中像素」到「最右命中像素」的跨度——允许中间有不满足 `isColour` 的间断
 *  （不要求连续），供真正的**圆形**多层渐变贴图（默认皮肤 `hitcircleBody()`：四层同心圆，命中圈
 *  正中心还叠着连击数字）使用——那种情形下沿圆心那一行扫描会穿过"数字/不同渐变层"造成的真实
 *  颜色间断，但整体轮廓的最左最右两个边缘依然精确，`scanHorizontalRun` 的"最长连续游程"逻辑在
 *  这种情形下会把间断当成两段更短的游程，量出腰斩的假直径（云端实测过，见 `.tmp/39d-fix-r1.md`）。
 *  只在明确知道目标形状本身没有多个不相邻的同色色块时使用——不然会把画面上任何两个分散的匹配点
 *  之间的距离都算成"跨度"，量出虚高的假象。 */
export function scanHorizontalSpan(decoded: Decoded, y: number, xStart: number, xEnd: number, isColour: (p: [number, number, number, number]) => boolean): { start: number; end: number } | null {
  let start: number | null = null
  let end: number | null = null
  for (let x = xStart; x <= xEnd; x++) {
    if (isColour(decoded.getPixel(x, y))) {
      if (start === null) start = x
      end = x
    }
  }
  return start !== null && end !== null ? { start, end } : null
}

// ---------------------------------------------------------------------
// osu! 夹具
// ---------------------------------------------------------------------

export const OSU_CIRCLE = { x: 256, y: 192, timeMs: 800 }
/** 与 `tests/39b-imported-skin-gameplay.spec.ts` 同一套 CS/AR/OD 配方（`CIRCLE_SAFE_SCREENSHOT_TARGET_MS`
 *  推导见该文件头注释：AR=9 ⇒ preemptMs=600、fadeInMs=400，命中圈在 600ms 时已完全淡入；
 *  OD=0 ⇒ meh 半宽 199.5ms，判定窗口到 999.5 才关闭）——本票复用同一个安全采样点，不用重新推导。 */
export const OSU_SAFE_SCREENSHOT_TARGET_MS = 605

/** 39d 修复轮 3：`extraGeneral` 可选，用于向 `skin.ini` 的 `[General]` 段追加额外的键（如
 *  `AllowSliderBallTint: 1`）——既有调用方不传即保持原样，向后兼容。 */
export function buildOsuSkinOsk(
  files: Record<string, Buffer>,
  comboColour: [number, number, number],
  extraGeneral: Record<string, string | number> = {},
): Buffer {
  const extraLines = Object.entries(extraGeneral)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n')
  const skinIni = `[General]\nName: 39d osu Fixture Skin\nAuthor: 39d\n${extraLines ? extraLines + '\n' : ''}\n[Colours]\nCombo1: ${comboColour.join(',')}\n`
  const zipFiles: Record<string, Uint8Array> = { 'skin.ini': new TextEncoder().encode(skinIni) }
  for (const [name, buf] of Object.entries(files)) zipFiles[name] = new Uint8Array(buf)
  return Buffer.from(zipSync(zipFiles))
}

export function buildOsuFixtureOsz(): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:39d osu Fixture
TitleUnicode:39d osu Fixture
Artist:39d
ArtistUnicode:39d
Creator:39d
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-39401

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${OSU_CIRCLE.x},${OSU_CIRCLE.y},${OSU_CIRCLE.timeMs},5,0,0:0:0:0:
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 3000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-39d-osu.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

/** 39d 修复轮 2：滑条球/反向箭头夹具——独立于 `buildOsuFixtureOsz`（那份只有一个普通命中圈，没有
 *  `[TimingPoints]`）。直线滑条 `(SLIDER_START.x,SLIDER_START.y)` → `(+SLIDER_LENGTH,同 y)`，
 *  `slides:2`（一次折返，尾端产生一个反向箭头）。速度公式（`src/modes/osu/sliderObjects.ts:105-109`
 *  `buildSliderModel`，本文件独立按同一份官方公式重算，不 import 生产代码）：
 *  `velocity = 100*SliderMultiplier/beatLength`（`difficultyPoint.sliderVelocity` 默认 1，
 *  `precisionAdjustedBeatLength(1,500)=500`，无额外历史误差）；每个 span 的时长
 *  `spanDuration = SLIDER_LENGTH/velocity`。 */
export const OSU_SLIDER = {
  start: { x: 64, y: 192 },
  length: 350,
  timeMs: 800,
  sliderMultiplier: 1.4,
  beatLength: 500,
  slides: 2,
}

/** 39d 修复轮 3（本机续作）：转盘夹具——独立于 `buildOsuFixtureOsz`/`buildOsuSliderFixtureOsz`
 *  （两者都没有转盘物件）。`osu file format` 转盘行 `x,y,time,type,hitSound,endTime`——`type` 只需
 *  置位 `HIT_OBJECT_SPINNER`（`src/beatmap/parser.ts:53` `1<<3=8`），`x,y` 会被解析器强制改写成
 *  `256,192`（`parser.ts:739` `x:256,y:192`，转盘位置官方本就恒定画面中心，不读谱面行的原始值），
 *  这里写的 `256,192` 只是占位、不影响结果。`AR=9` 沿用 `OSU_CIRCLE`/`OSU_SLIDER` 同一套配方
 *  ⇒ `preemptMs=600`（`OsuRuleset.ts` 与命中圈同一条 AR→preempt 曲线，本文件其它转盘常量已排除
 *  重新推导 AR 曲线本身——只是复用同一个已知输入）；转盘 `alpha` 在 `trackTimeMs>=startTime` 之后
 *  恒为 1（`OsuPlayfieldRenderer.ts:400`），不需要精确摸淡入曲线，`startMs+500` 留了远超
 *  一帧的安全余量。 */
export const OSU_SPINNER = { startMs: 1000, endMs: 4000 }
export const OSU_SPINNER_SAFE_SCREENSHOT_TARGET_MS = OSU_SPINNER.startMs + 500

export function buildOsuSpinnerFixtureOsz(): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:39d osu Spinner Fixture
TitleUnicode:39d osu Spinner Fixture
Artist:39d
ArtistUnicode:39d
Creator:39d
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-39405

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
256,192,${OSU_SPINNER.startMs},8,0,${OSU_SPINNER.endMs}
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 5000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-39d-osu-spinner.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

export function buildOsuSliderFixtureOsz(): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:39d osu Slider Fixture
TitleUnicode:39d osu Slider Fixture
Artist:39d
ArtistUnicode:39d
Creator:39d
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-39404

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:${OSU_SLIDER.sliderMultiplier}
SliderTickRate:1

[TimingPoints]
0,${OSU_SLIDER.beatLength},4,2,0,50,1,0

[HitObjects]
${OSU_SLIDER.start.x},${OSU_SLIDER.start.y},${OSU_SLIDER.timeMs},2,0,L|${OSU_SLIDER.start.x + OSU_SLIDER.length}:${OSU_SLIDER.start.y},${OSU_SLIDER.slides},${OSU_SLIDER.length}
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 4000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-39d-osu-slider.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

/** 39d 修复轮 3（本机续作）：滑条头/尾贴图专属夹具——独立于 `buildOsuSliderFixtureOsz`
 *  （那份 `slides:2` 会让尾端折回起点，与头重叠在同一坐标，量不出两者各自的贴图），这里改用
 *  `slides:1`（单程，无折返，头尾落在不同坐标）。速度公式与 `OSU_SLIDER` 同一份官方公式独立重算
 *  （`velocity=100*SliderMultiplier/beatLength`）：`velocity=100*1.4/500=0.28` osu-px/ms，
 *  `spanDuration=length/velocity=350/0.28=1250ms`，`slides:1` ⇒ 总时长=1250ms ⇒
 *  `endTime=800+1250=2050`。`approachRate=8` ⇒ `preempt=750`、`TimeFadeIn=400`（`OsuHitObject.cs:180`）。
 *  `sampleTimeMs=750`：头 `appearAt=800-750=50`、`50+400=450` 起完全淡入；早于头自身的判定时刻 800，
 *  也早于球/跟随圈/折返箭头的显示起点（同为 800）⇒ 这一刻只有头/尾两个圆圈，没有别的部件混进采样。
 *  尾照官方 `ApplyRepeatFadeIn`（`DrawableSliderTail.cs:89` → `DrawableOsuHitObject.cs:155-171`）：
 *  第一个尾从滑条出现时刻 50 起（`SliderEndCircle.cs:40-44`），蛇形生长默认开（`OsuRulesetConfigManager.cs:20`）
 *  ⇒ 先延后 `preempt/3=250`，再淡入 400 ⇒ 700 起完全不透明，750 时两端都是满不透明度。
 *  AR 原为 9（preempt 600）：尾要到 `200+200+400=800` 才淡满，头判定之前没有两端都不透明的时刻
 *  （17f 照官方补上尾的淡入后，750 时尾只有 0.875）。本文件全程不发指针事件，尾不会被判定。 */
export const OSU_SLIDER_HEADTAIL = {
  start: { x: 64, y: 192 },
  end: { x: 414, y: 192 }, // start.x + length
  length: 350,
  timeMs: 800,
  sliderMultiplier: 1.4,
  beatLength: 500,
  approachRate: 8,
  slides: 1,
  sampleTimeMs: 750,
}

export function buildOsuSliderHeadTailFixtureOsz(): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:39d osu Slider Head Tail Fixture
TitleUnicode:39d osu Slider Head Tail Fixture
Artist:39d
ArtistUnicode:39d
Creator:39d
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-39407

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:${OSU_SLIDER_HEADTAIL.approachRate}
SliderMultiplier:${OSU_SLIDER_HEADTAIL.sliderMultiplier}
SliderTickRate:1

[TimingPoints]
0,${OSU_SLIDER_HEADTAIL.beatLength},4,2,0,50,1,0

[HitObjects]
${OSU_SLIDER_HEADTAIL.start.x},${OSU_SLIDER_HEADTAIL.start.y},${OSU_SLIDER_HEADTAIL.timeMs},2,0,L|${OSU_SLIDER_HEADTAIL.end.x}:${OSU_SLIDER_HEADTAIL.end.y},${OSU_SLIDER_HEADTAIL.slides},${OSU_SLIDER_HEADTAIL.length}
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 4000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-39d-osu-slider-headtail.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

// ---------------------------------------------------------------------
// taiko 夹具
// ---------------------------------------------------------------------

export const TAIKO_HIT = { timeMs: 2000 }

export function buildTaikoSkinOsk(taikohitcirclePng: Buffer): Buffer {
  return buildTaikoSkinOskFiles({ 'taikohitcircle.png': taikohitcirclePng })
}

/** 39d 修复轮 2：多文件版本——overlay（`taikohitcircleoverlay.png`）/大鼓（`taikobigcircle.png`/
 *  `taikobigcircleoverlay.png`）测试需要同时放多张贴图进同一份皮肤，`buildTaikoSkinOsk` 单文件
 *  签名不够用，加这个通用版本（前者改为委托它，行为不变）。 */
export function buildTaikoSkinOskFiles(files: Record<string, Buffer>): Buffer {
  const skinIni = `[General]\nName: 39d taiko Fixture Skin\nAuthor: 39d\n\n`
  const zipFiles: Record<string, Uint8Array> = { 'skin.ini': new TextEncoder().encode(skinIni) }
  for (const [name, buf] of Object.entries(files)) zipFiles[name] = new Uint8Array(buf)
  return Buffer.from(zipSync(zipFiles))
}

export function buildTaikoFixtureOsz(options?: { strong?: boolean }): Buffer {
  // 39d 修复轮 2：`hitSound` 位 4 = Finish（`resolveIsStrong`，`src/modes/taiko/convert.ts:90-92`
  // `samples.some(s => s.name === 'hitfinish')`——本仓解析器把 hitSound 位翻成具名 sample，Finish
  // 位对应 'hitfinish'）——大鼓（strong note）测试要用，默认（不传参）保持原来的 hitSound=0，不影响
  // round 1 既有用例。
  const hitSound = options?.strong ? 4 : 0
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 1

[Metadata]
Title:39d taiko Fixture
TitleUnicode:39d taiko Fixture
Artist:39d
ArtistUnicode:39d
Creator:39d
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-39402

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
256,192,${TAIKO_HIT.timeMs},1,${hitSound},0:0:0:0:
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 4000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-39d-taiko.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

/** 39d 修复轮 3：滑条→鼓连打（drumroll）夹具。taiko 模式下**任何**滑条物件被转成 drumroll
 *  （`src/modes/taiko/convert.ts:205-229`），所以复用 osu 版滑条行语法、只把 `Mode` 改成 1。
 *
 *  单物件、采样时刻取滑条起点本身（`timeMs`）：`renderDrumRoll`（`TaikoPlayfieldRenderer.ts:587-610`）
 *  里 `startX = hitTargetX + (obj.time - trackTimeMs)*…`，`trackTimeMs === obj.time` 时 startX 恒等于
 *  `hitTargetX`（与画布宽高比无关），body 左对齐从判定线往右画一条长条，左边缘位置确定。 */
export const TAIKO_DRUMROLL = {
  x: 128,
  y: 192,
  length: 300,
  timeMs: 2000,
  sliderMultiplier: 1.4,
  beatLength: 500,
}

export function buildTaikoDrumRollFixtureOsz(): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 1

[Metadata]
Title:39d taiko DrumRoll Fixture
TitleUnicode:39d taiko DrumRoll Fixture
Artist:39d
ArtistUnicode:39d
Creator:39d
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-39409

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:${TAIKO_DRUMROLL.sliderMultiplier}
SliderTickRate:1

[TimingPoints]
0,${TAIKO_DRUMROLL.beatLength},4,2,0,50,1,0

[HitObjects]
${TAIKO_DRUMROLL.x},${TAIKO_DRUMROLL.y},${TAIKO_DRUMROLL.timeMs},2,0,L|${TAIKO_DRUMROLL.x + TAIKO_DRUMROLL.length}:${TAIKO_DRUMROLL.y},1,${TAIKO_DRUMROLL.length}
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 5000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-39d-taiko-drumroll.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

/** 39d 修复轮 3：转盘→大音符（swell）夹具，同理单物件。采样时刻 `startMs + 500`：此时
 *  `trackTime >= obj.time` ⇒ `clampedX = hitTargetX`（`renderSwell` `:625` 原地不动）、且
 *  `fadeOut = 0` ⇒ `container.alpha = 1`（`:639`，未判定）——图标不透明、位置确定。 */
export const TAIKO_SWELL = { startMs: 2000, endMs: 5000 }
export const TAIKO_SWELL_SAMPLE_MS = TAIKO_SWELL.startMs + 500

export function buildTaikoSwellFixtureOsz(): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 1

[Metadata]
Title:39d taiko Swell Fixture
TitleUnicode:39d taiko Swell Fixture
Artist:39d
ArtistUnicode:39d
Creator:39d
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-39410

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
256,192,${TAIKO_SWELL.startMs},8,0,${TAIKO_SWELL.endMs}
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 6000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-39d-taiko-swell.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

// ---------------------------------------------------------------------
// mania 夹具
// ---------------------------------------------------------------------

/** `[TimingPoints]` 唯一一个未继承点：time=0，beatLength=500（120bpm）。物件时间取这个的整数倍
 *  时，`closestBeatDivisor` 恒返回 1（`beatDivisorColour.ts` 的 `DIVISOR_TINT.get(1)=0xffffff`）——
 *  时值染色是白色 tint（乘 255 无操作），夹具贴图颜色可以直接读，不用再叠一层 tint 换算。 */
export const MANIA_TIMING_BEAT_LENGTH_MS = 500
export const MANIA_TAP_TIME_MS = 4000 // 8 beats after 0
export const MANIA_KEYS = 4

export function buildManiaSkinOsk(files: Record<string, Buffer>): Buffer {
  const skinIni = `[General]\nName: 39d mania Fixture Skin\nAuthor: 39d\n\n`
  const zipFiles: Record<string, Uint8Array> = { 'skin.ini': new TextEncoder().encode(skinIni) }
  for (const [name, buf] of Object.entries(files)) zipFiles[name] = new Uint8Array(buf)
  return Buffer.from(zipSync(zipFiles))
}

/** 单个音符（默认 column 0，x=64——CircleSize=4 时 512/4=128 一列，列 0 中心 x=64，与
 *  `tests/helpers/skin39c-mania.ts` 的 `buildManiaFixtureOsz` 同一约定）落在整拍网格上。
 *  39d 修复轮 2：`options.noteX` 可以指定别的列（列映射是 `floor(x*columns/512)`，与皮肤
 *  `[Mania]` 段声明的**视觉**列宽无关——那是两条独立的东西，`MinimumColumnWidth` 回落测试要把
 *  音符放在"自身列宽 ≠ 全局最小列宽"的列上才能分辨，默认不传参保持 round 1 既有用例不变）。 */
export function buildManiaFixtureOsz(options?: { noteX?: number }): Buffer {
  const noteX = options?.noteX ?? 64
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 3

[Metadata]
Title:39d mania Fixture
TitleUnicode:39d mania Fixture
Artist:39d
ArtistUnicode:39d
Creator:39d
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-39403

[Difficulty]
HPDrainRate:5
CircleSize:${MANIA_KEYS}
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,${MANIA_TIMING_BEAT_LENGTH_MS},4,2,0,50,1,0

[HitObjects]
${noteX},192,${MANIA_TAP_TIME_MS},1,0,0:0:0:0:
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 6000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-39d-mania.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

/** 39d 修复轮 3（本机续作）：hold note（mania long note）夹具——`buildManiaFixtureOsz` 只有 tap，
 *  N2/回落链两条守护缺口都需要真实 hold。格式 `x,y,time,type,hitSound,endTime:extras`——`type` 只需
 *  置位 `HIT_OBJECT_HOLD`（`src/beatmap/parser.ts:55` `1<<7=128`，**不**叠加 circle 位，解析器按
 *  `if/else if` 链逐位判断，先查 circle/slider/spinner 都不中才落到 hold 分支）；`endTime:extras`
 *  的 `extras` 字段格式（`sampleSet:additions:customIndex:volume:filename`）与真实社区谱面一致，
 *  抄自本仓另一处已验证能被解析器接受的夹具行（`448,192,0,128,0,500:0:0:0:0:`，同一 `readCustomSampleBanks` 路径，`parser.ts:751-758`）。
 *  `headTimeMs`/`tailTimeMs` 都是 `MANIA_TIMING_BEAT_LENGTH_MS`(500) 的整数倍 ⇒ `closestBeatDivisor`
 *  在两个端点都恒为 1 ⇒ 整条 hold 的时值染色 tint 恒为白（`ManiaPlayfieldRenderer.ts:317`
 *  按 `objectTime(o)` 只取一次，头尾共用同一个 tint），贴图颜色可以直接读，不需要再叠一层换算——
 *  与 `buildManiaFixtureOsz` 头注释同一个前提。 */
export const MANIA_HOLD_HEAD_TIME_MS = 4000 // 8 beats，与 MANIA_TAP_TIME_MS 同一个安全值
export const MANIA_HOLD_TAIL_TIME_MS = 5000 // 10 beats，头尾间隔 2 拍（1000ms），足够在画面上分开测量

export function buildManiaHoldFixtureOsz(options?: { noteX?: number; headTimeMs?: number; tailTimeMs?: number }): Buffer {
  const noteX = options?.noteX ?? 64
  const headTimeMs = options?.headTimeMs ?? MANIA_HOLD_HEAD_TIME_MS
  const tailTimeMs = options?.tailTimeMs ?? MANIA_HOLD_TAIL_TIME_MS
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 3

[Metadata]
Title:39d mania Hold Fixture
TitleUnicode:39d mania Hold Fixture
Artist:39d
ArtistUnicode:39d
Creator:39d
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-39406

[Difficulty]
HPDrainRate:5
CircleSize:${MANIA_KEYS}
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,${MANIA_TIMING_BEAT_LENGTH_MS},4,2,0,50,1,0

[HitObjects]
${noteX},192,${headTimeMs},128,0,${tailTimeMs}:0:0:0:0:
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 7000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-39d-mania-hold.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}
