// 17b S3 端到端的夹具与页面侧 helper：osu 游玩反馈（摇晃、跟随点、kiai、miss、转盘 RPM、判定层、跟随圈四态、内置命中圈）。
//
// 纪律（照 22h4 / 19f 的做法）：
//   1. 谱面全是自造的合成谱（纯 ASCII，MIT 可提交），音频用 `synthSoundDataUri`；从真实入口（首页 → 选歌导入 `.osz` → 开始）进游玩。
//   2. 读的是钩子 `window.__owOsuFeedback()`（`src/modes/osu/osuFeedbackStats.ts`）里渲染器这一帧真正写进 Pixi 节点的值；
//      **预测值只用本文件自己的公式**（从官方源码逐条重写，每个函数注了出处，`pinned-b11b274d`），不 import 产品里的曲线函数。
//      产品代码只出现两处：`createOsuPlayfieldTransform`（osu!px ↔ 画布像素的唯一换算点，只做坐标换算）和 `HitResult`（枚举值）。
//   3. 时间：暂停态 seek（`seekPaused`，精确定格）读静态量；要真实输入的（摇晃、判定、转盘、跟随圈）在页内用 rAF 逐帧采样整段，
//      每个样本带渲染器自己收到的谱面时间 `trackTimeMs`，预测用它，不用墙钟。
//   4. 浮点：Pixi 的 `width` 等是 float32，比较容差按这个取。

import { expect, type Page, type TestInfo } from '@playwright/test'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../../src/engine/PlayfieldTransform.ts'
import type { OsuFeedbackSnapshot } from '../../src/modes/osu/osuFeedbackStats.ts'
import { disableBreakLighten } from './catch19f-page'
import { gotoSongSelect } from './navigation'
import { closeSongSelectMods } from './songSelect43d'
import { installTrackTimeCapture } from './trackTime'
import { seekToTrackTime, waitForGameplayPlaying, waitUntilTrackTime } from './gameplayReady'
import { parkPointerOffLoaderColumn } from './loaderPointer'

export type { OsuFeedbackSnapshot }

// ───────────────────────────────────────────────────────────────────────────────────────────
// 官方常数与公式（本文件自己重写；出处写在每条后面）
// ───────────────────────────────────────────────────────────────────────────────────────────

/** `LegacyRulesetExtensions.cs:46-60`：Scale = (1 − 0.7·(CS−5)/5)/2 × 1.00041（`OsuHitObject` 用 applyFudge = true）。CS 5 时 0.500205。 */
export function hitObjectScale(cs: number): number {
  return ((1 - (0.7 * (cs - 5)) / 5) / 2) * 1.00041
}

const clamp01 = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x)
/** `DefaultEasingFunction.cs`：OutQuint、InQuint、InQuad、OutQuad、OutSine、InOutSine、InSine。 */
export const outQuint = (p: number): number => 1 - Math.pow(1 - clamp01(p), 5)
export const inQuint = (p: number): number => Math.pow(clamp01(p), 5)
export const inQuad = (p: number): number => Math.pow(clamp01(p), 2)
export const outQuad = (p: number): number => 1 - Math.pow(1 - clamp01(p), 2)
const outSine = (p: number): number => Math.sin((clamp01(p) * Math.PI) / 2)
const inOutSine = (p: number): number => 0.5 - 0.5 * Math.cos(Math.PI * clamp01(p))
const inSine = (p: number): number => 1 - Math.cos((clamp01(p) * Math.PI) / 2)

/**
 * 摇晃的 X 位移（单位振幅 = 1，乘振幅即得像素），`dtMs` = 距这一下按下的毫秒数。`DrawableExtensions.cs:19-36`，`shakeDuration` = 30
 * （`DrawableHitCircle.cs:72-75` 的 `ShakeDuration = 30`），`maximumLength` 不传，走满四段：
 *   MoveToX(+1, 15, OutSine)；MoveToX(−1, 30, InOutSine)；MoveToX(+1, 30, InOutSine)；MoveToX(−1, 30, InOutSine)；MoveToX(0, 15, InSine)，共 120 ms。
 */
export function officialShakeUnit(dtMs: number): number {
  if (dtMs <= 0) return 0
  if (dtMs < 15) return outSine(dtMs / 15)
  if (dtMs < 45) return 1 + (-1 - 1) * inOutSine((dtMs - 15) / 30)
  if (dtMs < 75) return -1 + (1 - -1) * inOutSine((dtMs - 45) / 30)
  if (dtMs < 105) return 1 + (-1 - 1) * inOutSine((dtMs - 75) / 30)
  if (dtMs < 120) return -1 + (0 - -1) * inSine((dtMs - 105) / 15)
  return 0
}
/** `DrawableExtensions.cs:19` 的 `shakeMagnitude = 8`。 */
export const SHAKE_MAGNITUDE_OSU = 8
export const SHAKE_TOTAL_MS = 120

/**
 * kiai 闪光（`KiaiFlash.cs:16-42`：`fade_length = 80`、`flash_opacity = 0.25`、`EarlyActivationMilliseconds = 80`、Additive）。
 * 一个 kiai 拍：拍点前 80 ms 起 FadeTo(0.25, 80, OutQuint)；拍点处到峰值；随后 FadeOut(max(80, 拍长 − 80), OutSine)。
 * 本函数只覆盖「上一拍的淡出在 b − 80 已走完」的情形（拍长 ≥ 160 时成立）：`tMs` 在 [b − 80, b + 拍长 − 80) 内。
 */
export function officialKiaiAlpha(tMs: number, beatMs: number, beatLengthMs: number): number {
  if (tMs < beatMs - 80) return 0
  if (tMs < beatMs) return 0.25 * outQuint((tMs - (beatMs - 80)) / 80)
  const span = Math.max(80, beatLengthMs - 80)
  return 0.25 * (1 - outSine((tMs - beatMs) / span))
}

