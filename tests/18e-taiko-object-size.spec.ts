// 18e：taiko 物件尺寸照官方 `DEFAULT_SIZE`，导入皮肤的鼓卷头圆——端到端 spec（钩子读真实包围盒 + 渲染像素复核）。
//
// 契约（票面「验收」第 1 条与「范围追加」，四件，各自一条用例，拔线时各红各自那条）：
//   A. 内置皮肤：普通打击音符 / 普通鼓卷 / 摇铃 / 判定圈的边长（直径）= 官方 `DEFAULT_SIZE = 0.475` × 轨道高（200 个局部单位 = `barHeight`）；
//      摇铃环半径 = 本体半径；判定圈外圈 = 一个普通音符的大小、内圈 × 0.85、同心于判定线。→ 拔线 m1（尺寸改回 0.5）红。
//   B. 强打击音符 / 强鼓卷 = 同帧普通物件 × `STRONG_SCALE = 1/0.65`（读数之比，与 DEFAULT_SIZE 无关）。→ 拔线 m2（强音符倍率去掉）红。
//   C. 导入皮肤（带 `taikohitcircle`、`taiko-roll-middle`）：鼓卷头心处有头圆，包围盒与同尺寸规则下的打击音符一致；像素上头圆在主体起点（判定线）左侧可见。→ 拔线 m3（头圆不画）红。
//   D. 内置皮肤：鼓卷没有头圆（Argon 不处理 `DrumRollHead`）。→ 拔线 m4（头圆在内置皮肤下也画）红。
//   E. 输入鼓面：外圈直径 = 官方 180 单位 × Scale 0.9 = 0.81 × 轨道高，内盘 = 外圈 × 0.7，圆心 (0.45 × 轨道高, 轨道中线)。→ 拔线 m5（鼓面改回 drumWidth / drumWidth × 0.62）红。
//   F. 判定圈上下短条：普通混合、不透明白色，被容器裁到轨道内（可见长 = 条长 − 4 单位）；内外圈才是加色 alpha 0.1。→ 拔线 m6（短条改成加色 alpha 0.1）红。
//
// 官方（`pinned-b11b274d`）：
//   - `TaikoHitObject.cs:17` `DEFAULT_SIZE = 0.475f`；`TaikoStrongableHitObject.cs:20,25` `STRONG_SCALE = 1/0.65f`、`DEFAULT_STRONG_SIZE = DEFAULT_SIZE × STRONG_SCALE`；
//   - `DrawableHit.cs:79`（`RelativeSizeAxes = Both` + `FillMode.Fit`）、`DrawableDrumRoll.cs:91`、`DrawableSwell.cs:67` 都以它为边长比例，容器是高 200 单位的 `HitObjectContainer`；
//   - `LegacyCirclePiece.cs:106-107`：导入皮肤每层 `Scale = DrawHeight/128`；`TaikoLegacySkinTransformer.cs:109-113`：`taiko-roll-middle` 存在 → 鼓卷头圆 = `LegacyCirclePiece`；
//   - `ArgonHitTarget.cs:45,57`：判定圈外圈 = `DEFAULT_SIZE`、内圈 = `DEFAULT_SIZE × 0.85`（白色、加色混合、alpha 0.1）；
//     `:26-35,61-69`：上下短条没设 `Blending` / `Alpha` / `Colour`（普通混合、不透明白色），外层容器 `Masking = true`（`:21`）裁掉偏出的 4 单位；
//   - `TaikoPlayfield.cs:32` `INPUT_DRUM_WIDTH = 180`、`ArgonInputDrum.cs:53` `Scale = 0.9`、`:36` `rim_size = 0.3`：鼓面外圈 = 162 单位，内盘 = 外圈 × 0.7。
//
// 测量纪律（同 18d / 22h-2）：期望值全部由本文件自己的公式从页面读到的舞台宽高算出（`official*`），不 import `layout.ts`、渲染器的常量；
// 钩子读数是真实 Pixi 世界包围盒（不是公式副本）；像素断言扫真实解码的截图。「某处没有东西」不单独用像素证明：先读钩子，再在同一帧里配一个正期望对照。
// 判据阈值定之前先读现场像素值，留档在 annotations（`18e-readings`）。

import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { getStageBox, importOszAndStart, pauseOnce, saveJson, seekPaused } from './helpers/catch19f-page'
import { importSkinViaSettings } from './helpers/skinImport'
import { hideHudForPixels } from './helpers/pauseMenu'
import { buildSolidColorPng, buildTaikoSkinOskFiles, decodePng, scanHorizontalRun, scanVerticalRun } from './helpers/skin39d'
import { buildOsz, readVisibility, type TaikoVisibilitySnapshot } from './helpers/visibility22h'
import type { CirclePieceReading, DrumRollPixelRect, TaikoDrumReading, TaikoHitTargetReading, TaikoSwellReading, VisibilityObjectReading } from '../src/modes/shared/visibilityHook.ts'

/** 钩子读数的几何容差（px）。 */
const GEOMETRY_TOL_PX = 0.5
/** 像素判据的容差（px）：抗锯齿 + 截图取整。 */
const PIXEL_TOL_PX = 2

// ---------------------------------------------------------------------------------------------------------------------------------
// 夹具（自造，非社区谱面）：一行红线 120 BPM，SV 1。物件相隔 6 s（> 进场 5.4 s），seek 到某物件时它是画面上唯一靠近判定线的物件。
// 鼓卷 = 滑条（taiko 转换，`src/modes/taiko/convert.ts`），长 140 → 500 ms；强 = hitSound 位 4（Finish）。
// ---------------------------------------------------------------------------------------------------------------------------------

const FX = {
  hitMs: 3000,
  hitStrongMs: 9000,
  rollMs: 15000,
  rollStrongMs: 21000,
  swellMs: 27000,
  swellEndMs: 29000,
  padMs: 33000,
  audioMs: 36000,
  quietMs: 1000, // 判定圈单独可见的时刻：第一个物件（3000）还远在右边
} as const

