// 19e 号票：Argon 打击发光（`ArgonHitExplosion.cs`）端到端夹具。PNG/ZIP 手写编码与
// `tests/helpers/catch19d-fixtures.ts` 同一套实现，本仓惯例是各票各自复制一份（文件所有权隔离，
// 避免并发写冲突），不 import 那份文件。
//
// 共同手法（与 19b/19d 同款）：接盘全程不动（默认 x=256），x=256 的物件必定接住。
//
// 每份夹具都按"被测发光**单独**出现"设计——像素断言用的是"有发光帧 − 无发光基线帧"的差分，
// 差分区里除了被测发光之外任何东西在两帧之间变了都会污染测量。因此：
//   1. 被测物件 M 前后 ≥1.4s 内没有别的物件（AR9 ⇒ preempt 600ms，下落物在 M+600 之前不会入画；
//      前一个清盘的炸开动画 1000ms，在 M 之前 ≥1.4s 已经走完）。
//   2. M 前一个物件带 newCombo（M 自己开启新组）⇒ 前一组在其最后一个物件判定时已清盘，M 落盘时盘上为空
//      （`computePositionInStack` 无碰撞 ⇒ `localOffsetX = o.x − catcherX = 0`，不抖动）。
//   3. M 后一个物件**不带** newCombo ⇒ M 不是 LastInCombo ⇒ M 判定时不触发清盘，M 静止留在盘上
//      （若 M 清盘，它自己的炸开动画会在 [M, M+1000] 里移动，正好污染测量窗）。
//   4. 垫场物件之前的所有填充果实都带 newCombo ⇒ 每接一个就清一次盘，盘上永远最多 1 个，不会把
//      几百个果实堆在接盘上、在发光底下形成高亮堆（饱和风险）。
//   5. 连击数（`ComboAtJudgement`，竖条高度的唯一输入）= M 之前连续接住的物件数；全部 x=256 必接住，
//      所以就是 M 之前的物件个数——newCombo 位只换连击**颜色组**，不重置**连击数**。

import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'

function dataUriToBytes(dataUri: string): Uint8Array {
  const base64 = dataUri.slice(dataUri.indexOf(',') + 1)
  return Uint8Array.from(Buffer.from(base64, 'base64'))
}