/** `ArgonJudgementPiece.cs:46-93` 的命中本体：FadeOutFromOne(800) 线性；文字 FadeInFromZero(300, OutQuint)、ScaleTo(1.2, 1800, OutQuint)。 */
export function officialHitText(dtMs: number): { alpha: number; scale: number } {
  return { alpha: (1 - clamp01(dtMs / 800)) * outQuint(dtMs / 300), scale: 1 + 0.2 * outQuint(dtMs / 1800) }
}
/** 同文件 miss 分支：FadeOutFromOne(800)；ScaleTo(1.6) 再 ScaleTo(1, 100, In)；下移 100（800 ms InQuint）；旋转 40°（800 ms InQuint）。 */
export function officialMissText(dtMs: number): { alpha: number; scale: number; offsetY: number; rotationDeg: number } {
  return { alpha: 1 - clamp01(dtMs / 800), scale: 1.6 - 0.6 * inQuad(dtMs / 100), offsetY: 100 * inQuint(dtMs / 800), rotationDeg: 40 * inQuint(dtMs / 800) }
}
/** `ArgonJudgementPiece.cs:RingExplosion`：整体 FadeOutFromOne(1000, OutQuint)；每个环从 0.3 × 距离 MoveTo 终点（600 ms OutQuint）。 */
export function officialRingAlpha(dtMs: number): number {
  return 1 - outQuint(dtMs / 1000)
}
export function officialRingRatio(dtMs: number): number {
  return 0.3 + 0.7 * outQuint(dtMs / 600)
}
/** RingExplosion 的环数与行程：Meh 3 小环、travel 52 × 0.3；Ok 4 小环、× 0.6；Great 4 小环 + 4 大环、× 1。小环 9、大环 14。 */
export const RING_SPEC = {
  meh: { count: 3, travel: 52 * 0.3 },
  ok: { count: 4, travel: 52 * 0.6 },
  great: { count: 8, travel: 52 },
} as const
export const RING_SMALL_SIZE = 9
export const RING_LARGE_SIZE = 14

/** `ArgonJudgementPieceSliderTickMiss.cs`：ScaleTo(1.4)，ScaleTo(1, 150, Out)；FadeOutFromOne(600)；直径 `ArgonSliderScorePoint.SIZE` = 12。 */
export function officialTickMissDot(dtMs: number): { alpha: number; scale: number } {
  return { alpha: 1 - clamp01(dtMs / 600), scale: 1.4 - 0.4 * outQuad(dtMs / 150) }
}
export const TICK_MISS_DOT_SIZE_OSU = 12

/** `ArgonMainCirclePiece.cs:27`：BORDER_THICKNESS = 128 × 2/58；`:195` 命中后边框外径 ResizeTo(128 × 0.8 + BORDER_THICKNESS, 400, OutElasticHalf)。 */
export const ARGON_CIRCLE_SIZE = 128
export const ARGON_BORDER_THICKNESS = ARGON_CIRCLE_SIZE * (2 / 58)
/** framework `OutElasticHalf`：2^(−10p)·sin((0.5p − 0.075)·2π/0.3) + 1 − 2^(−10)·0.5·p（`DefaultEasingFunction.cs`）。 */
export function outElasticHalf(p: number): number {
  const q = clamp01(p)
  if (q >= 1) return 1
  return Math.pow(2, -10 * q) * Math.sin(((0.5 * q - 0.075) * (2 * Math.PI)) / 0.3) + 1 - Math.pow(2, -10) * 0.5 * q
}
export function officialBorderSizeOsu(dtMs: number): number {
  const target = ARGON_CIRCLE_SIZE * 0.8 + ARGON_BORDER_THICKNESS
  return ARGON_CIRCLE_SIZE + (target - ARGON_CIRCLE_SIZE) * outElasticHalf(dtMs / 400)
}

/** `ArgonFollowCircle.cs:62-101`：按下 scale → 2.4、alpha → 1（300 ms OutQuint）；松开 scale → 2.88、alpha → 0（150）；结束 scale → 1（300）、alpha → 0（150）；tick 脉冲 2.4 → 2.592（40）→ 2.4（200）。 */
export const FOLLOW_AREA = 2.4

// ───────────────────────────────────────────────────────────────────────────────────────────
// 夹具（合成谱，纯 ASCII）
// ───────────────────────────────────────────────────────────────────────────────────────────

interface MapSpec {
  readonly title: string
  readonly setId: number
  readonly cs?: number
  readonly ar?: number
  readonly od?: number
  readonly hp?: number
  readonly timing: readonly string[]
  readonly objects: readonly string[]
}

function osuText(m: MapSpec): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:${m.title}
TitleUnicode:${m.title}
Artist:17b
ArtistUnicode:17b
Creator:17b
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${m.setId}

[Difficulty]
HPDrainRate:${m.hp ?? 0}
CircleSize:${m.cs ?? 5}
OverallDifficulty:${m.od ?? 5}
ApproachRate:${m.ar ?? 5}
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
${m.timing.join('\n')}