function buildFixture18eOsz(beatmapSetId: number): Buffer {
  const hit = (t: number, hitSound = 0): string => `256,192,${t},1,${hitSound},0:0:0:0:`
  const roll = (t: number, hitSound = 0): string => `256,192,${t},2,${hitSound},L|396:192,1,140`
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 1

[Metadata]
Title:18e Taiko Object Size
TitleUnicode:18e Taiko Object Size
Artist:18e
ArtistUnicode:18e
Creator:18e
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${beatmapSetId}

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
${[hit(FX.hitMs), hit(FX.hitStrongMs, 4), roll(FX.rollMs), roll(FX.rollStrongMs, 4), `256,192,${FX.swellMs},8,0,${FX.swellEndMs}`, hit(FX.padMs)].join('\n')}
`
  return buildOsz('fixture-taiko18e-size', text, FX.audioMs)
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 官方公式（手写，不 import 产品）
// ---------------------------------------------------------------------------------------------------------------------------------

/** 官方字面值：`TaikoHitObject.cs:17`、`TaikoStrongableHitObject.cs:20`。 */
const DEFAULT_SIZE = 0.475
/** `ArgonCirclePiece.cs:20` `ICON_SIZE = 20 / 70f`：摇铃中心图标（星号）的边长相对本体直径（`ArgonSwellCirclePiece.cs:23-31`）。 */
const ICON_SIZE = 20 / 70
const STRONG_SCALE = 1 / 0.65

/** `TaikoPlayfieldAdjustmentContainer.cs:36-56`：相对高度（宽高比夹紧、封顶 1/3）× 画布高 = barHeight（= 200 个局部单位）。 */
function officialBarHeight(width: number, height: number): number {
  let relativeHeight = 200 / 768
  const aspect = width / height
  if (aspect > 16 / 9) relativeHeight *= aspect / (16 / 9)
  else if (aspect < 5 / 4) relativeHeight *= aspect / (5 / 4)
  return height * Math.min(relativeHeight, 1 / 3)
}
/** 轨道上缘：`Y = 135/480` × 画布高（`TaikoPlayfieldAdjustmentContainer.cs:29`）。 */
function officialBarTop(height: number): number {
  return (height * 135) / 480
}
/** 轨道中线：`Y = 135/480`（`TaikoPlayfieldAdjustmentContainer.cs:29`）+ playfield 高的一半。 */
function officialLaneCentreY(width: number, height: number): number {
  return (height * 135) / 480 + officialBarHeight(width, height) / 2
}
/** 判定线 = 256 个局部单位（`TaikoPlayfield.cs:32,95,57-58,138`）。 */
function officialHitTargetX(width: number, height: number): number {
  return (officialBarHeight(width, height) * 256) / 200
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 读数 / 像素工具
// ---------------------------------------------------------------------------------------------------------------------------------

type Hook = TaikoVisibilitySnapshot & { readonly hitTarget: TaikoHitTargetReading; readonly drum: TaikoDrumReading }

async function snapshot(page: Page): Promise<Hook> {
  const snap = await readVisibility<Hook>(page)
  expect(snap, '钩子 __owVisibility 应存在').not.toBeNull()
  expect(snap!.mode).toBe('taiko')
  return snap!
}

function objectAt(snap: Hook, timeMs: number): VisibilityObjectReading | undefined {
  return snap.objects.find((o) => o.time === timeMs)
}

const wOf = (r: DrumRollPixelRect): number => r.right - r.left
const hOf = (r: DrumRollPixelRect): number => r.bottom - r.top
const cxOf = (r: DrumRollPixelRect): number => (r.left + r.right) / 2
const cyOf = (r: DrumRollPixelRect): number => (r.top + r.bottom) / 2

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

async function shot(page: Page, testInfo: TestInfo, tag: string): Promise<Decoded> {
  const png = await page.screenshot()
  const dir = testInfo.outputPath('18e-visual')
  mkdirSync(dir, { recursive: true })
  writeFileSync(`${dir}/${tag}.png`, png)
  await testInfo.attach(`${tag}.png`, { path: `${dir}/${tag}.png`, contentType: 'image/png' })
  return decodePng(png)
}

let currentRec: Record<string, unknown> | null = null
test.afterEach(async ({}, testInfo) => {
  if (currentRec) testInfo.annotations.push({ type: '18e-readings', description: JSON.stringify(currentRec) })
  currentRec = null
})

const sx = (stage: Stage, x: number): number => Math.round((stage.left + x) * stage.dpr)
const sy = (stage: Stage, y: number): number => Math.round((stage.top + y) * stage.dpr)
const cx = (stage: Stage, px: number): number => px / stage.dpr - stage.left
const cy = (stage: Stage, py: number): number => py / stage.dpr - stage.top
const pxAt = (d: Decoded, stage: Stage, x: number, y: number): Rgba => d.getPixel(sx(stage, x), sy(stage, y))

// 仪器校准（第二段，2026-10-21）：`scanHorizontalRun` / `scanVerticalRun` 返回的是命中像素的下标；像素 i 覆盖 [i, i+1)，所以游程的右 / 下边缘坐标是 `end + 1`，
// 不是 `end`。不加 1 时，长度读数在已知精确尺寸的参考图形上系统偏小：DPR 1 下鼓面灰游程 −1.875 / −1.81（1280 / 1920）、短条可见长 −1.73（1280）/ −2.10（1920），
// 已贴着 `PIXEL_TOL_PX = 2`。加 1 之后同一批参考图形的误差落在 −1.10 … +0.72 px 之间。容差、判据函数、被判的性质都没动；改的是读数到边缘坐标的换算。
function scanRow(d: Decoded, stage: Stage, y: number, x0: number, x1: number, isColour: (p: Rgba) => boolean): { start: number; end: number } | null {
  const run = scanHorizontalRun(d, sy(stage, y), Math.max(0, sx(stage, x0)), Math.min(d.width - 1, sx(stage, x1)), isColour)
  return run ? { start: cx(stage, run.start), end: cx(stage, run.end + 1) } : null
}
function scanCol(d: Decoded, stage: Stage, x: number, y0: number, y1: number, isColour: (p: Rgba) => boolean): { start: number; end: number } | null {
  const run = scanVerticalRun(d, sx(stage, x), Math.max(0, sy(stage, y0)), Math.min(d.height - 1, sy(stage, y1)), isColour)
  return run ? { start: cy(stage, run.start), end: cy(stage, run.end + 1) } : null
}
/** 竖直方向的外缘：第一个与最后一个命中像素之间不要求连续（339 起内置咚的圆心是暗的，连续段只到外环为止）。结束边与 `scanCol` 一样是最后一个像素的下边界。 */
function scanColOuterEdges(d: Decoded, stage: Stage, x: number, y0: number, y1: number, isColour: (p: Rgba) => boolean): { start: number; end: number } | null {
  const px = sx(stage, x)
  const lo = Math.max(0, sy(stage, y0))
  const hi = Math.min(d.height - 1, sy(stage, y1))
  let first = -1
  let last = -1
  for (let y = lo; y <= hi; y++) {
    if (isColour(d.getPixel(px, y))) {
      if (first < 0) first = y
      last = y
    }
  }
  return first < 0 ? null : { start: cy(stage, first), end: cy(stage, last + 1) }
}

/**
 * 「咚」色：内置 Argon 咚（`taikoArgonDon()`，339）的外环是 accent 竖直渐变 (241,0,0)→(167,0,0)，外圈半透明带约 (104,2,3)；导入皮肤的旧咚（`taikoDon()` 乘 `DON_TINT 0xe0334d`）是 (197,45,67) 与 (112,26,38)。
 * 判据只看通道领先（乘 tint 不改变通道之间的先后）：R 领先 G 与 B。轨道条 (19,19,27)、判定圈的白色加色叠层与短条、鼓面（左侧，不在扫描范围）都不满足。
 */
const isDonColour = (p: Rgba): boolean => p[0] > p[1] + 50 && p[0] > p[2] + 40 && p[3] > 200
/** 导入皮肤的头圆（本文件的纯色 PNG：白）× 鼓卷染色 #eeaa00（官方 idle 色，18b D240）× 容器 alpha 1，约 (238, 170, 0)：R 领先 B 与 G。 */
const isHeadColour = (p: Rgba): boolean => p[0] > 60 && p[0] - p[2] > 25 && p[0] - p[1] > 10

async function startFixture(page: Page, beatmapSetId: number): Promise<void> {
  await importOszAndStart(page, buildFixture18eOsz(beatmapSetId), 'fixture-taiko18e-size')
  // `ResizeObserver` 追加纠正画布尺寸是异步的（同 39d / 18d）：等它落定再读舞台尺寸。
  await page.waitForTimeout(400)
  await pauseOnce(page)
  await hideHudForPixels(page) // 左侧中部的判定误差条（宽 26 单位）会被鼓面外圈的灰度扫描算进去
}

async function readAt(page: Page, timeMs: number): Promise<{ snap: Hook; reading: VisibilityObjectReading }> {
  await seekPaused(page, timeMs)
  const snap = await snapshot(page)
  const reading = objectAt(snap, timeMs)
  expect(reading, `t=${timeMs} ms：该时刻的物件应在场`).toBeDefined()
  return { snap, reading: reading! }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// A. 内置皮肤：普通物件 / 摇铃 / 判定圈的尺寸
// ---------------------------------------------------------------------------------------------------------------------------------

const VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
] as const

VIEWPORTS.forEach((vp, idx) => {
  test(`18e（D230）：${vp.width}×${vp.height} 内置皮肤——打击音符 / 鼓卷 / 摇铃 / 判定圈的尺寸 = 官方 DEFAULT_SIZE 0.475 × 轨道高（钩子读真实包围盒 + 像素复核）`, async ({ page }, testInfo) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    await page.setViewportSize({ width: vp.width, height: vp.height })
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await startFixture(page, -18500 - idx)

    const stage = await readStage(page)
    expect(stage.width, '前置：画布宽应随视口').toBe(vp.width)
    const bar = officialBarHeight(stage.width, stage.height)
    const centreY = officialLaneCentreY(stage.width, stage.height)
    const hitX = officialHitTargetX(stage.width, stage.height)
    const side = bar * DEFAULT_SIZE
    const rec: Record<string, unknown> = { stage, bar, centreY, hitX, side }
    currentRec = rec

    // ---- 判定圈像素：只有判定圈可见的一帧（第一个物件还远在右边）。圈内 = 外圈 + 内圈两层叠加（+51），圈环 = 一层（+25.5），圈外 = 0；
    //      与同一行上远离判定圈的轨道条像素作差，不依赖具体的轨道条颜色。 ----
    await seekPaused(page, FX.quietMs)
    const quiet = await shot(page, testInfo, `hit-target-${vp.width}x${vp.height}`)
    const R = side / 2
    const refX = hitX + R * 2.4
    const ref = pxAt(quiet, stage, refX, centreY)
    const lift = (x: number): number => {
      const p = pxAt(quiet, stage, x, centreY)
      return (p[0] - ref[0] + (p[1] - ref[1]) + (p[2] - ref[2])) / 3
    }
    const samples = { reference: ref, inner: lift(hitX + R * 0.5), ring: lift(hitX + R * 0.92), outside: lift(hitX + R * 1.1), innerSide: lift(hitX - R * 0.5) }
    rec.hitTargetPixel = samples
    expect.soft(Math.abs(samples.inner - 51), `判定圈内圈（0.5R）比轨道条亮 ${samples.inner.toFixed(1)}，应约 +51（外圈 + 内圈两层白色 alpha 0.1 加色）`).toBeLessThanOrEqual(10)
    expect.soft(Math.abs(samples.ring - 25.5), `判定圈圈环（0.92R）比轨道条亮 ${samples.ring.toFixed(1)}，应约 +25.5（只有外圈一层）`).toBeLessThanOrEqual(8)
    expect.soft(Math.abs(samples.outside), `判定圈外（1.1R）与轨道条的差 ${samples.outside.toFixed(1)}，应约 0`).toBeLessThanOrEqual(6)
    expect.soft(Math.abs(samples.innerSide - 51), `判定圈左半（−0.5R）比轨道条亮 ${samples.innerSide.toFixed(1)}，应约 +51（圆形对称）`).toBeLessThanOrEqual(10)


    // ---- 打击音符（物件时刻 = 判定线上）：读数 ----
    const { snap: hitSnap, reading: hitReading } = await readAt(page, FX.hitMs)
    const circle = hitReading.taikoCircle as CirclePieceReading | undefined
    expect(circle, '打击音符应带 taikoCircle 读数').toBeDefined()
    rec.hit = { x: hitReading.x, y: hitReading.y, circle }
    expect.soft(Math.abs(wOf(circle!.base) - side), `打击音符宽 ${wOf(circle!.base)}，应为 barHeight ${bar} × 0.475 = ${side}（修前 × 0.5 = ${bar * 0.5}）`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect.soft(Math.abs(hOf(circle!.base) - side), `打击音符高 ${hOf(circle!.base)}，应为 ${side}`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect.soft(Math.abs(wOf(circle!.base) / bar - DEFAULT_SIZE), `打击音符相对轨道高的比例 ${wOf(circle!.base) / bar}，应为 ${DEFAULT_SIZE}`).toBeLessThanOrEqual(0.5 / bar)
    expect(Math.abs(cyOf(circle!.base) - centreY), '打击音符竖直居中于轨道中线').toBeLessThanOrEqual(GEOMETRY_TOL_PX)

    // ---- 判定圈（同一帧的钩子读数）----
    const target = hitSnap.hitTarget
    rec.hitTarget = target
    expect.soft(Math.abs(wOf(target.outer) - side), `判定圈外圈直径 ${wOf(target.outer)}，应为 ${side}（官方 ArgonHitTarget.cs:45，与一个普通音符同大）`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect.soft(Math.abs(wOf(target.inner) - side * 0.85), `判定圈内圈直径 ${wOf(target.inner)}，应为 ${side * 0.85}（ArgonHitTarget.cs:57）`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect.soft(Math.abs(cxOf(target.outer) - hitX) + Math.abs(cyOf(target.outer) - centreY), `判定圈圆心 (${cxOf(target.outer)}, ${cyOf(target.outer)})，应为判定线 × 轨道中线 (${hitX}, ${centreY})`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect.soft(Math.abs(wOf(circle!.base) - wOf(target.outer)), '同帧：打击音符边长 = 判定圈外圈直径（音符正好嵌在圈里）').toBeLessThanOrEqual(GEOMETRY_TOL_PX)

    // ---- 像素：咚的外缘沿竖直中线量，等于边长。339 起内置咚是 Argon 贴图：外环铺满整个边长，没有旧贴图的 124/128 留白（`taikoDon()` 的圆半径 c − 2）。
    //      圆心是暗的、中间有白色 V 形，所以取第一个与最后一个咚色像素的外缘（`scanColOuterEdges`），不取第一段连续的咚色（那段只到顶部外环为止）。 ----
    const decoded = await shot(page, testInfo, `hit-${vp.width}x${vp.height}`)
    rec.hitPixelSamples = { centre: pxAt(decoded, stage, hitX, centreY) }
    const column = scanColOuterEdges(decoded, stage, hitX, centreY - side, centreY + side, isDonColour)
    expect(column, `x=${hitX} 沿竖直中线应扫到咚的颜色`).not.toBeNull()
    rec.hitColumn = column
    const measured = column!.end - column!.start
    const wantNew = side
    const wantOld = (124 / 128) * side
    expect(Math.abs(measured - wantNew), `像素：咚的竖直外缘跨度 ${measured}，应为边长 ${side}（旧贴图留白的 124/128 × 边长 = ${wantOld}）`).toBeLessThanOrEqual(PIXEL_TOL_PX)
    expect(Math.abs(measured - wantNew), `像素：跨度 ${measured} 应更接近新值 ${wantNew} 而不是旧值 ${wantOld}`).toBeLessThan(Math.abs(measured - wantOld))

    // ---- 鼓卷（物件时刻）----
    const { reading: rollReading } = await readAt(page, FX.rollMs)
    rec.roll = { x: rollReading.x, y: rollReading.y, drumRoll: rollReading.drumRoll }
    expect(rollReading.drumRoll, '鼓卷应带 drumRoll 读数').toBeDefined()
    const body = rollReading.drumRoll!.body
    expect.soft(Math.abs(hOf(body) - side), `鼓卷高 ${hOf(body)}，应为 ${side}（官方 DrawableDrumRoll.cs:91）`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect.soft(Math.abs(rollReading.drumRoll!.capRadiusLeft! - side / 2), `胶囊端头半径 ${rollReading.drumRoll!.capRadiusLeft}，应为半高 ${side / 2}`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect.soft(Math.abs(hOf(body) - hOf(circle!.base)), '鼓卷高与同尺寸规则下的打击音符边长相等').toBeLessThanOrEqual(GEOMETRY_TOL_PX)

    // ---- 摇铃（物件时刻）----
    const { reading: swellReading } = await readAt(page, FX.swellMs)
    const swell = swellReading.taikoSwell as TaikoSwellReading | undefined
    rec.swell = swell
    expect(swell, '摇铃应带 taikoSwell 读数').toBeDefined()
    expect.soft(Math.abs(swell!.ringRadius - side / 2), `摇铃环半径 ${swell!.ringRadius}，应为本体半径 ${side / 2}（官方 DrawableSwell.cs:67；修前 barHeight × 0.42 = ${bar * 0.42}）`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect.soft(Math.abs(swell!.iconDiameter - ICON_SIZE * side), `摇铃中心图标直径 ${swell!.iconDiameter}，应为 ICON_SIZE × 本体直径 = ${ICON_SIZE} × ${side} = ${ICON_SIZE * side}（18g：官方 ArgonSwellCirclePiece.cs:23-31）`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)

    await saveJson(testInfo, `18e-size-${vp.width}x${vp.height}.json`, rec)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------
// B. 强物件 = 普通物件 × 1/0.65（读数之比）
// ---------------------------------------------------------------------------------------------------------------------------------

test('18e（D230）：强打击音符 / 强鼓卷 = 同帧普通物件 × STRONG_SCALE（1/0.65）——读数之比，与 DEFAULT_SIZE 无关', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await startFixture(page, -18510)

  const stage = await readStage(page)
  const rec: Record<string, unknown> = { stage }
  currentRec = rec

  const normalHit = (await readAt(page, FX.hitMs)).reading.taikoCircle!.base
  const strongHit = (await readAt(page, FX.hitStrongMs)).reading.taikoCircle!.base
  const normalRoll = (await readAt(page, FX.rollMs)).reading.drumRoll!.body
  const strongRoll = (await readAt(page, FX.rollStrongMs)).reading.drumRoll!.body
  rec.sizes = { normalHit: wOf(normalHit), strongHit: wOf(strongHit), normalRoll: hOf(normalRoll), strongRoll: hOf(strongRoll) }

  const ratioHit = wOf(strongHit) / wOf(normalHit)
  const ratioRoll = hOf(strongRoll) / hOf(normalRoll)
  rec.ratios = { ratioHit, ratioRoll, want: STRONG_SCALE }
  // 容差：两端各 ±0.5 px 的读数误差折成比值（边长 ≥ 80 px）。
  const tol = (GEOMETRY_TOL_PX * 2) / wOf(normalHit)
  expect.soft(Math.abs(ratioHit - STRONG_SCALE), `强 / 普通打击音符 = ${ratioHit}，应为 1/0.65 = ${STRONG_SCALE}`).toBeLessThanOrEqual(tol)
  expect.soft(Math.abs(ratioRoll - STRONG_SCALE), `强 / 普通鼓卷 = ${ratioRoll}，应为 1/0.65 = ${STRONG_SCALE}`).toBeLessThanOrEqual(tol)
  expect(wOf(strongHit) - wOf(normalHit), '前提：强物件确实比普通物件大（否则比值没有判别力）').toBeGreaterThan(20)

  await saveJson(testInfo, '18e-strong-ratio.json', rec)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// C. 导入皮肤：鼓卷头圆（D241）
// ---------------------------------------------------------------------------------------------------------------------------------

/** 头圆 / 打击音符的导入贴图：纯白 100×100（乘 tint 后颜色可预测）；主体 64×64 纯绿（只为让皮肤走 legacy 鼓卷形态）。每层缩放 = 边长 / 128。 */
const HIT_TEXTURE_NATIVE = 100

function buildImportedHeadSkin(): Buffer {
  return buildTaikoSkinOskFiles({
    'taikohitcircle.png': buildSolidColorPng(HIT_TEXTURE_NATIVE, HIT_TEXTURE_NATIVE, [255, 255, 255, 255]),
    'taiko-roll-middle.png': buildSolidColorPng(64, 64, [0, 255, 0, 255]),
  })
}

test('18e（D241）：导入皮肤带 taikohitcircle + taiko-roll-middle——鼓卷头心处有头圆，包围盒与同尺寸规则下的打击音符一致，像素上头圆在主体起点左侧可见', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildImportedHeadSkin(), 'fixture-18e-head.osk')
  await startFixture(page, -18520)

  const stage = await readStage(page)
  const bar = officialBarHeight(stage.width, stage.height)
  const centreY = officialLaneCentreY(stage.width, stage.height)
  const hitX = officialHitTargetX(stage.width, stage.height)
  const side = bar * DEFAULT_SIZE
  const nativeScaled = HIT_TEXTURE_NATIVE * (side / 128) // `LegacyCirclePiece.cs:106-107`：贴图原生尺寸 × 边长 / 128
  const rec: Record<string, unknown> = { stage, bar, centreY, hitX, side, nativeScaled }
  currentRec = rec

  const hit = (await readAt(page, FX.hitMs)).reading
  const hitBase = hit.taikoCircle!.base
  const { reading: rollReading } = await readAt(page, FX.rollMs)
  const dr = rollReading.drumRoll
  expect(dr, '鼓卷应带 drumRoll 读数').toBeDefined()
  expect(dr!.style, '导入皮肤应走 legacy 形态（taiko-roll-middle 存在）').toBe('legacy')
  rec.hit = hit.taikoCircle
  rec.roll = { x: rollReading.x, y: rollReading.y, drumRoll: dr }

  // 钩子：头圆存在（soft：读数红了也继续跑像素扫描，两条独立证据各自红各自的）。
  expect.soft(dr!.head, '导入皮肤带 taikohitcircle：鼓卷应有头圆（修前没有）').toBeTruthy()
  if (dr!.head) {
    const head = dr!.head.base
    expect.soft(Math.abs(wOf(head) - wOf(hitBase)) + Math.abs(hOf(head) - hOf(hitBase)), `头圆 ${wOf(head)}×${hOf(head)}，应与打击音符 ${wOf(hitBase)}×${hOf(hitBase)} 同尺寸`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect.soft(Math.abs(wOf(head) - nativeScaled), `头圆宽 ${wOf(head)}，应为贴图原生 ${HIT_TEXTURE_NATIVE} × 边长 ${side} / 128 = ${nativeScaled}`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect.soft(Math.abs(cxOf(head) - hitX) + Math.abs(cyOf(head) - centreY), `头圆圆心 (${cxOf(head)}, ${cyOf(head)})，应在头心 = 判定线 × 轨道中线 (${hitX}, ${centreY})`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
  }

  // 像素：鼓卷在物件时刻的这一帧。主体从 hitX 起向右（拉满 [头心, 尾心]，不向左伸出），所以 hitX 左侧能扫到鼓卷色的只可能是头圆。
  const decoded = await shot(page, testInfo, 'drumroll-imported-head')
  rec.pixelSamples = { leftOfHeadCentre: pxAt(decoded, stage, hitX - nativeScaled / 4, centreY), headCentre: pxAt(decoded, stage, hitX, centreY), track: pxAt(decoded, stage, hitX - nativeScaled / 2 - 12, centreY) }
  const row = scanRow(decoded, stage, centreY, hitX - nativeScaled / 2 - 12, hitX + nativeScaled / 2 + 12, isHeadColour)
  expect(row, `y=${centreY}（轨道中线）在判定线两侧应扫到头圆的颜色（修前：判定线左侧只有轨道条）`).not.toBeNull()
  rec.headRow = row
  expect(Math.abs(row!.start - (hitX - nativeScaled / 2)), `像素：头圆左缘 ${row!.start}，应为头心 ${hitX} − 半宽 ${nativeScaled / 2}`).toBeLessThanOrEqual(PIXEL_TOL_PX)
  const col = scanCol(decoded, stage, hitX - nativeScaled / 4, centreY - side, centreY + side, isHeadColour)
  expect(col, '头圆左半的竖直列应扫到头圆颜色').not.toBeNull()
  rec.headColumn = col
  expect(Math.abs(col!.end - col!.start - nativeScaled), `像素：头圆竖直跨度 ${col!.end - col!.start}，应为 ${nativeScaled}（纯色方形贴图 × 边长/128）`).toBeLessThanOrEqual(PIXEL_TOL_PX)

  await saveJson(testInfo, '18e-imported-head.json', rec)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// D. 内置皮肤：鼓卷没有头圆
// ---------------------------------------------------------------------------------------------------------------------------------

test('18e（D241）：内置皮肤（Argon 路径）——鼓卷没有头圆；正对照：同一帧里钩子读得到胶囊主体', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await startFixture(page, -18530)

  const stage = await readStage(page)
  const rec: Record<string, unknown> = { stage }
  currentRec = rec
  for (const [ms, label] of [
    [FX.rollMs, '普通鼓卷'],
    [FX.rollStrongMs, '强鼓卷'],
  ] as const) {
    const { reading } = await readAt(page, ms)
    const dr = reading.drumRoll
    rec[label] = dr
    expect(dr, `${label}应带 drumRoll 读数`).toBeDefined()
    expect(dr!.style, `${label}：内置皮肤应走胶囊形态（正对照：读数与扫描都有效）`).toBe('capsule')
    expect(dr!.head ?? null, `${label}：内置皮肤不应有头圆（官方 Argon 不处理 DrumRollHead，落到 Empty()）`).toBeNull()
  }
  await saveJson(testInfo, '18e-builtin-nohead.json', rec)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// E. 输入鼓面（Argon `ArgonInputDrum`）：直径 0.81 × 轨道高，内盘 × 0.7
// ---------------------------------------------------------------------------------------------------------------------------------

/** 静止鼓面是中性灰（18e / D250，官方 `ArgonInputDrum` 的 Gray(51) 外圈、Gray(64) 内盘、Gray(38) / Gray(48) 中缝）：三通道相差 ≤ 3、值在 30..70。轨道条 (20,20,28) 的蓝通道比绿通道高 8，不满足。 */
const isDrumGrey = (p: Rgba): boolean => Math.abs(p[0] - p[1]) <= 3 && Math.abs(p[1] - p[2]) <= 3 && p[0] >= 30 && p[0] <= 70 && p[3] > 200
const isGreyNear = (p: Rgba, level: number): boolean => Math.abs(p[0] - level) <= 4 && Math.abs(p[1] - level) <= 4 && Math.abs(p[2] - level) <= 4

VIEWPORTS.forEach((vp, idx) => {
  test(`18e（输入鼓面）：${vp.width}×${vp.height} 内置皮肤——鼓面外圈直径 = 0.81 × 轨道高（官方 180 × 0.9 单位），内盘 = 外圈 × 0.7，圆心 (0.45 × 轨道高, 轨道中线)（钩子读真实包围盒 + 像素复核）`, async ({ page }, testInfo) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    await page.setViewportSize({ width: vp.width, height: vp.height })
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await startFixture(page, -18540 - idx)

    const stage = await readStage(page)
    expect(stage.width, '前置：画布宽应随视口').toBe(vp.width)
    const bar = officialBarHeight(stage.width, stage.height)
    const unit = bar / 200
    const centreY = officialLaneCentreY(stage.width, stage.height)
    // 官方：INPUT_DRUM_WIDTH = 180 单位（TaikoPlayfield.cs:32），ArgonInputDrum 内容整体 Scale 0.9（ArgonInputDrum.cs:53），rim_size = 0.3（:36）。
    const rimD = 180 * 0.9 * unit
    const centreD = rimD * (1 - 0.3)
    const drumX = 0.45 * bar // 180 单位区域的中心 = 90 单位
    const rec: Record<string, unknown> = { stage, bar, unit, centreY, rimD, centreD, drumX }
    currentRec = rec

    await seekPaused(page, FX.quietMs)
    const drum = (await snapshot(page)).drum
    rec.drum = drum
    expect.soft(Math.abs(rimD - 0.81 * bar), '手算前提：162 单位 = 0.81 × 轨道高').toBeLessThanOrEqual(1e-9)
    expect.soft(Math.abs(wOf(drum.rim) - rimD), `鼓面外圈宽 ${wOf(drum.rim)}，应为 0.81 × ${bar} = ${rimD}（修前 drumWidth = 0.9 × 轨道高 = ${0.9 * bar}）`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect.soft(Math.abs(hOf(drum.rim) - rimD), `鼓面外圈高 ${hOf(drum.rim)}，应为 ${rimD}`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect.soft(Math.abs(wOf(drum.centre) - centreD), `鼓面内盘宽 ${wOf(drum.centre)}，应为 外圈 × 0.7 = ${centreD}（修前 drumWidth × 0.62 = ${0.9 * bar * 0.62}）`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect.soft(Math.abs(wOf(drum.centre) / wOf(drum.rim) - 0.7), `内盘 / 外圈 = ${wOf(drum.centre) / wOf(drum.rim)}，应为 0.7`).toBeLessThanOrEqual(0.5 / rimD)
    for (const [r, label] of [
      [drum.rim, '外圈'],
      [drum.centre, '内盘'],
    ] as const) {
      expect.soft(Math.abs(cxOf(r) - drumX) + Math.abs(cyOf(r) - centreY), `鼓面${label}圆心 (${cxOf(r)}, ${cyOf(r)})，应为 (${drumX}, ${centreY})（官方 180 单位区域的中心，轨道中线）`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    }

    // 两半在鼓面圆心相接（钩子读遮罩裁剪后的半鼓包围盒），中缝宽 6 单位。
    expect.soft(Math.abs(drum.halves.left.right - drumX) + Math.abs(drum.halves.right.left - drumX), `两半应在 x = ${drumX} 相接：左半右缘 ${drum.halves.left.right}，右半左缘 ${drum.halves.right.left}`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
    expect.soft(Math.abs(wOf(drum.split.outer) - 6 * 0.9 * unit), `中缝宽 ${wOf(drum.split.outer)}，应为 6 单位 = ${6 * 0.9 * unit}`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)

    // ---- 像素：静止鼓面是中性灰（官方 Gray(51) 外圈 / Gray(64) 内盘 / Gray(38)、Gray(48) 中缝）。沿轨道中线从画布左缘向右扫，最长的灰色连续游程 = 鼓面直径（外圈 → 内盘 → 中缝 → 内盘 → 外圈都在灰度判据内）。 ----
    const decoded = await shot(page, testInfo, `drum-${vp.width}x${vp.height}`)
    const R = rimD / 2
    const samples = {
      rim: pxAt(decoded, stage, drumX - 0.85 * R, centreY),
      centre: pxAt(decoded, stage, drumX - 0.35 * R, centreY),
      splitOuter: pxAt(decoded, stage, drumX, centreY - 0.85 * R),
      splitInner: pxAt(decoded, stage, drumX, centreY - 0.35 * R),
    }
    rec.drumPixelSamples = samples
    expect.soft(isGreyNear(samples.rim, 51), `外圈（咔底）应是 Gray(51)，读到 ${JSON.stringify(samples.rim)}`).toBe(true)
    expect.soft(isGreyNear(samples.centre, 64), `内盘（咚底）应是 Gray(64)，读到 ${JSON.stringify(samples.centre)}`).toBe(true)
    expect.soft(isGreyNear(samples.splitOuter, 38), `中缝外圈段应是 Gray(38)，读到 ${JSON.stringify(samples.splitOuter)}`).toBe(true)
    expect.soft(isGreyNear(samples.splitInner, 48), `中缝内盘段应是 Gray(48)，读到 ${JSON.stringify(samples.splitInner)}`).toBe(true)
    // 第二段补（2026-10-21，视觉循环第 1 轮看出的）：Pixi 的圆是以 (r, 0) 为起点的扇形剖分，圆心向右那条半径上有 ≤ 1 设备像素的接缝；右半鼓的圆整体转 π 之后接缝落在被遮罩裁掉的一侧。
    //   判据：右半鼓外圈 / 内盘的纯色区里，圆心行 ± 2 行的读数互相一致（±2 级）。修前（接缝可见）圆心行比相邻行暗 / 亮 4–9 级。
    for (const [x, label] of [
      [drumX + 0.85 * R, '右半外圈'],
      [drumX + 0.35 * R, '右半内盘'],
    ] as const) {
      const rows = [-2, -1, 0, 1, 2].map((k) => pxAt(decoded, stage, x, centreY + k)[0])
      rec[`seam ${label}`] = rows
      expect.soft(Math.max(...rows) - Math.min(...rows), `${label}（x = ${x.toFixed(1)}）圆心行 ± 2 行的红通道读数 ${JSON.stringify(rows)} 应一致（接缝应落在被裁掉的一侧）`).toBeLessThanOrEqual(2)
    }
    const run = scanRow(decoded, stage, centreY, 0, drumX + R + 12, isDrumGrey)
    expect(run, `y=${centreY}（轨道中线）从画布左缘向右应扫到鼓面的灰色（正对照：钩子里鼓面外圈存在）`).not.toBeNull()
    rec.drumRun = run
    const measured = run!.end - run!.start
    const wantNew = rimD
    const wantOld = 0.9 * bar
    expect(Math.abs(measured - wantNew), `像素：鼓面灰色游程 ${measured}，应为外圈直径 0.81 × ${bar} = ${wantNew}（修前 ${wantOld}）`).toBeLessThanOrEqual(PIXEL_TOL_PX)
    expect(Math.abs(measured - wantNew), `像素：游程 ${measured} 应更接近新值 ${wantNew} 而不是旧值 ${wantOld}`).toBeLessThan(Math.abs(measured - wantOld))

    await saveJson(testInfo, `18e-drum-${vp.width}x${vp.height}.json`, rec)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------
// F. 判定圈上下短条：普通混合、不透明白色，被容器裁到轨道内
// ---------------------------------------------------------------------------------------------------------------------------------

/** 近白：不透明白色（255,255,255）经抗锯齿后的下限；轨道条 (19,19,27) 上叠 alpha 0.1 白色加色只会到 ≈ 45，远不满足。 */
const isNearWhite = (p: Rgba): boolean => p[0] >= 235 && p[1] >= 235 && p[2] >= 235

test('18e（判定圈短条）：上下短条是普通混合、不透明白色（官方 ArgonHitTarget.cs:26-35,61-69 没设 Blending / Alpha），向外偏的 4 单位被容器 Masking 裁掉——钩子读混合模式与可见长，像素读颜色与上缘', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await startFixture(page, -18550)

  const stage = await readStage(page)
  expect(stage.width, '前置：画布宽应随视口').toBe(1280)
  const bar = officialBarHeight(stage.width, stage.height)
  const unit = bar / 200
  const barTop = officialBarTop(stage.height)
  const hitX = officialHitTargetX(stage.width, stage.height)
  const centreY = officialLaneCentreY(stage.width, stage.height)
  const barLength = (1 - DEFAULT_SIZE * STRONG_SCALE) * bar // 官方 ArgonHitTarget.cs:34：Size = (4, 1 − DEFAULT_STRONG_SIZE)
  const visible = barLength - 4 * unit // 偏 4 单位出容器、被裁掉
  const rec: Record<string, unknown> = { stage, bar, unit, barTop, hitX, centreY, barLength, visible }
  currentRec = rec

  await seekPaused(page, FX.quietMs)
  const target = (await snapshot(page)).hitTarget
  rec.hitTarget = target

  // ---- 钩子：混合模式 + 可见长 + 整体落在轨道内 ----
  expect.soft(target.blend.outer, '外圈 Additive（ArgonHitTarget.cs:43）').toBe('add')
  expect.soft(target.blend.inner, '内圈 Additive（ArgonHitTarget.cs:55）').toBe('add')
  expect.soft(target.blend.barUpper, '上短条不是加色混合（官方没设 Blending）').not.toBe('add')
  expect.soft(target.blend.barLower, '下短条不是加色混合（官方没设 Blending）').not.toBe('add')
  expect.soft(Math.abs(hOf(target.barUpper) - visible), `上短条可见长 ${hOf(target.barUpper)}，应为条长 ${barLength} − 4 单位 = ${visible}`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
  expect.soft(Math.abs(hOf(target.barLower) - visible), `下短条可见长 ${hOf(target.barLower)}，应为 ${visible}`).toBeLessThanOrEqual(GEOMETRY_TOL_PX)
  expect.soft(target.barUpper.top, `上短条上缘 ${target.barUpper.top} 不得高出轨道上缘 ${barTop}（被容器裁掉）`).toBeGreaterThanOrEqual(barTop - 1e-6)
  expect.soft(target.barLower.bottom, `下短条下缘 ${target.barLower.bottom} 不得低于轨道下缘 ${barTop + bar}`).toBeLessThanOrEqual(barTop + bar + 1e-6)

  // ---- 像素：短条中点近白（不透明）；上缘在 barTop（正对照 = 这一列上扫到的白色游程；负判据 = 游程之上没有白色）----
  const decoded = await shot(page, testInfo, 'hit-target-bars-1280x720')
  const upperMid = pxAt(decoded, stage, cxOf(target.barUpper), cyOf(target.barUpper))
  const lowerMid = pxAt(decoded, stage, cxOf(target.barLower), cyOf(target.barLower))
  rec.barPixels = { upperMid, lowerMid, track: pxAt(decoded, stage, hitX + bar, centreY) }
  expect.soft(isNearWhite(upperMid), `上短条中点像素 ${JSON.stringify(upperMid)} 应近白（不透明白色；加色 alpha 0.1 只会到 ≈ 45）`).toBe(true)
  expect.soft(isNearWhite(lowerMid), `下短条中点像素 ${JSON.stringify(lowerMid)} 应近白`).toBe(true)

  const upperRun = scanCol(decoded, stage, hitX, barTop - 3 * unit, centreY, isNearWhite)
  const lowerRun = scanCol(decoded, stage, hitX, centreY, barTop + bar + 3 * unit, isNearWhite)
  rec.barRuns = { upperRun, lowerRun }
  expect(upperRun, `x=${hitX} 在轨道上半应扫到上短条的白色游程`).not.toBeNull()
  expect(lowerRun, `x=${hitX} 在轨道下半应扫到下短条的白色游程`).not.toBeNull()
  expect.soft(Math.abs(upperRun!.start - barTop), `像素：上短条上缘 ${upperRun!.start}，应被裁在轨道上缘 ${barTop}（未裁时会高出 4 单位 = ${4 * unit} px）`).toBeLessThanOrEqual(PIXEL_TOL_PX)
  expect.soft(Math.abs(upperRun!.end - upperRun!.start - visible), `像素：上短条可见长 ${upperRun!.end - upperRun!.start}，应为 ${visible}`).toBeLessThanOrEqual(PIXEL_TOL_PX)
  expect.soft(Math.abs(lowerRun!.end - (barTop + bar)), `像素：下短条下缘 ${lowerRun!.end}，应被裁在轨道下缘 ${barTop + bar}`).toBeLessThanOrEqual(PIXEL_TOL_PX)
  expect.soft(Math.abs(lowerRun!.end - lowerRun!.start - visible), `像素：下短条可见长 ${lowerRun!.end - lowerRun!.start}，应为 ${visible}`).toBeLessThanOrEqual(PIXEL_TOL_PX)

  await saveJson(testInfo, '18e-hit-target-bars.json', rec)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