function buildOsz(fixtureName: string, osuText: string, durationMs: number): Buffer {
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ [`${fixtureName}.osu`]: new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

function header(beatmapSetId: number, circleSize: number, title: string): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 2

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:19e
ArtistUnicode:19e
Creator:19e
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${beatmapSetId}

[Difficulty]
HPDrainRate:5
CircleSize:${circleSize}
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,1000,4,0,0,50,1,0

[HitObjects]
`
}

/** x=256 的普通果实一行。`newCombo` = type 位 4（type 5 = circle + newCombo）。 */
function fruit(timeMs: number, newCombo: boolean): string {
  return `256,192,${timeMs},${newCombo ? 5 : 1},0,0:0:0:0:`
}

/** `count` 个 x=256、全部带 newCombo 的填充果实，从 `startMs` 起每 20ms 一个。 */
function fillers(startMs: number, count: number): string[] {
  return Array.from({ length: count }, (_, i) => fruit(startMs + 20 * i, true))
}

/** 一个被测物件 M 在夹具里的描述：谱面时刻与它判定时**预期**的 `ComboAtJudgement`。 */
export interface MeasuredFruit {
  readonly timeMs: number
  readonly expectedComboAtJudgement: number
}

// ---------------------------------------------------------------------------
// A. CS4 连击扫描（10 / 200 / 300）——同一局里三个被测果实
// ---------------------------------------------------------------------------

/** 判别轴是连击数（leader 2026-10-05 裁定 4）：`c = clamp(combo/200, 0.35, 1.125)`（`ArgonHitExplosion.cs:102`）。
 *  10 落在下钳位（c=0.35），200 是 c=1，300 落在上钳位（c=1.125；若钳位丢失则 c=1.5，可判别）。 */
export const COMBO_SWEEP_MEASURED: readonly MeasuredFruit[] = [
  { timeMs: 3000, expectedComboAtJudgement: 10 },
  { timeMs: 11000, expectedComboAtJudgement: 200 },
  { timeMs: 19000, expectedComboAtJudgement: 300 },
]

export function comboSweepOsuText(beatmapSetId: number): string {
  const lines: string[] = []
  // 组 1：10 个填充 ⇒ M1 判定前连击 10。
  lines.push(...fillers(1000, 10)) // 1000..1180
  lines.push(fruit(3000, true)) // M1（开启新组 ⇒ 1180 那个填充是 LastInCombo，在 1180 清盘）
  lines.push(fruit(4600, false)) // F1：同组，保证 M1 不是 LastInCombo
  // 组 2：M1 + F1 之后连击 12，再 188 个 ⇒ M2 判定前 200。
  lines.push(...fillers(5000, 188)) // 5000..8740（第一个带 newCombo ⇒ F1 是 LastInCombo，4600 清盘 M1+F1）
  lines.push(fruit(11000, true)) // M2
  lines.push(fruit(12600, false)) // F2
  // 组 3：M2 + F2 之后 202，再 98 个 ⇒ M3 判定前 300。
  lines.push(...fillers(13000, 98)) // 13000..14940
  lines.push(fruit(19000, true)) // M3
  lines.push(fruit(20600, false)) // F3：同组 ⇒ M3 不是 LastInCombo；也是垫场（防 isComplete 提前）
  return header(beatmapSetId, 4, '19e Argon Combo Sweep') + lines.join('\n') + '\n'
}

export function buildFixtureCatch19eComboSweepOsz(beatmapSetId: number): Buffer {
  return buildOsz('fixture-catch19e-combo-sweep', comboSweepOsuText(beatmapSetId), 23000)
}

// ---------------------------------------------------------------------------
// B/C. CS5 / CS6 单个被测果实（CS 比值轮，只量 largeFaint 横向剖面）
// ---------------------------------------------------------------------------

export const CS_MEASURED: MeasuredFruit = { timeMs: 3000, expectedComboAtJudgement: 10 }

export function csOsuText(beatmapSetId: number, circleSize: number): string {
  const lines = [...fillers(1000, 10), fruit(3000, true), fruit(4600, false)]
  return header(beatmapSetId, circleSize, `19e Argon CS${circleSize}`) + lines.join('\n') + '\n'
}

export function buildFixtureCatch19eCsOsz(beatmapSetId: number, circleSize: number): Buffer {
  return buildOsz(`fixture-catch19e-cs${circleSize}`, csOsuText(beatmapSetId, circleSize), 7000)
}

// ---------------------------------------------------------------------------
// D. 香蕉有竖条 + droplet / tinyDroplet 无竖条（CS4）
// ---------------------------------------------------------------------------

/** 香蕉 x 由 `LegacyRandom(1337)` 决定（`convert.ts` `convertSpinner`；fruit 不消耗随机数，
 *  JuiceStream 的每个 droplet/tinyDroplet 各消耗 1 次）。滑条 1 只用来**推进随机数序列**：
 *  长度 485（x=10→495）消耗 55 次，于是 11000ms 的转盘产出的两根香蕉落在
 *  x≈273.2（距接盘 17.2 < 可捕获半宽 48.68 ⇒ 接住）与 x≈57.1（漏接，离测量列 ~300 CSS px）。
 *  本地用 `convertBeatmapToCatchObjects` 实算核对过（`.tmp/19e-e2e/fixture-check.tmp.ts`）。
 *
 *  第 2 根香蕉（漏接）是转盘最后一个嵌套物件 ⇒ LastInCombo ⇒ 在 11100 清盘，**香蕉恒炸开**
 *  （`shouldExplodeOnClear('banana', …)`）——第 1 根香蕉在 [11100, 12100] 的炸开动画会出现在接盘上方
 *  约 140 CSS px 以内。所以香蕉的像素断言只量竖条在**中心上方 ≥180 px** 的那一段（连击 200 ⇒
 *  竖条 0.25 等值点在中心上方约 246 px），炸开的香蕉够不到那里。
 *
 *  滑条 2（14000 起，x 恒为 256 的竖直路径 ⇒ 全部接住）提供 head 果实 + droplet + tinyDroplet，
 *  供结构断言（`kind` ↔ `tallAnimated` ↔ `render.tallScaleY`）。它在转盘之后，不影响香蕉的随机数。 */
export const BANANA_TIME_MS = 11000
export const BANANA_EXPECTED_COMBO = 200
export const DROPLET_SLIDER_START_MS = 14000

export function bananaDropletOsuText(beatmapSetId: number): string {
  const lines: string[] = []
  lines.push('10,192,1000,6,0,L|495:192,1,485') // 滑条 1：只为推进随机数（1000..~4464）
  lines.push(...fillers(5000, 200)) // 5000..8980 ⇒ 香蕉判定前连击 200（滑条 1 尾部漏接已把连击清零）
  lines.push('256,192,11000,12,0,11100') // 转盘（type 8 + newCombo）⇒ 11000 / 11100 两根香蕉
  lines.push('256,192,14000,6,0,L|256:50,1,420') // 滑条 2：竖直路径，catch 里 x 恒 256
  lines.push(fruit(20000, true)) // 垫场
  return header(beatmapSetId, 4, '19e Argon Banana Droplet') + lines.join('\n') + '\n'
}

export function buildFixtureCatch19eBananaDropletOsz(beatmapSetId: number): Buffer {
  return buildOsz('fixture-catch19e-banana-droplet', bananaDropletOsuText(beatmapSetId), 22000)
}