[HitObjects]
${m.objects.join('\n')}
`
}

export function buildOsz17b(text: string, fileName: string, audioMs: number): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: audioMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [fileName]: new TextEncoder().encode(text), 'audio.wav': wavBytes }))
}

/** 画面物件：CS 5、AR 5、OD 5；`type` 的第 0 位圆、第 1 位滑条、第 2 位新连击、第 3 位转盘。 */
const NO_SAMPLE = '0:0:0:0:'

/**
 * E1 摇晃。圆 A(1000)、B(1500) 相距 200，不堆叠。
 *   - 在 900 按 B：A 没判且比 B 早，note lock 挡回（`StartTimeOrderedHitPolicy.cs:46-50`）；
 *   - 在 3000 按 C(4000)：离 C 的时间窗还很远（早于 miss 窗），`result == None`，「太早」（`:51-52`）；
 *   - 在 5600 按滑条头（6400）：D(6000) 没判且比它早，note lock 挡回；滑条头被拒时滑条身体一起摇（`DrawableSliderHead.cs:75-79`）。
 */
export const SHAKE_MAP = {
  aTimeMs: 1000,
  bTimeMs: 1500,
  cTimeMs: 4000,
  dTimeMs: 6000,
  sliderTimeMs: 6400,
  pressB: { x: 300, y: 100, atMs: 900 },
  pressC: { x: 350, y: 300, atMs: 3000 },
  pressHead: { x: 300, y: 250, atMs: 5600 },
} as const
export function shakeOsz(): Buffer {
  const text = osuText({
    title: '17b SHAKE',
    setId: 917101,
    timing: ['0,500,4,1,1,100,1,0'],
    objects: [
      `100,100,1000,5,0,${NO_SAMPLE}`,
      `300,100,1500,1,0,${NO_SAMPLE}`,
      `350,300,4000,5,0,${NO_SAMPLE}`,
      `120,300,6000,5,0,${NO_SAMPLE}`,
      `300,250,6400,2,0,L|450:250,1,150`,
    ],
  })
  return buildOsz17b(text, '17b-shake.osu', 14000)
}

/** E2 跟随点：A(1000, 新连击)、B(1800)、C(2600, 新连击)。A→B 之间 4 个点；B→C 因 C 是新连击不连（`FollowPointLifetimeEntry.cs:82`）。 */
export const FOLLOW_MAP = { a: { x: 100, y: 100, t: 1000 }, b: { x: 300, y: 100, t: 1800 }, c: { x: 400, y: 300, t: 2600 } } as const
export function followOsz(): Buffer {
  const text = osuText({
    title: '17b FOLLOW',
    setId: 917102,
    timing: ['0,500,4,1,1,100,1,0'],
    objects: [`100,100,1000,5,0,${NO_SAMPLE}`, `300,100,1800,1,0,${NO_SAMPLE}`, `400,300,2600,5,0,${NO_SAMPLE}`],
  })
  return buildOsz17b(text, '17b-follow.osu', 12000)
}

/**
 * E3 kiai：红线 600 ms 一拍；2000 起是第二条红线、带 kiai 标志（effects 位 0）。拍点 2000 + 600n。
 * AR 0（preempt 1800）的圆间隔 1000 ms，任何读数时刻至少有一个圆在场（kiai 光是圆身上的一层）。圆的位置错开，不堆叠。
 */
export const KIAI_MAP = { kiaiStartMs: 2000, beatLengthMs: 600 } as const
export function kiaiOsz(): Buffer {
  const times = [2500, 3500, 4500, 5500, 6500, 7500]
  const text = osuText({
    title: '17b KIAI',
    setId: 917103,
    ar: 0,
    timing: ['0,600,4,1,1,100,1,0', '2000,600,4,1,1,100,1,1'],
    objects: times.map((t, i) => `${100 + 60 * i},150,${t},${i === 0 ? 5 : 1},0,${NO_SAMPLE}`),
  })
  return buildOsz17b(text, '17b-kiai.osu', 14000)
}

/** E4 miss：圆 M(1500)；滑条 SL 头在 3500，一段 300 px（1071 ms，终点 4571），中间一个 tick。都不按，自然 miss。 */
export const MISS_MAP = { circleMs: 1500, circle: { x: 200, y: 200 }, sliderMs: 3500, slider: { x: 100, y: 300 } } as const
export function missOsz(): Buffer {
  const text = osuText({
    title: '17b MISS',
    setId: 917104,
    timing: ['0,500,4,1,1,100,1,0'],
    objects: [`200,200,1500,5,0,${NO_SAMPLE}`, `100,300,3500,6,0,L|400:300,1,300`],
  })
  return buildOsz17b(text, '17b-miss.osu', 14000)
}

/** E5 转盘：1000–8000，中心 (256, 192)。 */
export const SPIN_MAP = { startMs: 1000, endMs: 8000 } as const
export function spinOsz(): Buffer {
  const text = osuText({
    title: '17b SPIN',
    setId: 917105,
    timing: ['0,500,4,1,1,100,1,0'],
    objects: [`256,192,1000,12,0,8000,${NO_SAMPLE}`],
  })
  return buildOsz17b(text, '17b-spin.osu', 14000)
}

/**
 * E6 判定层：四个圆各隔 1000 ms（相距很远，窗口互不重叠）。OD 5：Great ±49.5、Ok ±99.5、Meh ±149.5。
 * 1000 按到 Great、2000 按到 Ok、3000 按到 Meh、4000 不按（Miss）；滑条 TM 头在 5000，不碰：头 miss、tick 与尾各出一个圆点。
 */
export const JUDGE_MAP = {
  great: { x: 100, y: 100, t: 1000 },
  ok: { x: 200, y: 250, t: 2000 },
  meh: { x: 300, y: 100, t: 3000 },
  miss: { x: 400, y: 250, t: 4000 },
  slider: { x: 150, y: 320, t: 5000 },
} as const
export function judgeOsz(): Buffer {
  const text = osuText({
    title: '17b JUDGE',
    setId: 917106,
    timing: ['0,500,4,1,1,100,1,0'],
    objects: [
      `100,100,1000,5,0,${NO_SAMPLE}`,
      `200,250,2000,1,0,${NO_SAMPLE}`,
      `300,100,3000,1,0,${NO_SAMPLE}`,
      `400,250,4000,1,0,${NO_SAMPLE}`,
      `150,320,5000,6,0,L|350:320,1,200`,
    ],
  })
  return buildOsz17b(text, '17b-judge.osu', 14000)
}

/**
 * E7 跟随圈：S1(1500) 一段 350 px（1250 ms，tick 在 +500、+1000），头按住、跟着球走，在 S1 起点 + 800 脱手（第一个 tick 的脉冲 740 已走完，第二个 tick 脱手后没抓到）；
 * S2(4500) 一段 250 px（893 ms），按住直到结束（`LargeTickHit`、`SliderTailHit` 都会出现，Argon 下不出判定）。
 */
export const FOLLOWCIRCLE_MAP = { s1: { x: 150, y: 200, t: 1500 }, s2: { x: 150, y: 300, t: 4500 }, lengthPx: 250 } as const
export function followCircleOsz(): Buffer {
  const text = osuText({
    title: '17b FOLLOWCIRCLE',
    setId: 917107,
    timing: ['0,500,4,1,1,100,1,0'],
    objects: [`150,200,1500,6,0,L|500:200,1,350`, `150,300,4500,6,0,L|400:300,1,250`],
  })
  return buildOsz17b(text, '17b-followcircle.osu', 14000)
}

/**
 * 池化：圆（连着的，有跟随点）、带 tick 的滑条、转盘、一对新连击后的圆，加一段 kiai。谁也不按，全部走被动 miss：
 * 圆池、滑条池、转盘池、跟随点池、判定文字池、tick / 尾圆点池都会用到（环爆池只有命中才用，由 E6 / 单测覆盖）。
 */
export const POOL_MAP = { endMs: 6600 } as const
export function poolOsz(): Buffer {
  const text = osuText({
    title: '17b POOL',
    setId: 917108,
    timing: ['0,500,4,1,1,100,1,0', '2000,500,4,1,1,100,1,1'],
    objects: [
      `100,100,1000,5,0,${NO_SAMPLE}`,
      `300,100,1400,1,0,${NO_SAMPLE}`,
      `450,150,1800,1,0,${NO_SAMPLE}`,
      `200,250,2600,6,0,L|400:250,1,200`,
      `256,192,3800,12,0,5000,${NO_SAMPLE}`,
      `120,80,5600,5,0,${NO_SAMPLE}`,
      `220,80,6000,1,0,${NO_SAMPLE}`,
    ],
  })
  return buildOsz17b(text, '17b-pool.osu', 14000)
}

/** 长谱（视觉与开销）：`count` 个物件，圆、滑条、转盘混合，每 `gapMs` 一个。 */
export function longOsz(count: number, gapMs: number): Buffer {
  const objects: string[] = []
  for (let i = 0; i < count; i++) {
    const t = 1000 + i * gapMs
    const x = 60 + ((i * 97) % 400)
    const y = 60 + ((i * 53) % 260)
    if (i % 7 === 3) objects.push(`${x},${y},${t},6,0,L|${Math.min(500, x + 80)}:${y},1,80`)
    else objects.push(`${x},${y},${t},${i % 4 === 0 ? 5 : 1},0,${NO_SAMPLE}`)
  }
  const text = osuText({ title: '17b LONG', setId: 917109, timing: ['0,500,4,1,1,100,1,0', '8000,500,4,1,1,100,1,1'], objects })
  return buildOsz17b(text, '17b-long.osu', 1000 + count * gapMs + 4000)
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// 页面侧
// ───────────────────────────────────────────────────────────────────────────────────────────

export interface StageBox {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** 首页 → 选歌导入 .osz → 开始 → 等到时钟真正在走。返回舞台矩形与 osu!px 换算（与产品同一份）。 */
export async function startPlay17b(
  page: Page,
  osz: Buffer,
  fileName: string,
  /** `breakLighten: false`：开局前关掉「间奏时减弱压暗」（`disableBreakLighten`）。要接 `pauseOnce` 的局传它；缺省不碰设置。 */
  opts: { breakLighten?: false } = {},
): Promise<{ box: StageBox; toClient: (x: number, y: number) => { x: number; y: number } }> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  if (opts.breakLighten === false) await disableBreakLighten(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${fileName}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
  const box = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  return {
    box,
    toClient: (x, y) => {
      const p = transform.toCanvas(x, y)
      return { x: box.left + p.x, y: box.top + p.y }
    },
  }
}

export async function readFeedback(page: Page): Promise<OsuFeedbackSnapshot> {
  const snap = await page.evaluate(() => (window as unknown as { __owOsuFeedback?: () => unknown }).__owOsuFeedback?.() ?? null)
  expect(snap, '钩子 __owOsuFeedback 应存在（渲染器已构造）').not.toBeNull()
  return snap as OsuFeedbackSnapshot
}

/** 暂停态读钩子：钩子回报的 trackTimeMs 不在 ±2 ms 内就再读（最多 3 次，每次等下一帧）。 */
export async function readFeedbackAt(page: Page, seek: (ms: number) => Promise<void>, tMs: number): Promise<OsuFeedbackSnapshot> {
  for (let attempt = 0; attempt < 3; attempt++) {
    await seek(tMs)
    const snap = await readFeedback(page)
    if (Math.abs(snap.trackTimeMs - tMs) <= 2) return snap
  }
  throw new Error(`seek 到 ${tMs} ms 三次都没有落到渲染里`)
}

/** 玩法对象（ruleset）的只读摘要，一次取完（页内序列化）。 */
export interface RulesetBrief {
  readonly circles: ReadonlyArray<{ index: number; time: number; x: number; y: number; radius: number; judged: boolean; result: number | null; judgedAtMs: number | null; sliderHead: boolean }>
  readonly sliders: ReadonlyArray<{
    index: number
    startTime: number
    endTime: number
    radius: number
    transitions: ReadonlyArray<{ timeMs: number; tracking: boolean }>
    nested: ReadonlyArray<{ kind: string; time: number; x: number; y: number; judged: boolean; result: number | null; judgedAtMs: number | null }>
  }>
  readonly spinners: ReadonlyArray<{ index: number; startTime: number; endTime: number; rpm: number; timeStartedMs: number | null; totalRotationDeg: number }>
  readonly rejected: ReadonlyArray<{ timeMs: number; kind: string; circleIndex: number; sliderHead: boolean }>
}

/** 页内取摘要的结果：钩子在场时 `brief` 有值；钩子已经撤了（游玩屏已结算卸载，或根本没开局）时 `gone` 记下当时所在的屏幕。 */
interface RulesetReading {
  readonly brief: RulesetBrief | null
  readonly gone: { readonly playState: string | null; readonly screens: readonly string[] } | null
}

/**
 * 页内取 ruleset 摘要。**必须自包含**：只引用页面全局，不引用本文件里的任何名字——`readRuleset` 把它直接交给 `page.evaluate`，
 * `stopSamplerWithBrief` 用 `.toString()` 把同一份源码拼进「停止采样」的同一个页内任务里（`helpers/trackTime.ts` 同款手法），两处读到的永远是同一个形状。
 *
 * 为什么要有第二种用法（47l）：`__owGameplayRuleset` 由游玩屏装、卸载时摘（`Gameplay.svelte` 的 `registerHook`），游玩屏在最后一个物件判完后
 * `RESULTS_DISPLAY_DELAY_MS`（1 s）就结算卸载；谱面跑到 `untilMs` 之后「停采样」「读摘要」是两次独立的协议往返，远端负载下两次往返超过余量就读不到。
 */
const rulesetReadingInPage = (): RulesetReading => {
  const r = (window as unknown as { __owGameplayRuleset?: () => any }).__owGameplayRuleset?.()
  if (!r) {
    const play = document.querySelector('[data-testid="gameplay"]')
    const screens = ['results', 'song-select', 'main-menu'].filter((id) => document.querySelector(`[data-testid="${id}"]`) !== null)
    return { brief: null, gone: { playState: play ? play.getAttribute('data-play-state') : null, screens } }
  }
  return {
    gone: null,
    brief: {
      circles: r.circleStates.map((c: any) => ({ index: c.index, time: c.time, x: c.x, y: c.y, radius: c.radius, judged: c.judged, result: c.result, judgedAtMs: c.judgedAtMs, sliderHead: c.sliderRef !== null })),
      sliders: r.sliderStates.map((s: any) => ({
        index: s.index,
        startTime: s.startTime,
        endTime: s.endTime,
        radius: s.radius,
        transitions: s.trackingTransitions.map((t: any) => ({ timeMs: t.timeMs, tracking: t.tracking })),
        nested: s.nested.map((n: any) => ({ kind: n.kind, time: n.time, x: n.x, y: n.y, judged: n.judged, result: n.result, judgedAtMs: n.judgedAtMs })),
      })),
      spinners: r.spinnerStates.map((s: any) => ({ index: s.index, startTime: s.startTime, endTime: s.endTime, rpm: s.rpm, timeStartedMs: s.timeStartedMs, totalRotationDeg: s.totalRotationDeg })),
      rejected: r.rejectedPresses.map((p: any) => ({ timeMs: p.timeMs, kind: p.kind, circleIndex: p.circleIndex, sliderHead: p.sliderHead })),
    },
  }
}

/** 钩子不在时的报错：带上当时 `gameplay` 的 `data-play-state`（没有 `gameplay` 时是当前所在的屏幕）与最后一个样本的谱面时刻，区分「已结算」和「没开局」。 */
function rulesetGoneError(gone: NonNullable<RulesetReading['gone']>, lastSampleTrackTimeMs: number | null): Error {
  const where = gone.playState !== null ? `游玩屏 data-play-state=${gone.playState}` : `游玩屏已不在（当前屏幕：${gone.screens.length > 0 ? gone.screens.join('、') : '未识别'}）`
  const last = lastSampleTrackTimeMs === null ? '' : `；最后一个样本 trackTimeMs=${lastSampleTrackTimeMs.toFixed(1)}`
  return new Error(`没有 __owGameplayRuleset：${where}${last}`)
}

export async function readRuleset(page: Page): Promise<RulesetBrief> {
  const reading = await page.evaluate(rulesetReadingInPage)
  if (reading.brief === null) throw rulesetGoneError(reading.gone!, null)
  return reading.brief
}

/** `startSampler(page, { recordRejected: true })` 的样本：读数加上「采样这一帧开始时，ruleset 的 `rejectedPresses` 里已有的按下的谱面时刻」。 */
export type SampleWithRejected = OsuFeedbackSnapshot & { readonly rejectedTimesMs: readonly number[] }

/**
 * 页内 rAF 逐帧采样：每帧把 `__owOsuFeedback()` 的读数收进数组（读数里自带渲染器收到的 trackTimeMs）。
 *
 * `recordRejected`（55 号票 c）：每个样本再记下「这一帧开始时 ruleset 的 `rejectedPresses` 里已有哪些按下」（它们的 `timeMs`，字段 `rejectedTimesMs`）。
 * 渲染器每帧开头按同一份 `rejectedPresses` 建索引（`OsuPlayfieldRenderer.indexRejectedPresses`）再画摇晃，所以「这一帧开始时已在记录里」= 这一帧画的是处理过这次按下之后的样子；
 * 反过来，按下的时间戳比帧时刻早、但事件在这一帧的渲染之后才被处理时，样本的 `trackTimeMs` 已经晚于按下、画面却还没有它——只比已处理之后的样本，这样的帧就不会被拿去和曲线比。
 * `recordTransitions`（65 号票 f）：同一做法，每个样本再记下「这一帧开始时各滑条已有的追踪切换」（字段 `trackingTransitionsBySlider`，见 `SampleWithTransitions`）；两个选项可以同时开。
 * 记录在 rAF 回调里读（此刻 ruleset 与同一帧的渲染读到的是同一份，rAF 回调之间不会插进输入事件），读数留到随后的宏任务里取：
 * 无论采样回调排在游戏渲染回调之前还是之后，此时 `__owOsuFeedback()` 读到的都是这一帧的渲染结果，不会出现「记录比画面新」。
 */
export async function startSampler(page: Page, opts: { readonly recordRejected?: boolean; readonly recordTransitions?: boolean } = {}): Promise<void> {
  await page.evaluate(
    (o) => {
      const w = window as unknown as {
        __ow17bSamples?: unknown[]
        __ow17bStop?: () => void
        __owOsuFeedback?: () => unknown
        __owGameplayRuleset?: () => {
          rejectedPresses: ReadonlyArray<{ timeMs: number }>
          sliderStates: ReadonlyArray<{ index: number; trackingTransitions: ReadonlyArray<{ timeMs: number; tracking: boolean }> }>
        } | null
      }
      w.__ow17bSamples = []
      let stop = false
      w.__ow17bStop = () => {
        stop = true
      }
      const tick = (): void => {
        if (stop) return
        if (o.recordRejected || o.recordTransitions) {
          // 记录在 rAF 回调里读（此刻 ruleset 与同一帧的渲染读到的是同一份），读数留到随后的宏任务里取。
          const ruleset = w.__owGameplayRuleset?.() ?? null
          const rejected = o.recordRejected ? (ruleset?.rejectedPresses.map((p) => p.timeMs) ?? []) : null
          const transitions = o.recordTransitions
            ? (ruleset?.sliderStates.map((s) => ({ index: s.index, transitions: s.trackingTransitions.map((t) => ({ timeMs: t.timeMs, tracking: t.tracking })) })) ?? [])
            : null
          setTimeout(() => {
            const snap = w.__owOsuFeedback?.() as Record<string, unknown> | undefined
            if (snap) {
              if (rejected !== null) snap.rejectedTimesMs = rejected
              if (transitions !== null) snap.trackingTransitionsBySlider = transitions
              w.__ow17bSamples!.push(snap)
            }
          }, 0)
        } else {
          const snap = w.__owOsuFeedback?.()
          if (snap) w.__ow17bSamples!.push(snap)
        }
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    },
    { recordRejected: opts.recordRejected === true, recordTransitions: opts.recordTransitions === true },
  )
}

/**
 * `startSampler(page, { recordTransitions: true })` 的样本（65 (f)）：读数加上「采样这一帧开始时，ruleset 里每个滑条已有的追踪切换」（`OsuSliderState.trackingTransitions`，`index` 是滑条序号）。
 * 渲染器每帧开头从同一份 `trackingTransitions` 重新推跟随圈事件（`OsuPlayfieldRenderer.followEventsOf`），所以这一帧画的是处理过这些切换之后的样子；
 * 追踪切换的时刻取输入时间戳（头命中时是 `head.judgedAtMs`，`OsuRuleset.ts:1647-1650`），事件在某一帧的渲染之后才被处理时，这一帧样本的 `trackTimeMs` 已经晚于切换时刻、画面上却还没有它——
 * 只拿「已经记下这次切换」的样本去和曲线比（`sampleHasTransition`），这样的帧不会被当成「画错了」。
 */
export type SampleWithTransitions = OsuFeedbackSnapshot & {
  readonly trackingTransitionsBySlider: ReadonlyArray<{ readonly index: number; readonly transitions: ReadonlyArray<{ readonly timeMs: number; readonly tracking: boolean }> }>
}

/** 这个样本开始的那一帧，滑条 `sliderIndex` 的追踪切换里已经有 `{ timeMs, tracking }` 这一条。 */
export function sampleHasTransition(s: SampleWithTransitions, sliderIndex: number, timeMs: number, tracking: boolean): boolean {
  const entry = s.trackingTransitionsBySlider.find((x) => x.index === sliderIndex)
  return entry !== undefined && entry.transitions.some((t) => t.timeMs === timeMs && t.tracking === tracking)
}

export async function stopSampler(page: Page): Promise<OsuFeedbackSnapshot[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __ow17bSamples?: unknown[]; __ow17bStop?: () => void }
    w.__ow17bStop?.()
    return (w.__ow17bSamples ?? []) as never
  })
}

/**
 * 把样本整理成一条没有被撤销部分的时间线。`dispatchInPageAt`（`pressKeyInPageAt`）派发超时会把时间倒回去重按（`ruleset.seekTo` 撤销第一次的判定）：
 * 倒回之前收到的样本属于被撤销的那一次，里面的判定时刻与最终摘要里的 `judgedAtMs` 差 1–2 ms，对不上。发现倒回（谱面时间比上一个留下的样本早 50 ms 以上）时，
 * 把已留下的、谱面时间不早于倒回点的样本丢掉。没有倒回时原样返回。
 */
export function dropUndoneSamples<T extends { readonly trackTimeMs: number }>(samples: readonly T[]): T[] {
  const kept: T[] = []
  for (const s of samples) {
    const last = kept[kept.length - 1]
    if (last !== undefined && s.trackTimeMs < last.trackTimeMs - 50) {
      while (kept.length > 0 && kept[kept.length - 1]!.trackTimeMs >= s.trackTimeMs) kept.pop()
    }
    kept.push(s)
  }
  return kept
}

/**
 * 停止采样，并在**同一个页内任务**里取 ruleset 摘要（47l）。摘要先取，反映的是全部判定完成之后、游玩屏结算卸载之前的状态；
 * 样本数组随后才被序列化回传（样本多，回传慢，不能排在取摘要的前面）。要在谱面尾部（离结算只剩几百毫秒）读摘要的用例用它，不要再接 `stopSampler` + `readRuleset`。
 * 钩子在那一刻已经不在，报错里带 `data-play-state` 与最后一个样本的谱面时刻（`rulesetGoneError`）。
 */
export async function stopSamplerWithBrief(page: Page): Promise<{ samples: OsuFeedbackSnapshot[]; brief: RulesetBrief }> {
  const out = (await page.evaluate(`(() => {
    const reading = (${rulesetReadingInPage.toString()})();
    const w = window;
    if (w.__ow17bStop) w.__ow17bStop();
    return { samples: w.__ow17bSamples || [], reading: reading };
  })()`)) as { samples: OsuFeedbackSnapshot[]; reading: RulesetReading }
  if (out.reading.brief === null) {
    const last = out.samples.length > 0 ? out.samples[out.samples.length - 1]!.trackTimeMs : null
    throw rulesetGoneError(out.reading.gone!, last)
  }
  return { samples: out.samples, brief: out.reading.brief }
}

/** 轨道时刻（`__owCurrentTrackTimeMs`，同步读）。 */
export async function trackNow(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs())
}

/**
 * 页内到点派发的动作（`dispatchInPageAt`）：
 *   `key`：keydown 与 keyup 派发到 `window`（`InputCapture` 的键盘监听挂在 window，`src/engine/InputCapture.ts:411-412`）；
 *   `pointer`：pointerdown 与 pointerup 派发到 `playfield-stage`，`buttons` 取按下的是哪个键（左键 1、右键 2，抬起时 0），字段同 24b 原来的 `clickAt`。
 */
export type InPageAction =
  | { readonly kind: 'key'; readonly key: string; readonly code: string }
  | { readonly kind: 'pointer'; readonly clientX: number; readonly clientY: number; readonly button: 0 | 2 }

/**
 * 到点派发（页内，47l 验收；65 (c) 推广到指针）：在页内用 2 ms 计时器等到轨道时刻 ≥ `targetMs`，**在读到这一刻的同一个任务里**派发 `action`，返回这一刻读到的轨道时刻与 `targetMs` 之差（超出量）。
 * 超出量超过 `maxOvershootMs` 就倒回 `seekBackMs`（`seekToTrackTime`，`ruleset.seekTo` 撤销这一次的判定）再来，最多 `maxRetries` 次，用尽抛错；每次尝试写一条 annotation（`realtime-input-ok` / `realtime-input-invalid`）。
 *
 * 为什么不是「Node 侧 `waitUntilTrackTime`（rAF 轮询）→ Node 侧动作（`keyboard.press` / 一次 evaluate）→ 再一次 evaluate 读时刻」：那条路径的超出量里含两次协议往返和最多一个帧距（本机 `--gpu` 约 31 ms）。
 * 02k 段 B 负载配方（16 个忙等进程）下往返各要几十到上百毫秒，17b E6 的第一下（目标 1000，允许 40）35 次尝试的超出量全在 128–271 ms，6 次重试用尽；39m 无负载时超出量 41–91 ms 对阈值 40。
 * 页内派发的超出量只剩计时器轮询的步长（加上页面自己的主线程卡顿，那一份在同一个任务里读得到、算在超出量里，不会被藏起来）；Node 侧在这个函数之外怎么等，进不了超出量。
 * 输入路径本身（真实键盘 / 指针事件进 `InputCapture`）由 `gameplay-real-input` 等用例管；这里的用例要的是「在给定谱面时刻按下 / 点下」，`driveSlider` / `driveSpinner` 也是页内派发。
 */
export async function dispatchInPageAt(
  page: Page,
  info: TestInfo,
  cfg: { readonly targetMs: number; readonly maxOvershootMs: number; readonly maxRetries?: number; readonly seekBackMs?: number; readonly action: InPageAction; readonly snapshotCircles?: boolean },
): Promise<InPageDispatchResult> {
  const { maxRetries = 6, seekBackMs = 150 } = cfg
  // 重试：倒回在下一次尝试的页内任务开头做（`seekToMs`），不是 Node 侧单独一次往返。后者的往返延迟里时钟照常往前走，`seekBackMs` 小（17d 第二下只倒回 15 ms）时，
  // 负载下往返一次就超过倒回量，重试每次都晚到，用尽重试而红。
  let seekToMs: number | null = null
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const out = await page.evaluate(async (c) => {
      const w = window as unknown as {
        __owCurrentTrackTimeMs: () => number
        __owRequestSeek: (targetMs: number) => void
        __owGameplayRuleset?: () => { circleStates: ReadonlyArray<{ judged: boolean; result: number | null }> } | null
      }
      if (c.seekToMs !== null) {
        w.__owRequestSeek(c.seekToMs)
        await new Promise<void>((resolve) => setTimeout(resolve, 4)) // 让 seek 的时钟重新起算落定再读
      }
      await new Promise<void>((resolve) => {
        const poll = (): void => (w.__owCurrentTrackTimeMs() >= c.targetMs ? resolve() : void setTimeout(poll, 2))
        poll()
      })
      const at = w.__owCurrentTrackTimeMs()
      const a = c.action
      if (a.kind === 'key') {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: a.key, code: a.code, bubbles: true, cancelable: true }))
        window.dispatchEvent(new KeyboardEvent('keyup', { key: a.key, code: a.code, bubbles: true, cancelable: true }))
      } else {
        const stage = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
        const init = { clientX: a.clientX, clientY: a.clientY, button: a.button, bubbles: true, cancelable: true }
        stage.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: a.button === 0 ? 1 : 2 }))
        stage.dispatchEvent(new PointerEvent('pointerup', { ...init, buttons: 0 }))
      }
      // 输入同步进 `ruleset.applyInput()`（`Gameplay.svelte` 的输入回调），所以紧接着在同一个任务里读到的就是这一下的判定结果；Node 侧再读要过协议往返，往返里时钟照常走，晚到的读数会混进别的物件的超时判定。
      const circles = c.snapshotCircles ? (w.__owGameplayRuleset?.()?.circleStates.map((s) => ({ judged: s.judged, result: s.result })) ?? null) : null
      return { overshootMs: at - c.targetMs, circles }
    }, { targetMs: cfg.targetMs, action: cfg.action, seekToMs, snapshotCircles: cfg.snapshotCircles === true })
    const overshootMs = out.overshootMs
    const ok = overshootMs <= cfg.maxOvershootMs
    info.annotations.push({ type: ok ? 'realtime-input-ok' : 'realtime-input-invalid', description: `attempt=${attempt}/${maxRetries} threshold=${cfg.maxOvershootMs.toFixed(1)}ms inPage ${cfg.action.kind} target=${cfg.targetMs} overshoot=${overshootMs.toFixed(1)}` })
    if (ok) return { circles: out.circles }
    if (attempt === maxRetries) throw new Error(`dispatchInPageAt：目标 ${cfg.targetMs}ms，用尽 ${maxRetries} 次重试仍未能让页内派发落在阈值 ${cfg.maxOvershootMs.toFixed(1)}ms 内。最后一次超出 ${overshootMs.toFixed(1)}ms`)
    seekToMs = cfg.targetMs - seekBackMs
  }
  throw new Error('dispatchInPageAt：不可达')
}

/** `dispatchInPageAt` 的返回：开了 `snapshotCircles` 时是被接受的那一次派发之后、同一个页内任务里读到的各个圆的判定状态（`circleStates`，按时间升序）；没开或读不到钩子时 `circles` 为 null。 */
export interface InPageDispatchResult {
  readonly circles: ReadonlyArray<{ readonly judged: boolean; readonly result: number | null }> | null
}

/** 到点按键（键盘版入口，17b、39m、48w、17d 用）：`dispatchInPageAt` 的 `key` 动作。 */
export function pressKeyInPageAt(
  page: Page,
  info: TestInfo,
  cfg: { readonly key: string; readonly code: string; readonly targetMs: number; readonly maxOvershootMs: number; readonly maxRetries?: number; readonly seekBackMs?: number; readonly snapshotCircles?: boolean },
): Promise<InPageDispatchResult> {
  const { key, code, ...rest } = cfg
  return dispatchInPageAt(page, info, { ...rest, action: { kind: 'key', key, code } })
}

/** 等到轨道时刻 ≥ `ms`，在光标所在处按一下 Z（真实键盘）。返回按下那一刻读到的轨道时刻。 */
export async function pressZAt(page: Page, ms: number): Promise<number> {
  await waitUntilTrackTime(page, ms)
  await page.keyboard.press('z')
  return trackNow(page)
}

/** 内置外观（Argon）下，页面当前没有导入皮肤；谱面圆的整圈直径（画布像素）= 2 × 半径 × 画布缩放。 */
export function circleDiameterPx(canvasScale: number, cs = 5): number {
  return ARGON_CIRCLE_SIZE * hitObjectScale(cs) * canvasScale
}

/**
 * 转盘驱动（页内一次 evaluate，不经 Node 往返）：到 `startMs` 在 (cx + r, cy) 按下，之后按各阶段的转速把光标绕中心 (cx, cy) 转；
 * 光标角度由每次派发时读到的轨道时刻积分得到（θ += rpm/60000 · 2π · Δt），所以实际转速不受派发抖动影响。`rpm = 0` 的阶段光标不动。
 * `pauseAtEnd`：结束那一刻在同一个调用栈里派发 Esc（暂停），不等 Node 往返。
 */
export async function driveSpinner(
  page: Page,
  cfg: { readonly cx: number; readonly cy: number; readonly r: number; readonly startMs: number; readonly phases: ReadonlyArray<{ readonly untilMs: number; readonly rpm: number }>; readonly pauseAtEnd: boolean },
): Promise<void> {
  await page.evaluate(async (c) => {
    const w = window as unknown as { __owCurrentTrackTimeMs: () => number }
    const stage = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const init = (x: number, y: number, extra: PointerEventInit): PointerEventInit => ({ clientX: x, clientY: y, bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, ...extra })
    await new Promise<void>((resolve) => {
      const poll = (): void => (w.__owCurrentTrackTimeMs() >= c.startMs ? resolve() : void setTimeout(poll, 2))
      poll()
    })
    let theta = 0
    let last = w.__owCurrentTrackTimeMs()
    stage.dispatchEvent(new PointerEvent('pointerdown', init(c.cx + c.r, c.cy, { button: 0, buttons: 1 })))
    await new Promise<void>((resolve) => {
      const step = (): void => {
        const t = w.__owCurrentTrackTimeMs()
        const phase = c.phases.find((p) => t < p.untilMs)
        if (!phase) return resolve()
        theta += ((phase.rpm / 60000) * 2 * Math.PI) * (t - last)
        last = t
        stage.dispatchEvent(new PointerEvent('pointermove', init(c.cx + c.r * Math.cos(theta), c.cy + c.r * Math.sin(theta), { button: -1, buttons: 1 })))
        setTimeout(step, 4)
      }
      step()
    })
    if (c.pauseAtEnd) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
  }, cfg)
}

/**
 * 滑条驱动：到 `pressAtMs` 在滑条头按下，之后每个定时器步把光标挪到钩子读到的球的位置（球还没出现时留在头上），
 * `releaseAtMs`（可空）到了就松开并停止移动，`untilMs` 到了结束（没松开的在这里松开）。`sliderIndex` 是滑条的序号（不是头圈的序号）。
 *
 * 82：返回取证读数（用例写进 annotation）。远端并发时 E7 的 S2 前提「尾也被追踪命中」曾 10 次掉 1 次，推断是页面停顿时光标落后球超过跟随区（没有证实）：
 * `maxStepGapMs` = 相邻两次步进的最大间隔（页面停顿的长度），`maxLagPx` = 一次步进读到的球位置与上一次派发的光标位置的最大距离（停顿期间球跑出去多远，页内坐标），
 * `steps` = 步进次数。下次再红时看这三个数就能分清是光标落后还是别的。
 */
export async function driveSlider(
  page: Page,
  cfg: { readonly headX: number; readonly headY: number; readonly boxLeft: number; readonly boxTop: number; readonly sliderIndex: number; readonly pressAtMs: number; readonly releaseAtMs: number | null; readonly untilMs: number },
): Promise<{ steps: number; maxStepGapMs: number; maxLagPx: number }> {
  return page.evaluate(async (c) => {
    const w = window as unknown as { __owCurrentTrackTimeMs: () => number; __owOsuFeedback: () => { sliders: Array<{ index: number; ballVisible: boolean; ballX: number; ballY: number }> } }
    const stage = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const init = (x: number, y: number, extra: PointerEventInit): PointerEventInit => ({ clientX: x, clientY: y, bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, ...extra })
    await new Promise<void>((resolve) => {
      const poll = (): void => (w.__owCurrentTrackTimeMs() >= c.pressAtMs ? resolve() : void setTimeout(poll, 2))
      poll()
    })
    stage.dispatchEvent(new PointerEvent('pointerdown', init(c.headX, c.headY, { button: 0, buttons: 1 })))
    let released = false
    let steps = 0
    let maxStepGapMs = 0
    let maxLagPx = 0
    let lastStepAt = performance.now()
    let cursorX = c.headX
    let cursorY = c.headY
    await new Promise<void>((resolve) => {
      const step = (): void => {
        const now = performance.now()
        maxStepGapMs = Math.max(maxStepGapMs, now - lastStepAt)
        lastStepAt = now
        steps += 1
        const t = w.__owCurrentTrackTimeMs()
        if (t >= c.untilMs) return resolve()
        if (!released && c.releaseAtMs !== null && t >= c.releaseAtMs) {
          released = true
          stage.dispatchEvent(new PointerEvent('pointerup', init(c.headX, c.headY, { button: 0, buttons: 0 })))
        }
        if (!released) {
          const sl = w.__owOsuFeedback().sliders.find((s) => s.index === c.sliderIndex)
          const x = sl && sl.ballVisible ? c.boxLeft + sl.ballX : c.headX
          const y = sl && sl.ballVisible ? c.boxTop + sl.ballY : c.headY
          maxLagPx = Math.max(maxLagPx, Math.hypot(x - cursorX, y - cursorY))
          cursorX = x
          cursorY = y
          stage.dispatchEvent(new PointerEvent('pointermove', init(x, y, { button: -1, buttons: 1 })))
        }
        setTimeout(step, 4)
      }
      step()
    })
    if (!released) stage.dispatchEvent(new PointerEvent('pointerup', init(c.headX, c.headY, { button: 0, buttons: 0 })))
    return { steps, maxStepGapMs: Math.round(maxStepGapMs * 10) / 10, maxLagPx: Math.round(maxLagPx * 10) / 10 }
  }, cfg)
}

export function annotate(info: TestInfo, type: string, description: string): void {
  info.annotations.push({ type, description })
}
