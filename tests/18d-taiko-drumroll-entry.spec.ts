// 18d：taiko 鼓卷的形状 / 竖直位置 / 物件进场边缘——端到端 spec（钩子读数 + 像素）。
//
// 契约（票面「验收」第 1 条，四件）：
//   1. 鼓卷中心 y 等于轨道中线，偏差 ≤ 0.5 px；端头半径等于半高（钩子新增读数 + 像素采样两条独立证据）；
//   2. 物件第一次在场时 x 在画布右缘之外，且到右缘之前一直在场；
//   3. 导入皮肤路径下，尾盖出现在鼓卷尾部；
//   4. 修前红、修后绿，每处拔线各红自己那条（拔线补丁 `.tmp/18d-tmp/unplug.tmp.mjs`，第二段跑）。
//
// 官方（`pinned-b11b274d`）：
//   - 竖直居中：`DrawableTaikoHitObject.cs:129` `OriginPosition => (DrawHeight/2)`、`:138-139` `Anchor = CentreLeft`；
//   - 胶囊：`DrawableDrumRoll.cs:182` `Content.X = DrawHeight/2` + `ArgonElongatedCirclePiece.cs:30` `Width = Parent.DrawSize.X + DrawHeight`
//     → 胶囊 = `[X − H/2, X + L + H/2]`，头尾半圆的圆心恰为物件时刻与结束时刻，端头半径恒为半高（逐行推导见 `TaikoPlayfieldRenderer.computeDrumRollShape` 的注释）；
//   - 出场余量：`ScrollingHitObjectContainer.cs:208-235` 保守包围盒 `Inflate(100)`，taiko 用 `OverlappingScrollAlgorithm`（`DrawableTaikoRuleset.cs:53`）
//     → 物件中心离右缘还有 100 局部单位 = `barHeight/2` 像素时就已在场；
//   - 尾盖：`LegacyDrumRoll.cs:47-62`，`taiko-roll-end` 接在主体右缘、`FillMode.Fit`；缺图时尾盖是空纹理（什么也不画）。
//
// 测量纪律（19g 仪器不变式，同 22h-2 / 18c）：
//   * 期望值全部由**本文件自己的公式**从页面读到的画布宽高算出（`official*`），不 import `layout.ts`、`taikoPreempt.ts` 或渲染器的同名函数；
//   * 第一次在场的时刻用暂停态 seek 二分（1 ms 分辨率，helper `findFirstVisible`），读此刻钩子里真实 Pixi 的容器 `position.x`；
//   * 像素断言：期望几何同样由本文件手算，扫描的是真实解码的截图；颜色判据用「通道领先」（乘 tint、乘 alpha 都不改变通道之间的先后），不依赖具体合成值；
//   * 「某处没有东西」不单独用像素证明：缺尾盖那条用例先读钩子（`tail === null`），再在同一帧里配一个正期望对照（主体色确实扫到）。
//   * 导入皮肤里的两张贴图是本文件自己写的纯色 PNG：主体绿 (0,255,0)、尾盖洋红 (255,0,255)。官方两者同色，这里为了让尾盖在像素上可辨认才用不同颜色；
//     被断言的是形状与位置，不是颜色。

import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { disableBreakLighten, getStageBox, importOszAndStart, pauseOnce, saveJson, seekPaused } from './helpers/catch19f-page'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { buildSolidColorPng, buildTaikoSkinOskFiles, decodePng, scanHorizontalRun, scanVerticalRun } from './helpers/skin39d'
import { buildOsz, findFirstVisible, readPresenceAt, readTaikoScrollSpeeds, readVisibility, SEEK_TOL_MS, type FirstVisible, type TaikoVisibilitySnapshot } from './helpers/visibility22h'
import type { DrumRollReading } from '../src/modes/shared/visibilityHook.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

/** 亚像素量化与浮点的余量（px），同 22h-2 / 18c。 */
const EPS_PX = 0.05
/** 时间容差（ms）：二分 1 ms + seek 落点 ±2 ms + 余量。 */
const TIME_TOL_MS = 5
/** 钩子读数的几何容差（px）：中线偏差 ≤ 0.5（票面「验收」第 1 条）。 */
const GEOMETRY_TOL_PX = 0.5
/** 像素判据的容差（px）：抗锯齿 + 截图取整。 */
const PIXEL_TOL_PX = 2

// ---------------------------------------------------------------------------------------------------------------------------------
// 夹具（自造，非社区谱面）：一行红线 120 BPM（一拍 500 ms），SV 1 → 0.7（15000 起）→ 2（24000 起）。
// taiko 谱里的滑条被转成鼓卷（`src/modes/taiko/convert.ts`）；时长 = `length / (SliderMultiplier 1.4 × 100 × SV) × 500 ms`
// （140 → 500 ms，560 → 2000 ms）。鼓卷的结束时刻在用例里直接从 ruleset 读，不靠这里的心算。
// 18h（D258）之后屏上速度是官方绝对标度：屏上速度 = Multiplier × 轨道宽 / timeRange，Multiplier = SM × SV × 1000 / 拍长。
// 本文件的绝对值期望（滚速、出场时刻、preempt）用 `officialMultiplier(sv)` 从夹具常量算出，不手抄；旧版按「相对基准 1 倍」写的值作废。
// **各物件相对基准的滚速比不由这里的 SV 心算**：本仓 `scrollPxPerMsAt`（`convert.ts`，18f 之后对 SV 线性）算出的 `s` 与 SV 成正比（SV 2 → ×2、SV 0.5 → ×0.5），
// 用例一律从 ruleset 读 `scrollPxPerMs`、取 `s/base`（同 22h-2 的做法），不把 SV 当作比值。慢段取 SV 0.7（s/base = 0.7；18f 之前平方律下是 0.49）：
// 比值太小会使 `preempt = timeRange/ratio` 长到慢物件在 t=0 之前就已在场（ratio 约 0.2–0.4 以下，视 timeRange），二分没有「不在场」的下界。
// 长鼓卷（10000–12000）的尾心处不放任何打击音符：音符（红色）会盖住尾盖，且红色的通道领先判据与尾盖洋红相近，扫描会量到音符而不是尾盖。
// ---------------------------------------------------------------------------------------------------------------------------------

const FIX_SM = 1.4 // 夹具的 SliderMultiplier
const FIX_BEAT_MS = 500 // 夹具的基准拍长（BPM 120）
const FX = {
  hitMs: 3000, // 基准物件：SV 1，官方 Multiplier 2.8（见 `officialMultiplier`）
  rollShortMs: 6000,
  rollShortLen: 140,
  rollLongMs: 10000,
  rollLongLen: 560,
  hitForCentreMs: 13500,
  slowHitMs: 16000,
  slowRollMs: 20000,
  slowRollLen: 280,
  fastHitMs: 26000,
  tailMs: 30000,
  audioMs: 34000,
  svSlowAtMs: 15000,
  slowSv: 0.7,
  svFastAtMs: 24000,
  fastSv: 2,
} as const

function buildFixtureTaiko18dOsz(beatmapSetId: number, longRollLen: number = FX.rollLongLen): Buffer {
  const hit = (t: number): string => `256,192,${t},1,0,0:0:0:0:`
  const roll = (t: number, length: number): string => `256,192,${t},2,0,L|${256 + length}:192,1,${length}`
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 1

[Metadata]
Title:18d Taiko DrumRoll
TitleUnicode:18d Taiko DrumRoll
Artist:18d
ArtistUnicode:18d
Creator:18d
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${beatmapSetId}

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:${FIX_SM}
SliderTickRate:1

[TimingPoints]
0,${FIX_BEAT_MS},4,1,0,100,1,0
${FX.svSlowAtMs},${-100 / FX.slowSv},4,1,0,100,0,0
${FX.svFastAtMs},${-100 / FX.fastSv},4,1,0,100,0,0

[HitObjects]
${[hit(FX.hitMs), roll(FX.rollShortMs, FX.rollShortLen), roll(FX.rollLongMs, longRollLen), hit(FX.hitForCentreMs), hit(FX.slowHitMs), roll(FX.slowRollMs, FX.slowRollLen), hit(FX.fastHitMs), hit(FX.tailMs)].join('\n')}
`
  return buildOsz('fixture-taiko18d-drumroll', text, FX.audioMs)
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 官方公式（手写，不 import 产品）
// ---------------------------------------------------------------------------------------------------------------------------------

/** `TaikoPlayfieldAdjustmentContainer.cs:36-56`：相对高度（宽高比夹紧、封顶 1/3）× 画布高 = barHeight（= 200 个局部单位）。 */
function officialBarHeight(width: number, height: number): number {
  let relativeHeight = 200 / 768
  const aspect = width / height
  if (aspect > 16 / 9) relativeHeight *= aspect / (16 / 9)
  else if (aspect < 5 / 4) relativeHeight *= aspect / (5 / 4)
  return height * Math.min(relativeHeight, 1 / 3)
}

/** 轨道中线：`Y = 135/480`（`TaikoPlayfieldAdjustmentContainer.cs:29`）+ playfield 高的一半。 */
function officialLaneCentreY(width: number, height: number): number {
  return (height * 135) / 480 + officialBarHeight(width, height) / 2
}

/** 判定线 = 256 个局部单位（`TaikoPlayfield.cs:32,95,57-58,138`）。 */
function officialHitTargetX(width: number, height: number): number {
  return (officialBarHeight(width, height) * 256) / 200
}

/** 出场余量：`Inflate(100)` 的 100 局部单位 = barHeight/2（1 局部单位 = barHeight/200 px）。 */
function officialEntryMarginPx(width: number, height: number): number {
  return officialBarHeight(width, height) / 2
}

/** `TaikoPlayfieldAdjustmentContainer.ComputeTimeRange`（官方 `VELOCITY_MULTIPLIER` 是 float 1.4f，除法时提升为 1.39999997615814…）。 */
function officialTimeRangeMs(width: number, height: number): number {
  const aspect = Math.min(16 / 9, Math.max(5 / 4, width / height))
  return (((aspect * 480 - 160) / 100) * 1000) / Math.fround(1.4)
}

/** 官方 `Multiplier = SM × SV × BaseBeatLength(1000) / 拍长`（`MultiplierControlPoint.cs:24`）。夹具的 SM 与拍长是 `FIX_SM`、`FIX_BEAT_MS`。 */
function officialMultiplier(sv: number): number {
  return (FIX_SM * sv * 1000) / FIX_BEAT_MS
}

/** Multiplier 为 `multiplier` 的物件的屏上滚速（px/ms）：屏上速度 = Multiplier × 轨道宽 / timeRange，即在 `timeRange/multiplier` 内走完轨道宽（画布宽 − 判定线）。 */
function officialPxPerMs(width: number, height: number, multiplier: number): number {
  return (width - officialHitTargetX(width, height)) / (officialTimeRangeMs(width, height) / multiplier)
}

/** 第一次在场比物件时刻早多少 ms（`OverlappingScrollAlgorithm.cs:21-27`：`(len + offset)/len × timeRange/multiplier`）。 */
function officialAppearLeadMs(width: number, height: number, multiplier: number): number {
  const margin = officialEntryMarginPx(width, height)
  return (officialTimeRangeMs(width, height) / multiplier) * (1 + margin / (width - officialHitTargetX(width, height)))
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 读数 / 像素工具
// ---------------------------------------------------------------------------------------------------------------------------------

async function snapshot(page: Page): Promise<TaikoVisibilitySnapshot> {
  const snap = await readVisibility<TaikoVisibilitySnapshot>(page)
  expect(snap, '钩子 __owVisibility 应存在').not.toBeNull()
  expect(snap!.mode).toBe('taiko')
  return snap!
}

async function objectAt(page: Page, timeMs: number): Promise<TaikoVisibilitySnapshot['objects'][number] | undefined> {
  return (await snapshot(page)).objects.find((o) => o.time === timeMs)
}

/** ruleset 里每个物件的结束时刻（鼓卷 / 摇铃有 `endTime`，音符没有）。 */
async function readEndTimes(page: Page): Promise<Map<number, number>> {
  const r = await page.evaluate(() => {
    const rs = (window as unknown as { __owGameplayRuleset?: () => { objectStates: { time: number; endTime?: number }[] } | null }).__owGameplayRuleset?.()
    return rs ? rs.objectStates.map((o) => [o.time, o.endTime ?? null] as const) : null
  })
  expect(r, '钩子 __owGameplayRuleset 应存在').not.toBeNull()
  const out = new Map<number, number>()
  for (const [time, end] of r!) if (end !== null) out.set(time, end)
  return out
}

interface Stage {
  readonly width: number
  readonly height: number
  readonly left: number
  readonly top: number
  readonly dpr: number
}

async function readStage(page: Page): Promise<Stage> {
  const box = await getStageBox(page)
  const dpr = await page.evaluate(() => window.devicePixelRatio)
  return { ...box, dpr }
}

type Decoded = ReturnType<typeof decodePng>
type Rgba = [number, number, number, number]

/** 截图（整页）。截图像素 = CSS 像素 × DPR。 */
async function shot(page: Page, testInfo: TestInfo, tag: string): Promise<Decoded> {
  const png = await page.screenshot()
  const dir = testInfo.outputPath('18d-visual')
  mkdirSync(dir, { recursive: true })
  writeFileSync(`${dir}/${tag}.png`, png)
  await testInfo.attach(`${tag}.png`, { path: `${dir}/${tag}.png`, contentType: 'image/png' })
  return decodePng(png)
}

/** 当前用例的读数：`afterEach` 把它写进 annotations（失败的用例也留下，逐次读数用 JSON reporter 的 annotations）。 */
let currentRec: Record<string, unknown> | null = null
test.afterEach(async ({}, testInfo) => {
  if (currentRec) testInfo.annotations.push({ type: '18d-readings', description: JSON.stringify(currentRec) })
  currentRec = null
})

/** 画布坐标（CSS px，原点 = 舞台左上）→ 截图像素。 */
const sx = (stage: Stage, x: number): number => Math.round((stage.left + x) * stage.dpr)
const sy = (stage: Stage, y: number): number => Math.round((stage.top + y) * stage.dpr)
/** 截图像素 → 画布坐标。 */
const cx = (stage: Stage, px: number): number => px / stage.dpr - stage.left
const cy = (stage: Stage, py: number): number => py / stage.dpr - stage.top
/** 画布坐标处的现场像素值（RGBA）——判据阈值定之前先读它（留档在 annotations）。 */
const pxAt = (d: Decoded, stage: Stage, x: number, y: number): Rgba => d.getPixel(sx(stage, x), sy(stage, y))

/**
 * 「鼓卷色」：内置胶囊贴图是满白不透明（18b D240 视觉循环后）、渲染器 tint 成官方 idle 色 #eeaa00（官方 YellowDark，容器 alpha 恒 1），叠在深蓝黑的轨道条（0x14141c）上，
 * 合成 (238, 170, 0)：R 领先 B 与 G。轨道条本身 R ≤ B。判据只看通道领先，不依赖具体合成值。
 */
const isRollColour = (p: Rgba): boolean => p[0] > 60 && p[0] - p[2] > 25 && p[0] - p[1] > 10
/** 导入皮肤主体（绿 0,255,0 × tint #eeaa00，alpha 1，≈ (0, 170, 0)）：G 领先。 */
const isBodyColour = (p: Rgba): boolean => p[1] > 60 && p[1] - p[0] > 40 && p[1] - p[2] > 40
/** 导入皮肤尾盖（洋红 255,0,255 × tint #eeaa00，alpha 1，≈ (238, 0, 0)）：R 远领先 G（与主体的绿、胶囊的 (238,170,0)（R−G 只有 68）都分得开）。 */
const isTailColour = (p: Rgba): boolean => p[0] > 80 && p[0] - p[1] > 100

/** 画布坐标 `y` 这一行、`x ∈ [x0, x1]` 里满足 `isColour` 的最长连续游程（画布坐标），没有则 null。 */
function scanRow(d: Decoded, stage: Stage, y: number, x0: number, x1: number, isColour: (p: Rgba) => boolean): { start: number; end: number } | null {
  const run = scanHorizontalRun(d, sy(stage, y), Math.max(0, sx(stage, x0)), Math.min(d.width - 1, sx(stage, x1)), isColour)
  return run ? { start: cx(stage, run.start), end: cx(stage, run.end) } : null
}

/**
 * 画布坐标 `y` 这一行、`x ∈ [x0, x1]` 里**第一个到最后一个**满足 `isColour` 的像素（画布坐标），中间被别的颜色隔开也算在内，没有则 null。
 * 用在尾盖：18b（D240）之后鼓卷容器 alpha 恒为 1，叠在尾盖上的白色 tick 不再被半透明染成「勉强像尾盖色」，会把尾盖切成几段，最长段不再是整个尾盖。
 */
function scanRowSpan(d: Decoded, stage: Stage, y: number, x0: number, x1: number, isColour: (p: Rgba) => boolean): { start: number; end: number } | null {
  const py = sy(stage, y)
  let first = -1
  let last = -1
  for (let px = Math.max(0, sx(stage, x0)); px <= Math.min(d.width - 1, sx(stage, x1)); px++) {
    if (!isColour(d.getPixel(px, py))) continue
    if (first < 0) first = px
    last = px
  }
  return first < 0 ? null : { start: cx(stage, first), end: cx(stage, last) }
}

/** 同 `scanRowSpan`，竖直方向。 */
function scanColSpan(d: Decoded, stage: Stage, x: number, y0: number, y1: number, isColour: (p: Rgba) => boolean): { start: number; end: number } | null {
  const px = sx(stage, x)
  let first = -1
  let last = -1
  for (let py = Math.max(0, sy(stage, y0)); py <= Math.min(d.height - 1, sy(stage, y1)); py++) {
    if (!isColour(d.getPixel(px, py))) continue
    if (first < 0) first = py
    last = py
  }
  return first < 0 ? null : { start: cy(stage, first), end: cy(stage, last) }
}

/** 画布坐标 `x` 这一列、`y ∈ [y0, y1]` 里满足 `isColour` 的最长连续游程（画布坐标），没有则 null。 */
function scanCol(d: Decoded, stage: Stage, x: number, y0: number, y1: number, isColour: (p: Rgba) => boolean): { start: number; end: number } | null {
  const run = scanVerticalRun(d, sx(stage, x), Math.max(0, sy(stage, y0)), Math.min(d.height - 1, sy(stage, y1)), isColour)
  return run ? { start: cy(stage, run.start), end: cy(stage, run.end) } : null
}

/**
 * 画布坐标 `y` 这一行、`x ∈ [x0, x1]` 里**从左往右第一段**满足 `isColour` 的游程（画布坐标），没有则 null。
 * 「段」沿用 `scanHorizontalRun` 的口径（相邻命中之间空隙不超过 2 px 算同一段），另加一条：一段至少 2 px 宽才算（抗锯齿孤点不算）。
 *
 * 为什么不用最长段（`scanRow`）：鼓卷的第一个 tick 是实心圆，叠在本体之上——官方 `ArgonTickPiece.cs:45-53`（`IsFirstTick` 时是 `Circle`）、
 * `DrawableDrumRoll.cs:60-64`（tick 容器 `Depth = -1`，在本体之上）。它把头心处的中线切成两段：左段是端头的弧，左缘就是要量的外沿；
 * 右段是圆右边的本体，窗口里它常比左段长，取最长段就读到了它的左缘，也就是第一个 tick 圆的右缘（18d 失败截图的中线，窗口 [187.5, 292.5]：
 * 196–213 端头、214–265 实心圆（像素约 (176,165,151)，不满足鼓卷色判据）、266–292 本体；最长段读成 266）。
 */
function scanRowOuter(d: Decoded, stage: Stage, y: number, x0: number, x1: number, isColour: (p: Rgba) => boolean): { start: number; end: number } | null {
  const py = sy(stage, y)
  let run: { start: number; end: number } | null = null
  for (let px = Math.max(0, sx(stage, x0)); px <= Math.min(d.width - 1, sx(stage, x1)); px++) {
    if (isColour(d.getPixel(px, py))) {
      if (run === null) run = { start: px, end: px }
      else run.end = px
    } else if (run !== null && px - run.end > 2) {
      if (run.end > run.start) return { start: cx(stage, run.start), end: cx(stage, run.end) }
      run = null
    }
  }
  return run !== null && run.end > run.start ? { start: cx(stage, run.start), end: cx(stage, run.end) } : null
}

/**
 * 画布坐标 `x` 这一列、`y ∈ [y0, y1]` 里的鼓卷竖直外沿：**第一段的起点**（上缘）与**最后一段的终点**（下缘）。段的口径同 `scanRowOuter`。
 * 为什么不用最长段（`scanCol`）：头心处的列被第一个 tick 的实心圆切成上下两段（出处同 `scanRowOuter`），取最长段只会量到其中一段的边。
 */
function scanColOuter(d: Decoded, stage: Stage, x: number, y0: number, y1: number, isColour: (p: Rgba) => boolean): { start: number; end: number } | null {
  const px = sx(stage, x)
  const segs: { start: number; end: number }[] = []
  let run: { start: number; end: number } | null = null
  for (let py = Math.max(0, sy(stage, y0)); py <= Math.min(d.height - 1, sy(stage, y1)); py++) {
    if (isColour(d.getPixel(px, py))) {
      if (run === null) run = { start: py, end: py }
      else run.end = py
    } else if (run !== null && py - run.end > 2) {
      if (run.end > run.start) segs.push(run)
      run = null
    }
  }
  if (run !== null && run.end > run.start) segs.push(run)
  const first = segs[0]
  const last = segs[segs.length - 1]
  return first && last ? { start: cy(stage, first.start), end: cy(stage, last.end) } : null
}

async function startFixture(page: Page, beatmapSetId: number, longRollLen: number = FX.rollLongLen): Promise<void> {
  await importOszAndStart(page, buildFixtureTaiko18dOsz(beatmapSetId, longRollLen), 'fixture-taiko18d-drumroll')
  // `ResizeObserver` 追加纠正画布尺寸是异步的（同 39d）：等它落定再读舞台尺寸，否则读到的宽高与渲染器用的不是同一份。
  await page.waitForTimeout(400)
  await pauseOnce(page)
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 1）鼓卷的竖直位置与胶囊形状（钩子 + 像素）
// ---------------------------------------------------------------------------------------------------------------------------------

test('18d（D224）：鼓卷中心 y = 轨道中线（与打击音符同一中线），端头半径 = 半高且与长度无关，胶囊从「头心 − 半高」画到「尾心 + 半高」', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await startFixture(page, -18400)

  const stage = await readStage(page)
  const barHeight = officialBarHeight(stage.width, stage.height)
  const centreY = officialLaneCentreY(stage.width, stage.height)
  const hitTargetX = officialHitTargetX(stage.width, stage.height)
  const pxPerMs = officialPxPerMs(stage.width, stage.height, officialMultiplier(1))
  // 18e（D230）改写——原值 `barHeight * 0.5` → 新值 `barHeight * 0.475`。理由：官方 `TaikoHitObject.DEFAULT_SIZE = 0.475f`（`TaikoHitObject.cs:17`）、鼓卷高 `DrawableDrumRoll.cs:91`；
  // 18d 当时按本仓的 0.5 写，D230 登记了这个偏差。本用例判的性质不变（中线、端头半径 = 半高、胶囊两端位置、半圆形状）：容差 0.5 / 2 px 与颜色判据原样保留。
  const H = barHeight * 0.475 // 非 strong 物件高
  const r = H / 2
  const endTimes = await readEndTimes(page)
  const rec: Record<string, unknown> = { stage, barHeight, centreY, hitTargetX, H, r }
  currentRec = rec

  // 打击音符作中线对照：t = 12000 时音符正在判定线上。
  await seekPaused(page, FX.hitForCentreMs)
  const hitReading = await objectAt(page, FX.hitForCentreMs)
  expect(hitReading, '打击音符在物件时刻应在场').toBeDefined()
  rec.hitReading = hitReading

  const widths: Record<string, number> = {}
  const radii: Record<string, number> = {}
  for (const roll of [
    { ms: FX.rollShortMs, label: 'short' },
    { ms: FX.rollLongMs, label: 'long' },
  ]) {
    const endMs = endTimes.get(roll.ms)
    expect(endMs, `ruleset 里应有 time=${roll.ms} 的鼓卷（带 endTime）`).toBeDefined()
    await seekPaused(page, roll.ms)
    const reading = await objectAt(page, roll.ms)
    expect(reading, `${roll.label} 鼓卷在物件时刻应在场`).toBeDefined()
    const dr = reading!.drumRoll
    expect(dr, `${roll.label}：钩子读数应带 drumRoll`).toBeDefined()
    rec[roll.label] = { x: reading!.x, y: reading!.y, endMs, drumRoll: dr }

    expect(dr!.style, '内置皮肤应走胶囊形态').toBe('capsule')
    expect(Math.abs(reading!.y - centreY), `${roll.label} 鼓卷容器 y=${reading!.y}，应在轨道中线 ${centreY}`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    const bodyCentreY = (dr!.body.top + dr!.body.bottom) / 2
    expect(Math.abs(bodyCentreY - centreY), `${roll.label} 鼓卷包围盒竖直中点 ${bodyCentreY}，应在轨道中线 ${centreY}（真实包围盒，不是容器 y 的副本）`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect(Math.abs(reading!.y - hitReading!.y), `${roll.label} 鼓卷与打击音符应是同一条中线（${reading!.y} vs ${hitReading!.y}）`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    // 端头半径用 soft：钩子读数红了也继续往下跑像素扫描（两条独立证据各自红各自的，拔线时能分开看）。
    expect.soft(Math.abs(dr!.capRadiusLeft! - r), `${roll.label} 左端头半径 ${dr!.capRadiusLeft}，应为半高 ${r}`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect.soft(Math.abs(dr!.capRadiusRight! - r), `${roll.label} 右端头半径 ${dr!.capRadiusRight}，应为半高 ${r}`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)

    // 胶囊两端：头心 = 判定线（物件时刻），尾心 = 判定线 + 时长 × 屏上滚速；半径不随长度变。
    const tailX = hitTargetX + (endMs! - roll.ms) * pxPerMs
    expect(Math.abs(dr!.body.left - (hitTargetX - r)), `${roll.label} 胶囊左缘 ${dr!.body.left}，应为头心 ${hitTargetX} − 半高 ${r}`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect(Math.abs(dr!.body.right - (tailX + r)), `${roll.label} 胶囊右缘 ${dr!.body.right}，应为尾心 ${tailX} + 半高 ${r}`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect(Math.abs(dr!.body.bottom - dr!.body.top - H), `${roll.label} 鼓卷高 ${dr!.body.bottom - dr!.body.top}，应为 ${H}`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    widths[roll.label] = dr!.body.right - dr!.body.left
    radii[roll.label] = dr!.capRadiusLeft!
  }
  expect(widths.long! - widths.short!, '长鼓卷应明显长于短鼓卷（否则「半径与长度无关」这条没有判别力）').toBeGreaterThan(200)
  expect(Math.abs(radii.short! - radii.long!), '长短两条鼓卷的端头半径必须相同（与长度无关）').toBeLessThanOrEqual(0.01)

  // ---- 像素：短鼓卷在物件时刻的那一帧。头心 = 判定线，左端是半径 r 的半圆 ----
  await seekPaused(page, FX.rollShortMs)
  const decoded = await shot(page, testInfo, 'drumroll-short')
  const headCentreX = hitTargetX
  rec.pixelSamples = { body: pxAt(decoded, stage, headCentreX + r / 2, centreY), track: pxAt(decoded, stage, 500, centreY), aboveRoll: pxAt(decoded, stage, headCentreX + r / 2, centreY - H / 2 - 6) }
  const centreRow = scanRowOuter(decoded, stage, centreY, headCentreX - r - 8, headCentreX + r + 8, isRollColour)
  expect(centreRow, `y=${centreY}（轨道中线）应扫到鼓卷色`).not.toBeNull()
  rec.centreRow = centreRow
  expect(Math.abs(centreRow!.start - (headCentreX - r)), `像素：中线处鼓卷左缘 ${centreRow!.start}，应为头心 ${headCentreX} − 半径 ${r}（半圆的最左点）`).toBeLessThanOrEqual(PIXEL_TOL_PX)

  // 端头是圆的：离开中线 dy 时，左缘应在 `头心 − √(r² − dy²)`。旧实现（整张圆角矩形横向拉伸）的左缘是一条近似直线，两者差的量级是半径。
  const capSamples: { dy: number; expected: number; measured: number | null }[] = []
  for (const frac of [-0.75, -0.5, -0.25, 0.25, 0.5, 0.75]) {
    const dy = frac * r
    const row = scanRowOuter(decoded, stage, centreY + dy, headCentreX - r - 8, headCentreX + r + 8, isRollColour)
    const expected = headCentreX - Math.sqrt(r * r - dy * dy)
    capSamples.push({ dy, expected, measured: row ? row.start : null })
    expect(row, `dy=${dy.toFixed(1)}：应扫到鼓卷色`).not.toBeNull()
    expect(Math.abs(row!.start - expected), `dy=${dy.toFixed(1)}：半圆端头的左缘应为 ${expected.toFixed(2)}，实测 ${row!.start}（旧的拉伸圆角矩形会停在更靠右的位置）`).toBeLessThanOrEqual(PIXEL_TOL_PX + 0.5)
  }
  rec.capSamples = capSamples

  // 长鼓卷（length 560，胶囊宽 ≈ 514 px，是贴图宽高比 2 的 2.7 倍）在物件时刻的那一帧：端头仍须是同样的半圆。
  // 只验短卷分不出「端头被横向拉伸」——短卷的宽高比与贴图只差 6%，拉伸看不出来；长卷下拉伸的端头会把 dy = ±0.75r 处的左缘推远好几倍。
  await seekPaused(page, FX.rollLongMs)
  const decodedLong = await shot(page, testInfo, 'drumroll-long')
  const capSamplesLong: { dy: number; expected: number; measured: number | null }[] = []
  for (const frac of [-0.75, -0.5, -0.25, 0.25, 0.5, 0.75]) {
    const dy = frac * r
    const row = scanRowOuter(decodedLong, stage, centreY + dy, headCentreX - r - 8, headCentreX + r + 8, isRollColour)
    const expected = headCentreX - Math.sqrt(r * r - dy * dy)
    capSamplesLong.push({ dy, expected, measured: row ? row.start : null })
    expect(row, `长卷 dy=${dy.toFixed(1)}：应扫到鼓卷色`).not.toBeNull()
    expect(Math.abs(row!.start - expected), `长卷 dy=${dy.toFixed(1)}：半圆端头的左缘应为 ${expected.toFixed(2)}，实测 ${row!.start}（端头被横向拉伸成椭圆时，离开中线处的左缘会比半圆更靠右）`).toBeLessThanOrEqual(PIXEL_TOL_PX + 0.5)
  }
  rec.capSamplesLong = capSamplesLong
  // 竖直跨度：沿头心所在的列扫，鼓卷占 [中线 − H/2, 中线 + H/2]。
  const column = scanColOuter(decoded, stage, headCentreX, centreY - H, centreY + H, isRollColour)
  expect(column, '头心处的竖直列应扫到鼓卷色').not.toBeNull()
  rec.column = column
  expect(Math.abs(column!.start - (centreY - H / 2)), `鼓卷上缘 ${column!.start}，应为 ${centreY - H / 2}`).toBeLessThanOrEqual(PIXEL_TOL_PX)
  expect(Math.abs(column!.end - (centreY + H / 2)), `鼓卷下缘 ${column!.end}，应为 ${centreY + H / 2}`).toBeLessThanOrEqual(PIXEL_TOL_PX)

  await saveJson(testInfo, '18d-shape.json', rec)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 2）进场边缘（钩子）
// ---------------------------------------------------------------------------------------------------------------------------------

test('18d（D225）：物件第一次在场时整个在画布右缘之外（中心离右缘一个 barHeight/2 的余量），出场后到右缘之前一直在场；SV 不同的物件各自按自己的滚速', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await startFixture(page, -18410)

  const stage = await readStage(page)
  const width = stage.width
  const edge = (await snapshot(page)).trackRightEdgePx
  expect(edge, '轨道右缘（渲染器用来摆物件的那个量）应等于画布宽').toBe(width)
  const margin = officialEntryMarginPx(width, stage.height)
  const rec: Record<string, unknown> = { stage, edge, margin, pxPerMsBase: officialPxPerMs(width, stage.height, officialMultiplier(1)) }
  currentRec = rec

  // 各物件相对基准（第一个物件）的滚速比：从 ruleset 读，不把 SV 当比值（见夹具头注释）。
  const speeds = await readTaikoScrollSpeeds(page)
  const speedAt = (t: number): number => {
    const e = speeds.find((o) => o.time === t)
    expect(e, `ruleset 里应有 time=${t} 的物件`).toBeDefined()
    return e!.scrollPxPerMs
  }
  const baseSpeed = speedAt(FX.hitMs)
  const ratioOf = (t: number): number => speedAt(t) / baseSpeed
  rec.speedRatios = { slowHit: ratioOf(FX.slowHitMs), slowRoll: ratioOf(FX.slowRollMs), fastHit: ratioOf(FX.fastHitMs) }
  expect(ratioOf(FX.slowHitMs), '慢物件的 s/base 应 < 1（夹具的慢段 SV 要生效）').toBeLessThan(1)
  expect(ratioOf(FX.fastHitMs), '快物件的 s/base 应 > 1').toBeGreaterThan(1)

  // 期望的屏上速度由官方 Multiplier 算（SM 与拍长是夹具常量，SV 是夹具的 SV 段），不由 ruleset 的比值推；ruleset 的比值只做上面的符号检查。
  const cases = [
    { label: 'SV 1 的鼓卷（短）', timeMs: FX.rollShortMs, multiplier: officialMultiplier(1) },
    { label: 'SV 1 的音符', timeMs: FX.hitForCentreMs, multiplier: officialMultiplier(1) },
    { label: '慢段（SV 0.7）的音符', timeMs: FX.slowHitMs, multiplier: officialMultiplier(FX.slowSv) },
    { label: '慢段（SV 0.7）的鼓卷', timeMs: FX.slowRollMs, multiplier: officialMultiplier(FX.slowSv) },
    { label: '快段（SV 2）的音符', timeMs: FX.fastHitMs, multiplier: officialMultiplier(FX.fastSv) },
  ]
  const bad: string[] = []
  for (const c of cases) {
    const lead = officialAppearLeadMs(width, stage.height, c.multiplier)
    const predicted = c.timeMs - lead
    // 二分下界 0：所有物件的出场时刻都晚于 0（最早的鼓卷 6000 − 5399 = 601 ms）；上界 S − 500：此时物件已走过右缘、必然在场。
    const f: FirstVisible = await findFirstVisible(page, c.timeMs, 0, c.timeMs - 500)
    const entry: Record<string, unknown> = { ...c, predictedFirstVisibleMs: predicted, firstVisibleMs: f.tMs, note: f.note, probes: f.probes, atFirst: f.atFirst, later: f.later }
    rec[c.label] = entry
    if (f.tMs === null || !f.atFirst || !f.later || f.atFirst.x === null || f.later.x === null) {
      bad.push(`${c.label}：二分前提不成立：${f.note}`)
      continue
    }
    const v = (f.atFirst.x - f.later.x) / (f.later.trackTimeMs - f.atFirst.trackTimeMs) // px/ms，物件向左走
    entry.speedPxPerMs = v
    if (Math.abs(f.tMs - predicted) > TIME_TOL_MS) {
      bad.push(`${c.label}：第一次出现在 t=${f.tMs} ms，预测（含出场余量）= ${predicted.toFixed(1)} ms（差 ${(f.tMs - predicted).toFixed(1)}，容差 ${TIME_TOL_MS}）`)
    }
    const want = width + margin
    const lower = want - v * (1 + SEEK_TOL_MS) - EPS_PX
    const upper = want + EPS_PX
    if (!(f.atFirst.x >= lower && f.atFirst.x <= upper)) {
      bad.push(`${c.label}：第一次出现（t=${f.tMs} ms）时 x=${f.atFirst.x.toFixed(3)}，应在画布右缘之外一个余量 ${want}（允许 [${lower.toFixed(3)}, ${upper.toFixed(3)}]）；修前是 x≈${width}（物件中心恰在右缘、一半已在画内）`)
    }
    if (!(f.atFirst.x > width + 1)) bad.push(`${c.label}：第一次出现时 x=${f.atFirst.x.toFixed(3)} 没有在画布右缘 ${width} 之外`)

    // 到右缘之前一直在场：从出场时刻到「中心到右缘」（S − preempt）之间取若干采样点，逐一在场且 x 单调向左。
    const preempt = officialTimeRangeMs(width, stage.height) / c.multiplier
    const toEdgeMs = c.timeMs - preempt - f.tMs
    let previous = f.atFirst.x
    let samples = 0
    for (let i = 1; i <= 4; i++) {
      const t = Math.round(f.tMs + (toEdgeMs * i) / 5)
      const p = await readPresenceAt(page, t, c.timeMs)
      samples++
      if (!p.present || p.x === null) {
        bad.push(`${c.label}：出场后 t=${t} ms 不在场（到右缘之前应一直在场）`)
        break
      }
      if (!(p.x < previous)) bad.push(`${c.label}：t=${t} ms 的 x=${p.x} 没有比上一采样点 ${previous} 更靠左`)
      previous = p.x
    }
    entry.continuitySamples = samples
  }

  await saveJson(testInfo, '18d-entry.json', rec)
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 3）导入皮肤的尾盖（钩子 + 像素）
// ---------------------------------------------------------------------------------------------------------------------------------

/** 尾盖贴图 100×200（长宽比 0.5）；主体贴图 64×64（长卷下被拉满，像素判据只看颜色分界）。 */
const TAIL_TEXTURE = { width: 100, height: 200 }
const TAIL_ASPECT = TAIL_TEXTURE.width / TAIL_TEXTURE.height

function buildImportedSkin(includeTail: boolean): Buffer {
  const files: Record<string, Buffer> = { 'taiko-roll-middle.png': buildSolidColorPng(64, 64, [0, 255, 0, 255]) }
  if (includeTail) files['taiko-roll-end.png'] = buildSolidColorPng(TAIL_TEXTURE.width, TAIL_TEXTURE.height, [255, 0, 255, 255])
  return buildTaikoSkinOskFiles(files)
}

async function importSkin(page: Page, osk: Buffer, name: string): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-skin-import').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: osk })
  await expect(page.getByTestId('settings-skin-import-label')).toBeVisible({ timeout: 10000 })
  const closeButton = page.getByTestId('settings-close')
  if (await closeButton.count()) await closeButton.click()
  else await page.keyboard.press('Escape')
}

test('18d（D226）：导入皮肤带 taiko-roll-end——尾盖出现在鼓卷尾部（左缘 = 主体右缘 = 结束时刻，宽 H·ar），主体拉满 [头心, 尾心]', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importSkin(page, buildImportedSkin(true), 'fixture-18d-tail.osk')
  // 长鼓卷在官方标度下的尾心 x = 240 + 2000 ms × 0.588 px/ms = 1416 > 画布宽 1280：尾盖整个在屏外，像素扫描看不到（18h 第二阶段，2026-10-27）。
  // 这里只把这条鼓卷缩到 1200 ms（length 336：336 / (SM 1.4 × 100 × SV 1) × 500 = 1200），尾心 ≈ 946，尾盖在屏内。
  // 测的仍是同一件事（尾盖在鼓卷尾部、左缘 = 主体右缘 = 结束时刻）；时长与 `FX.rollLongLen` 的区别只在这一条用例里。
  await startFixture(page, -18420, 336)

  const stage = await readStage(page)
  const width = stage.width
  const centreY = officialLaneCentreY(width, stage.height)
  const hitTargetX = officialHitTargetX(width, stage.height)
  const H = officialBarHeight(width, stage.height) * 0.475 // 18e：原 0.5，见上方第一处改写的理由（官方 DEFAULT_SIZE）
  const endMs = (await readEndTimes(page)).get(FX.rollLongMs)
  expect(endMs, 'ruleset 里应有长鼓卷的 endTime').toBeDefined()

  await seekPaused(page, FX.rollLongMs)
  const reading = await objectAt(page, FX.rollLongMs)
  expect(reading, '长鼓卷在物件时刻应在场').toBeDefined()
  const dr = reading!.drumRoll
  expect(dr, '鼓卷读数应带 drumRoll').toBeDefined()
  expect(dr!.style, '导入皮肤应走 legacy 形态（taiko-roll-middle 存在）').toBe('legacy')
  expect.soft(dr!.tail, '导入皮肤带 taiko-roll-end：应有尾盖').not.toBeNull() // soft：钩子读不到尾盖时仍继续跑像素扫描（两条独立证据各自红各自的）

  const tailX = hitTargetX + (endMs! - FX.rollLongMs) * officialPxPerMs(width, stage.height, officialMultiplier(1))
  const rec: Record<string, unknown> = { stage, H, centreY, hitTargetX, tailX, endMs, reading: { x: reading!.x, y: reading!.y, drumRoll: dr } }
  currentRec = rec
  expect(Math.abs(dr!.body.left - hitTargetX), `主体左缘 ${dr!.body.left}，应为头心 ${hitTargetX}（legacy 主体拉满 [头心, 尾心]，不向左伸出半高）`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
  expect(Math.abs(dr!.body.right - tailX), `主体右缘 ${dr!.body.right}，应为尾心 ${tailX}`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
  expect(Math.abs((dr!.body.top + dr!.body.bottom) / 2 - centreY), '主体竖直居中').toBeLessThanOrEqual(GEOMETRY_TOL_PX)
  const tailReading = dr!.tail
  if (tailReading) {
    expect(Math.abs(tailReading.left - tailX), `尾盖左缘 ${tailReading.left}，应接在结束时刻 ${tailX}`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect(Math.abs(tailReading.left - dr!.body.right), '尾盖左缘 = 主体右缘').toBeLessThanOrEqual(0.01)
    expect(Math.abs(tailReading.right - tailReading.left - H * TAIL_ASPECT), `尾盖宽 ${tailReading.right - tailReading.left}，应为 H·ar = ${H * TAIL_ASPECT}（FillMode.Fit）`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect(Math.abs(tailReading.bottom - tailReading.top - H), `尾盖高 ${tailReading.bottom - tailReading.top}，应为 ${H}`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect(Math.abs((tailReading.top + tailReading.bottom) / 2 - centreY), '尾盖竖直居中').toBeLessThanOrEqual(GEOMETRY_TOL_PX)
  }

  const decoded = await shot(page, testInfo, 'drumroll-imported-tail')
  rec.pixelSamples = {
    body: pxAt(decoded, stage, hitTargetX + 100, centreY),
    tail: pxAt(decoded, stage, tailX + (H * TAIL_ASPECT) / 2, centreY),
    track: pxAt(decoded, stage, tailX + H * TAIL_ASPECT + 20, centreY),
  }
  // 前提：扫描区间整个落在画布内（越界会被静默夹到截图边缘，扫描空转）。
  expect(hitTargetX + 4 >= 0 && tailX - 4 < stage.width, `主体行扫描区间 [${hitTargetX + 4}, ${tailX - 4}] 没有整个落在画布内（画布宽 ${stage.width}）`).toBe(true)
  expect(tailX - 4 >= 0 && tailX + H * TAIL_ASPECT + 8 < stage.width, `尾盖行扫描区间 [${tailX - 4}, ${tailX + H * TAIL_ASPECT + 8}] 没有整个落在画布内（画布宽 ${stage.width}）`).toBe(true)
  expect(centreY - H >= 0 && centreY + H < stage.height, `尾盖列扫描区间 [${centreY - H}, ${centreY + H}] 没有整个落在画布内（纵向扫描，画布高 ${stage.height}）`).toBe(true)
  // 主体：中线那一行从判定线到尾心是主体色（绿）。
  const bodyRow = scanRow(decoded, stage, centreY, hitTargetX + 4, tailX - 4, isBodyColour)
  expect(bodyRow, '主体那一行应扫到主体色（绿）').not.toBeNull()
  rec.bodyRow = bodyRow
  // 尾盖：从尾心附近往右扫洋红；左缘 = 尾心，右缘 = 尾心 + H·ar。
  const tailRow = scanRowSpan(decoded, stage, centreY, tailX - 4, tailX + H * TAIL_ASPECT + 8, isTailColour)
  expect(tailRow, `尾心 ${tailX} 往右应扫到尾盖色（洋红）——修前 taiko-roll-end 没人读，这里整段是轨道条`).not.toBeNull()
  rec.tailRow = tailRow
  expect(Math.abs(tailRow!.start - tailX), `像素：尾盖左缘 ${tailRow!.start}，应为 ${tailX}`).toBeLessThanOrEqual(PIXEL_TOL_PX)
  expect(Math.abs(tailRow!.end - (tailX + H * TAIL_ASPECT)), `像素：尾盖右缘 ${tailRow!.end}，应为 ${tailX + H * TAIL_ASPECT}`).toBeLessThanOrEqual(PIXEL_TOL_PX)
  // 尾盖竖直跨度 = H（贴图长宽比 0.5，Fit 后高 = 宽 / ar = H）。
  const tailColumn = scanColSpan(decoded, stage, tailX + (H * TAIL_ASPECT) / 2, centreY - H, centreY + H, isTailColour)
  expect(tailColumn, '尾盖的竖直列应扫到尾盖色').not.toBeNull()
  rec.tailColumn = tailColumn
  expect(Math.abs(tailColumn!.start - (centreY - H / 2)), `尾盖上缘 ${tailColumn!.start}，应为 ${centreY - H / 2}`).toBeLessThanOrEqual(PIXEL_TOL_PX)
  expect(Math.abs(tailColumn!.end - (centreY + H / 2)), `尾盖下缘 ${tailColumn!.end}，应为 ${centreY + H / 2}`).toBeLessThanOrEqual(PIXEL_TOL_PX)

  await saveJson(testInfo, '18d-imported-tail.json', rec)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('18d（D226）：导入皮肤缺 taiko-roll-end——不画尾盖（官方 tailCircle 空纹理）：钩子里没有尾盖，同一帧里主体色（正对照）扫得到而尾盖色扫不到', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importSkin(page, buildImportedSkin(false), 'fixture-18d-notail.osk')
  // 夹具长度同「带尾盖」那条，理由见那条里 startFixture 上方的注释。
  await startFixture(page, -18430, 336)

  const stage = await readStage(page)
  const centreY = officialLaneCentreY(stage.width, stage.height)
  const hitTargetX = officialHitTargetX(stage.width, stage.height)
  const H = officialBarHeight(stage.width, stage.height) * 0.475 // 18e：原 0.5，见上方第一处改写的理由（官方 DEFAULT_SIZE）
  const endMs = (await readEndTimes(page)).get(FX.rollLongMs)
  expect(endMs, 'ruleset 里应有长鼓卷的 endTime').toBeDefined()
  const tailX = hitTargetX + (endMs! - FX.rollLongMs) * officialPxPerMs(stage.width, stage.height, officialMultiplier(1))

  await seekPaused(page, FX.rollLongMs)
  const dr = (await objectAt(page, FX.rollLongMs))?.drumRoll
  expect(dr, '鼓卷读数应带 drumRoll').toBeDefined()
  expect(dr!.style).toBe('legacy')
  expect(dr!.tail, '缺 taiko-roll-end：钩子里不应有尾盖').toBeNull()

  const decoded = await shot(page, testInfo, 'drumroll-imported-notail')
  currentRec = { stage, centreY, hitTargetX, H, tailX, drumRoll: dr, pixelSamples: { body: pxAt(decoded, stage, hitTargetX + 100, centreY), afterTail: pxAt(decoded, stage, tailX + 20, centreY), afterTail2: pxAt(decoded, stage, tailX + H * TAIL_ASPECT / 2, centreY) } }
  // 前提：扫描区间整个落在画布内（越界会被静默夹到截图边缘，扫描空转）。
  expect(hitTargetX + 4 >= 0 && tailX - 4 < stage.width, `主体行扫描区间 [${hitTargetX + 4}, ${tailX - 4}] 没有整个落在画布内（画布宽 ${stage.width}）`).toBe(true)
  expect(tailX + 2 >= 0 && tailX + H * TAIL_ASPECT + 40 < stage.width, `尾盖负对照扫描区间 [${tailX + 2}, ${tailX + H * TAIL_ASPECT + 40}] 没有整个落在画布内（画布宽 ${stage.width}）`).toBe(true)
  const bodyRow = scanRow(decoded, stage, centreY, hitTargetX + 4, tailX - 4, isBodyColour)
  expect(bodyRow, '正对照：主体那一行仍应是主体色（绿）——同一帧里证明扫描与判据本身有效').not.toBeNull()
  const strayTail = scanRow(decoded, stage, centreY, tailX + 2, tailX + H * TAIL_ASPECT + 40, isTailColour)
  expect(strayTail, '尾心右侧不应出现尾盖色（洋红）').toBeNull()
  await saveJson(testInfo, '18d-imported-notail.json', { stage, centreY, hitTargetX, H, tailX, drumRoll: dr, bodyRow, strayTail })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 4）HD：淡出起点仍是 S − preempt，与出场时刻是两件事（钩子读 alpha）
// ---------------------------------------------------------------------------------------------------------------------------------

test('18d（D225）：HD 下物件出场后先保持不透明，淡出从 S − preempt 起、时长 0.375·preempt（TaikoModHidden.cs:51-57），不跟着出场时刻提前', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await disableBreakLighten(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-taiko18d-hd.osz', mimeType: 'application/octet-stream', buffer: buildFixtureTaiko18dOsz(-18440) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await openSongSelectMods(page)
  const hdChip = page.getByTestId('mod-chip-hd')
  await hdChip.click()
  await expect(hdChip).toHaveClass(/active/)
  await closeSongSelectMods(page)
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
  await page.waitForTimeout(400)
  await pauseOnce(page)

  const stage = await readStage(page)
  const rec: Record<string, unknown> = { stage }
  currentRec = rec
  expect((await snapshot(page)).hidden, '前提：HD 已生效（钩子 hidden = true）').toBe(true)

  // 被测物件：时刻 13500 的音符（SV 1，Multiplier 2.8；下标 3——增强可见只管第一个物件）。
  const S = FX.hitForCentreMs
  const multiplier = officialMultiplier(1)
  const preempt = officialTimeRangeMs(stage.width, stage.height) / multiplier
  const lead = officialAppearLeadMs(stage.width, stage.height, multiplier)
  const fadeMs = 0.375 * preempt
  rec.preempt = preempt
  rec.lead = lead
  rec.fadeMs = fadeMs
  // 门槛：出场与淡出起点之差 = preempt × (余量/轨道宽)，与 Multiplier 成反比。Multiplier 2.8 下约 159 ms（旧值 446 ms 是 Multiplier 1 算的）。
  // 门槛从 300 ms 改成 20 个 seek 容差（40 ms）：夹具里任何物件的差都到不了 300 ms（SV 0.7 的慢段也只有约 228 ms），
  // 40 ms 仍远大于 seek 误差，下面三个采样（出场后、中点、淡出起点前）的判别力不变。
  expect(lead - preempt, `前提：出场比淡出起点早得足够多（SV 1 下约 ${(lead - preempt).toFixed(1)} ms），下面的断言才有判别力`).toBeGreaterThan(20 * SEEK_TOL_MS)

  const alphaAt = async (t: number): Promise<number> => {
    await seekPaused(page, t)
    const reading = await objectAt(page, S)
    expect(reading, `t=${t} ms：物件应在场`).toBeDefined()
    return reading!.alpha
  }
  const samples: Record<string, number> = {}
  const appearAt = S - lead // S − lead
  const fadeStart = S - preempt // S − preempt
  samples.justAppeared = await alphaAt(Math.ceil(appearAt) + 2)
  samples.midBetween = await alphaAt(Math.round((appearAt + fadeStart) / 2))
  samples.beforeFadeStart = await alphaAt(Math.floor(fadeStart) - 2)
  samples.fadeHalf = await alphaAt(Math.round(fadeStart + fadeMs / 2))
  samples.fadeEnd = await alphaAt(Math.round(fadeStart + fadeMs) + 2)
  rec.alphaSamples = samples

  const bad: string[] = []
  const near = (a: number, want: number, tol: number): boolean => Math.abs(a - want) <= tol
  if (!near(samples.justAppeared!, 1, 1e-6)) bad.push(`刚出场（S − ${lead.toFixed(1)} + 2）alpha=${samples.justAppeared}，应为 1`)
  if (!near(samples.midBetween!, 1, 1e-6)) bad.push(`出场到淡出起点的中点 alpha=${samples.midBetween}，应为 1（淡出起点是 S − preempt，不是出场时刻）`)
  if (!near(samples.beforeFadeStart!, 1, 1e-6)) bad.push(`淡出起点前 2 ms alpha=${samples.beforeFadeStart}，应为 1`)
  // 淡出过半：线性，alpha = 1 − (t − fadeStart)/fadeMs；seek 落点取整 + SEEK_TOL_MS 的误差折算进 alpha 的容差。
  const alphaTol = (SEEK_TOL_MS + 1) / fadeMs + 1e-6
  if (!near(samples.fadeHalf!, 0.5, alphaTol)) bad.push(`淡出过半 alpha=${samples.fadeHalf}，应为 0.5（容差 ${alphaTol.toFixed(4)}）`)
  if (!near(samples.fadeEnd!, 0, 1e-6)) bad.push(`淡出结束后 alpha=${samples.fadeEnd}，应为 0`)
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
