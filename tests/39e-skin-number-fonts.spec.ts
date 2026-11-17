// 39e：皮肤位图数字字体——osu 命中圈数字、catch 接盘区连击数（taiko 摇铃数字挂载后的端到端归 39j）。见 `.scratch/rebuild/issues/39e-skin-number-fonts.md`。
//
// 夹具自造：每个数字一块互不相同的纯色字形（`default-N.png` / `score-N.png`，32×48，ASCII 文件名），
// 所以「画布上这个位置是不是皮肤字形、是哪个数字」读真实渲染出来的像素就能分清，不靠 DOM / CSS。
// 数字行的位置、字形包围盒从测试钩子 `window.__owLegacyGlyphs()` 读（它读的是真实 Pixi 精灵的世界包围盒，不是公式副本）；
// 像素在同一张截图上核对（钩子说「这里有数字 3」，像素必须真的是数字 3 的颜色），尺寸与间距用像素扫描量、对照官方公式手算的期望。
//
// 官方出处（pinned-b11b274d）：命中圈数字 `LegacyMainCirclePiece.cs:151`、`OsuLegacySkinTransformer.cs:259`（整体 0.8 倍）；
// 字距 `LegacySpriteText.cs:55`（-Overlap）、`LegacySkinExtensions.cs:153-154,179-180`（缺省前缀 default、缺省字距 -2）；
// catch 连击数 `CatchComboDisplay.cs`、`LegacyCatchComboCounter.cs`、`CatcherArea.cs:49-57`、`CatchLegacySkinTransformer.cs:23`（逐层 HasFont）。
// 变换时序（缩放、淡出、爆开副本）由 `src/modes/catch/legacyCatchComboCounter.test.mts` 钉死，这里读它在真实页面里的结果。
//
// 暂停态 seek 是确定性的（同步重放，不吃真实时间），截图前关掉暂停菜单的半透明壳（只影响它自己的绘制）。

import { selectOption } from './helpers/dropdown'
import { importSkinFileInSettings } from './helpers/skinImport'
import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { zipSync } from 'fflate'
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, seekToTrackTime, waitForNextRenderFrame } from './helpers/gameplayReady'
import { hidePauseMenuForPixels } from './helpers/pauseMenu'
import { buildSolidColorPng, decodePng, dataUriToBytes, waitForStartClickable } from './helpers/skin39c-catch'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { computeTransform, toCanvas, CATCHER_LINE_Y } from '../src/modes/catch/CatchPlayfieldRenderer.ts'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { DEFAULT_COMBO_COLOURS } from '../src/skin/colours.ts'
import { normaliseComboColour } from '../src/skin/import/hspaColour.ts'
import { DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT } from '../src/skin/import/ComposedSkin.ts'

// ---------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------

type Rgb = readonly [number, number, number]

/** 数字 0-9 各一个纯色：彼此、以及与背景、内置圈身的颜色都分得开。 */
const DIGIT_RGB: readonly Rgb[] = [
  [255, 0, 0],
  [0, 200, 0],
  [0, 0, 255],
  [255, 255, 0],
  [255, 0, 255],
  [0, 255, 255],
  [255, 128, 0],
  [128, 0, 255],
  [0, 128, 128],
  [128, 128, 0],
]
/** 另一套（顺序反过来）：两层都有字体时分得出字形取自哪一层。 */
const DIGIT_RGB_ALT: readonly Rgb[] = [...DIGIT_RGB].reverse()

const GLYPH_W = 32
const GLYPH_H = 48

function digitFiles(prefix: string, colours: readonly Rgb[] = DIGIT_RGB): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {}
  for (let n = 0; n < 10; n++) out[`${prefix}-${n}.png`] = buildSolidColorPng(GLYPH_W, GLYPH_H, [colours[n]![0], colours[n]![1], colours[n]![2], 255])
  return out
}

function buildOsk(files: Record<string, Uint8Array>, iniText = '[General]\nName: 39e fixture\n'): Buffer {
  return Buffer.from(zipSync({ 'skin.ini': new TextEncoder().encode(iniText), ...files }))
}

function buildOsz(osuText: string, setId: number, audioMs: number, extraFiles: Record<string, Uint8Array> = {}): Buffer {
  const audio = dataUriToBytes(synthSoundDataUri({ durationMs: audioMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.02 }))
  const header = osuText.replace('{SET}', String(setId))
  return Buffer.from(zipSync({ 'fixture-39e.osu': new TextEncoder().encode(header), 'audio.wav': audio, ...extraFiles }))
}

const OSU_HEADER = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:39e Fixture
TitleUnicode:39e Fixture
Artist:39e
ArtistUnicode:39e
Creator:39e
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-{SET}

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
`

/** 同一连击 12 个圈（@8000、8050…8550，网格摆开不重叠），再一个新连击的圈（@8600）。AR 5：t = 7950 时全部完全不透明。 */
function osuComboMap(setId: number): Buffer {
  const lines: string[] = []
  for (let i = 0; i < 12; i++) {
    const col = i % 4
    const row = Math.floor(i / 4)
    lines.push(`${90 + col * 110},${80 + row * 100},${8000 + i * 50},${i === 0 ? 5 : 1},0,0:0:0:0:`)
  }
  lines.push(`${90 + 4 * 110},${80 + 100},8600,5,0,0:0:0:0:`)
  return buildOsz(OSU_HEADER + lines.join('\n') + '\n', setId, 12000)
}

const CATCH_HEADER = OSU_HEADER.replace('Mode: 0', 'Mode: 2').replace('ApproachRate:5', 'ApproachRate:9').replace('CircleSize:5', 'CircleSize:4')

/** 三个接住的果实（x = 256 = 接盘初始位置）@6000 / 6100 / 6200，再一个远处的 @30000 撑住曲目长度。 */
function catchThreeMap(setId: number, extraFiles: Record<string, Uint8Array> = {}): Buffer {
  const lines = ['256,100,6000,5,0,0:0:0:0:', '256,100,6100,1,0,0:0:0:0:', '256,100,6200,1,0,0:0:0:0:', '256,100,30000,5,0,0:0:0:0:']
  return buildOsz(CATCH_HEADER + lines.join('\n') + '\n', setId, 32000, extraFiles)
}

/** 带间奏的连击，HUD 设成「游玩中隐藏」时用：游玩中 HUD 隐藏，间奏里显示，出间奏（官方有效区间收窄成 [5000, 6675]）又隐藏。
 *  3000 → 4900 每 100ms 一个接住的果实（连击涨到 20，根保持到 5900 才开始淡），间奏 5000-7000，间奏里 6100 / 6400 / 6700 / 7000 再四个（间隔 300ms：每个的 250ms 缩放走完、计数器一个一个落到 21 / 22 / 23 / 24；根一直满到 8000）。
 *  于是 5000 → 5300 是 HUD 淡入（根 alpha = 1 × HUD 淡入），6675 → 6975 是 HUD 淡出（根 alpha = 1 × HUD 淡出），都发生在真实时钟里、曲目照常走，不靠暂停（暂停时 HUD 显示）。 */
function catchBreakMap(setId: number, extraFiles: Record<string, Uint8Array> = {}): Buffer {
  const lines: string[] = []
  for (let t = 3000; t <= 4900; t += 100) lines.push(`256,100,${t},${t === 3000 ? 5 : 1},0,0:0:0:0:`)
  for (const t of [6100, 6400, 6700, 7000]) lines.push(`256,100,${t},1,0,0:0:0:0:`)
  lines.push('256,100,30000,5,0,0:0:0:0:')
  const header = CATCH_HEADER.replace('[TimingPoints]', '[Events]\n2,5000,7000\n\n[TimingPoints]')
  return buildOsz(header + lines.join('\n') + '\n', setId, 32000, extraFiles)
}

/** 取图专用：连击一直涨（3000 → 38000 每 100ms 一个接住的果实，根一直满），间奏拉得很长（7000-20000，官方有效区间 [7000, 19675]）。
 *  HUD 设成「游玩中隐藏」时：7000 之前隐藏、间奏里显示、19675 之后隐藏——三段都稳定几秒，整页截图（约 1 秒一张）拍得到。 */
function catchLongBreakMap(setId: number): Buffer {
  const lines: string[] = []
  for (let t = 3000; t <= 38000; t += 100) lines.push(`256,100,${t},${t === 3000 ? 5 : 1},0,0:0:0:0:`)
  const header = CATCH_HEADER.replace('[TimingPoints]', '[Events]\n2,7000,20000\n\n[TimingPoints]')
  return buildOsz(header + lines.join('\n') + '\n', setId, 40000)
}

/** 数值同时进 stdout（line 报告器会打印），方便直接读到实测值。 */
function note(testInfo: TestInfo, annotation: { type: string; description: string }): void {
  console.log(`[${annotation.type}] ${annotation.description}`)
  testInfo.annotations.push(annotation)
}

// ---------------------------------------------------------------------
// 驱动
// ---------------------------------------------------------------------

async function importSkinViaSettings(page: Page, osk: Buffer, options: { beatmapSkins?: boolean; hudMode?: 'always' | 'never' | 'hideDuringGameplay' } = {}): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  if (osk.length > 0) {
    await importSkinFileInSettings(page, osk, 'fixture-39e.osk')
  }
  if (options.beatmapSkins === false) await page.getByTestId('settings-beatmap-skins-toggle').uncheck()
  if (options.hudMode) await selectOption(page.getByTestId('settings-hud-visibility-mode'), options.hudMode)
  const closeButton = page.getByTestId('settings-close')
  if (await closeButton.count()) await closeButton.click()
  else await page.keyboard.press('Escape')
}

async function importOszAndStart(page: Page, osz: Buffer): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-39e.osz', mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await waitForStartClickable(page, startButton)
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
}

/** 暂停并把暂停菜单的半透明壳藏掉（它是 `.stage` 的兄弟节点，只影响自己的绘制）。 */
async function pauseGameplay(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state') === 'paused', undefined, { timeout: 5000 })
  await hidePauseMenuForPixels(page)
}

async function seekPaused(page: Page, targetMs: number): Promise<void> {
  await seekToTrackTime(page, targetMs)
  await waitForNextRenderFrame(page)
  await waitForNextRenderFrame(page)
}

/**
 * osu 的像素用例用：seek 之后再等跳过前奏按钮（`SkipOverlay`）淡完。
 *
 * seek 到第一个物件之前、跳过窗口之外时，按钮从 seek 之后的第一帧起按**真实时间**淡出（`skipOverlayModel.ts`：按钮 `SKIP_BUTTON_FADE_MS` 300 ms 线性
 * × 整体 `SKIP_FADE_OUT_MS` 1000 ms OutExpo），而它的带子是整行宽、70% 高处 ±50 px 的黑色半透明底（`SKIP_BACKGROUND_ALPHA_IDLE` 0.2，`SkipOverlay.svelte` 的 `.skip-overlay` / `.shade`）。
 * 本文件 osu 谱的第三排圈（osu y = 280 → 画布 y ≈ 0.7 × 高）正好压在这条带里：淡出没走完就截图，圈 8–11 的字形像素被压暗约 7%（实测 [0,186,0] 对期望 [0,200,0]，
 * 容差 10 不够），而 `seekPaused` 的两次双 rAF 只是 4 帧（32 Hz 约 125 ms，60 Hz 约 67 ms），落在 OutExpo 的前 100 ms 内就会红——与帧率有关，不是渲染器的问题。
 * 淡到不透明度 < 0.001 时带子的压暗 < 0.02%，再读像素。
 */
async function seekPausedSettled(page: Page, targetMs: number): Promise<void> {
  await seekPaused(page, targetMs)
  await page.waitForFunction(
    () => {
      const fade = document.querySelector('[data-testid="skip-fade"]')
      return fade === null || Number(getComputedStyle(fade).opacity) < 0.001
    },
    undefined,
    { timeout: 5000 },
  )
}

interface StageBox {
  readonly width: number
  readonly height: number
  readonly left: number
  readonly top: number
}

async function getStageBox(page: Page): Promise<StageBox> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

interface GlyphReading {
  readonly mount: string
  readonly key: string
  readonly kind: 'glyphs' | 'builtin'
  readonly text: string
  readonly alpha: number
  readonly scale: number
  readonly glyphs: readonly { readonly textureName: string; readonly bounds: { x: number; y: number; width: number; height: number } }[]
  readonly bounds: { x: number; y: number; width: number; height: number } | null
  /** 48g：catch 连击数两行的 Pixi tint。 */
  readonly tint?: number
}

async function readGlyphs(page: Page): Promise<{ mode: string; entries: GlyphReading[] }> {
  const snapshot = await page.evaluate(() => {
    const fn = (window as unknown as { __owLegacyGlyphs?: () => unknown }).__owLegacyGlyphs
    return fn ? fn() : null
  })
  expect(snapshot, '渲染器应当已经把 __owLegacyGlyphs 装到 window 上').not.toBeNull()
  return snapshot as { mode: string; entries: GlyphReading[] }
}

type Png = ReturnType<typeof decodePng>

async function shot(page: Page): Promise<Png> {
  return decodePng(await page.screenshot())
}

function isColour(pixel: [number, number, number, number], rgb: Rgb, tolerance = 10): boolean {
  return Math.abs(pixel[0] - rgb[0]) <= tolerance && Math.abs(pixel[1] - rgb[1]) <= tolerance && Math.abs(pixel[2] - rgb[2]) <= tolerance
}

/** 字形包围盒中心在整页截图里的像素（画布像素 + 舞台在页面里的偏移）。 */
function pixelAtCentre(png: Png, stage: StageBox, bounds: { x: number; y: number; width: number; height: number }): [number, number, number, number] {
  return png.getPixel(Math.round(stage.left + bounds.x + bounds.width / 2), Math.round(stage.top + bounds.y + bounds.height / 2))
}

/** 沿 `y` 这一行，从 `fromX` 起（含）第一个颜色匹配 `rgb` 的 x；`limit` 内找不到返回 null。 */
function firstMatchX(png: Png, y: number, fromX: number, rgb: Rgb, limit = 200): number | null {
  for (let x = fromX; x < fromX + limit; x++) if (isColour(png.getPixel(x, y), rgb)) return x
  return null
}

/** 以 (x, y) 为中心的一段连续同色像素的左右边缘（含）：从中心向两侧找。 */
function runExtent(png: Png, x: number, y: number, rgb: Rgb): { left: number; right: number } {
  let left = x
  while (isColour(png.getPixel(left - 1, y), rgb)) left--
  let right = x
  while (isColour(png.getPixel(right + 1, y), rgb)) right++
  return { left, right }
}

function entryOf(entries: readonly GlyphReading[], mount: string, key?: string): GlyphReading {
  const found = entries.find((e) => e.mount === mount && (key === undefined || e.key === key))
  expect(found, `应有 ${mount}${key === undefined ? '' : ':' + key} 的读数（现有 ${entries.map((e) => `${e.mount}:${e.key}`).join(',') || '无'}）`).toBeTruthy()
  return found!
}

// ---------------------------------------------------------------------
// osu 命中圈数字
// ---------------------------------------------------------------------

test.describe('39e osu 命中圈数字', () => {
  test.setTimeout(120_000)

  test('内置外观：同一连击里第 n 个圈显示 n，新连击重新从 1 开始，超过 9 不回绕', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importOszAndStart(page, osuComboMap(3901))
    await pauseGameplay(page)
    await seekPaused(page, 7950)
    const { mode, entries } = await readGlyphs(page)
    expect(mode).toBe('osu')
    const circles = entries.filter((e) => e.mount === 'hitCircle')
    expect(circles.length).toBe(13)
    expect(circles.every((e) => e.kind === 'builtin')).toBe(true)
    expect(circles.map((e) => e.text)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '1'])
    expect(errors).toEqual([])
  })

  test('导入带数字图集的 .osk：圈上的数字像素来自皮肤字形，字形缩放 = 0.8 × 圈身缩放，字距按缺省 HitCircleOverlap（-2）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, buildOsk(digitFiles('default')))
    await importOszAndStart(page, osuComboMap(3902))
    await pauseGameplay(page)
    await seekPausedSettled(page, 7950)
    const { entries } = await readGlyphs(page)
    const circles = entries.filter((e) => e.mount === 'hitCircle').sort((a, b) => Number(a.key) - Number(b.key))
    expect(circles.length).toBe(13)
    expect(circles.every((e) => e.kind === 'glyphs')).toBe(true)
    expect(circles.map((e) => e.text)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '1'])

    const stage = await getStageBox(page)
    const png = await shot(page)
    // 每个字形精灵所在的像素就是对应数字的纯色
    for (const circle of circles) {
      expect(circle.glyphs.length).toBe(circle.text.length)
      circle.glyphs.forEach((glyph, i) => {
        const digit = Number(circle.text[i])
        expect(glyph.textureName).toBe(`default-${digit}`)
        const pixel = pixelAtCentre(png, stage, glyph.bounds)
        expect(isColour(pixel, DIGIT_RGB[digit]!), `圈 ${circle.key} 的数字 ${circle.text} 第 ${i} 位：中心像素 ${JSON.stringify(pixel)}，期望数字 ${digit} 的颜色 ${JSON.stringify(DIGIT_RGB[digit])}`).toBe(true)
      })
    }

    // 尺寸：数字 "1" 的字形宽 = 32 × 0.8 × (半径 / 64) × 画布缩放。半径读 ruleset（CS 5 → 32.01…），缩放用产品的玩法区变换。
    const radius = await page.evaluate(() => (window as unknown as { __owGameplayRuleset: () => { circleStates: { radius: number }[] } }).__owGameplayRuleset().circleStates[0]!.radius)
    const canvasScale = createOsuPlayfieldTransform(stage.width, stage.height).scale
    const unitPx = 0.8 * (radius / 64) * canvasScale
    const first = circles[0]!.glyphs[0]!.bounds
    const cx = Math.round(stage.left + first.x + first.width / 2)
    const cy = Math.round(stage.top + first.y + first.height / 2)
    const extent = runExtent(png, cx, cy, DIGIT_RGB[1]!)
    expect(Math.abs(extent.right - extent.left + 1 - GLYPH_W * unitPx), `数字 1 的字形宽：期望 ${GLYPH_W * unitPx}，量到 ${extent.right - extent.left + 1}`).toBeLessThanOrEqual(2)

    // 字距：第 12 个圈的 "12"，两个字形左边缘的间距 = (字形宽 - Overlap) × 单位 = (32 + 2) × 单位
    const twelve = circles[11]!
    const g1 = twelve.glyphs[0]!.bounds
    const rowY = Math.round(stage.top + g1.y + g1.height / 2)
    const startX = Math.round(stage.left + g1.x) - 8
    const left1 = firstMatchX(png, rowY, startX, DIGIT_RGB[1]!)
    const left2 = firstMatchX(png, rowY, startX, DIGIT_RGB[2]!)
    expect(left1).not.toBeNull()
    expect(left2).not.toBeNull()
    expect(Math.abs(left2! - left1! - (GLYPH_W + 2) * unitPx), `"12" 两字形左边缘间距：期望 ${(GLYPH_W + 2) * unitPx}，量到 ${left2! - left1!}`).toBeLessThanOrEqual(2)
    expect(errors).toEqual([])
  })

  test('HitCircleOverlap 变了字距跟着变：声明 12 → 两字形左边缘间距 = (32 - 12) × 单位', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, buildOsk(digitFiles('default'), '[General]\nName: 39e overlap\n\n[Fonts]\nHitCircleOverlap: 12\n'))
    await importOszAndStart(page, osuComboMap(3903))
    await pauseGameplay(page)
    await seekPausedSettled(page, 7950)
    const { entries } = await readGlyphs(page)
    const twelve = entries.filter((e) => e.mount === 'hitCircle').sort((a, b) => Number(a.key) - Number(b.key))[11]!
    expect(twelve.text).toBe('12')
    const stage = await getStageBox(page)
    const png = await shot(page)
    const radius = await page.evaluate(() => (window as unknown as { __owGameplayRuleset: () => { circleStates: { radius: number }[] } }).__owGameplayRuleset().circleStates[0]!.radius)
    const unitPx = 0.8 * (radius / 64) * createOsuPlayfieldTransform(stage.width, stage.height).scale
    const g1 = twelve.glyphs[0]!.bounds
    const rowY = Math.round(stage.top + g1.y + g1.height / 2)
    const startX = Math.round(stage.left + g1.x) - 8
    const left1 = firstMatchX(png, rowY, startX, DIGIT_RGB[1]!)
    const left2 = firstMatchX(png, rowY, startX, DIGIT_RGB[2]!)
    expect(left1).not.toBeNull()
    expect(left2).not.toBeNull()
    expect(Math.abs(left2! - left1! - (GLYPH_W - 12) * unitPx), `"12" 两字形左边缘间距：期望 ${(GLYPH_W - 12) * unitPx}，量到 ${left2! - left1!}`).toBeLessThanOrEqual(2)
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------
// catch 接盘区连击数
// ---------------------------------------------------------------------

test.describe('39e catch 接盘区连击数', () => {
  test.setTimeout(120_000)

  /** 暂停、跳到三个果实都接住之后 500ms（缩放 / 爆开副本 / 数字都走完，根还在保持期），返回连击数字形与整页截图。 */
  async function showCounter(page: Page): Promise<{ counter: GlyphReading; png: Png; stage: StageBox }> {
    await pauseGameplay(page)
    await seekPaused(page, 6200) // 三个果实在同一帧判定
    await seekPaused(page, 6700) // 6200 + 500：计数器已换成 3，弹跳与爆开副本都结束，根 alpha 仍是 1（要到 7200 才开始淡出）
    const { mode, entries } = await readGlyphs(page)
    expect(mode).toBe('catch')
    const root = entryOf(entries, 'catchComboRoot')
    expect(root.alpha).toBeCloseTo(1, 6)
    const counter = entryOf(entries, 'catchCombo')
    return { counter, png: await shot(page), stage: await getStageBox(page) }
  }

  test('导入带连击数字体（score-0..9）的 .osk：连击数在接盘上方，字形像素来自皮肤；位置与尺寸照官方', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, buildOsk(digitFiles('score')))
    await importOszAndStart(page, catchThreeMap(3911))
    const { counter, png, stage } = await showCounter(page)
    expect(counter.text).toBe('3')
    expect(counter.glyphs.map((g) => g.textureName)).toEqual(['score-3'])
    expect(counter.scale).toBeCloseTo(1, 6)
    const pixel = pixelAtCentre(png, stage, counter.glyphs[0]!.bounds)
    expect(isColour(pixel, DIGIT_RGB[3]!), `中心像素 ${JSON.stringify(pixel)}，期望数字 3 的颜色`).toBe(true)

    // 位置：接盘 X（256）、接盘线上方 175 单位（CatcherArea.cs:49-57）；像素量出的字形中心要落在那里
    const transform = computeTransform(stage.width, stage.height)
    const expected = toCanvas(transform, 256, CATCHER_LINE_Y - 175)
    const cx = Math.round(stage.left + expected.x)
    const cy = Math.round(stage.top + expected.y)
    expect(isColour(png.getPixel(cx, cy), DIGIT_RGB[3]!), `预期中心 (${cx}, ${cy}) 的像素 ${JSON.stringify(png.getPixel(cx, cy))} 应是数字 3 的颜色`).toBe(true)
    const horizontal = runExtent(png, cx, cy, DIGIT_RGB[3]!)
    expect(Math.abs((horizontal.left + horizontal.right) / 2 - cx), '字形水平居中在接盘 X 上').toBeLessThanOrEqual(2)
    // 尺寸：字形宽 = 32 × 0.8（根缩放）× 画布缩放（计数器缩放此刻是 1）
    expect(Math.abs(horizontal.right - horizontal.left + 1 - GLYPH_W * 0.8 * transform.scale)).toBeLessThanOrEqual(2)
    expect(errors).toEqual([])
  })

  test('根的显隐：保持期之后线性淡出（3 个果实最后一次涨连击在 6200：7200 起 300ms），淡出后不再画', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, buildOsk(digitFiles('score')))
    await importOszAndStart(page, catchThreeMap(3912))
    await pauseGameplay(page)
    await seekPaused(page, 6200)
    await seekPaused(page, 7350)
    expect(entryOf((await readGlyphs(page)).entries, 'catchComboRoot').alpha).toBeCloseTo(0.5, 2)
    await seekPaused(page, 7600)
    expect(entryOf((await readGlyphs(page)).entries, 'catchComboRoot').alpha).toBeCloseTo(0, 6)
    const stage = await getStageBox(page)
    const png = await shot(page)
    const expected = toCanvas(computeTransform(stage.width, stage.height), 256, CATCHER_LINE_Y - 175)
    expect(isColour(png.getPixel(Math.round(stage.left + expected.x), Math.round(stage.top + expected.y)), DIGIT_RGB[3]!), '淡出后那个位置不再是字形颜色').toBe(false)
    expect(errors).toEqual([])
  })

  test('没有 .osk、谱面自带 score-0..9、谱面皮肤开：显示，字形取自谱面层', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importOszAndStart(page, catchThreeMap(3913, digitFiles('score', DIGIT_RGB)))
    const { counter, png, stage } = await showCounter(page)
    expect(isColour(pixelAtCentre(png, stage, counter.glyphs[0]!.bounds), DIGIT_RGB[3]!), '谱面层的数字 3').toBe(true)
    expect(errors).toEqual([])
  })

  test('谱面皮肤关、没有玩家皮肤：谱面层的 score-N 不算数，什么也不画', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, Buffer.alloc(0), { beatmapSkins: false })
    await importOszAndStart(page, catchThreeMap(3914, digitFiles('score', DIGIT_RGB)))
    await pauseGameplay(page)
    await seekPaused(page, 6700)
    const off = await readGlyphs(page)
    expect(off.mode).toBe('catch')
    expect(off.entries, '没有哪一层提供连击数字体').toEqual([])
    expect(errors).toEqual([])
  })

  test('两层都有字体（玩家层是另一套颜色）：谱面皮肤开，数字 3 取自谱面层', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, buildOsk(digitFiles('score', DIGIT_RGB_ALT)))
    await importOszAndStart(page, catchThreeMap(3915, digitFiles('score', DIGIT_RGB)))
    const { counter, png, stage } = await showCounter(page)
    expect(isColour(pixelAtCentre(png, stage, counter.glyphs[0]!.bounds), DIGIT_RGB[3]!), '两层都有：数字 3 取自谱面层').toBe(true)
    expect(errors).toEqual([])
  })

  test('两层都有字体，谱面皮肤关：谱面层被挡掉，数字 3 取自玩家层', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, buildOsk(digitFiles('score', DIGIT_RGB_ALT)), { beatmapSkins: false })
    await importOszAndStart(page, catchThreeMap(3916, digitFiles('score', DIGIT_RGB)))
    const { counter, png, stage } = await showCounter(page)
    expect(isColour(pixelAtCentre(png, stage, counter.glyphs[0]!.bounds), DIGIT_RGB_ALT[3]!), '谱面层被开关挡掉，数字 3 取自玩家层').toBe(true)
    expect(errors).toEqual([])
  })

  test('没有任何皮肤：什么也不画（已知偏离：官方沿链落到 classic 的位图数字，本仓不画）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importOszAndStart(page, catchThreeMap(3917))
    await pauseGameplay(page)
    await seekPaused(page, 6700)
    const { mode, entries } = await readGlyphs(page)
    expect(mode).toBe('catch')
    expect(entries).toEqual([])
    expect(errors).toEqual([])
  })

  /** 300 ms OutQuint 走到 0.999（或从 1 落到 0.001）的时刻：300 × (1 − 0.001^(1/5)) ≈ 224.6 ms。 */
  const FADE_TO_THRESHOLD_MS = 300 * (1 - Math.pow(0.001, 1 / 5))

  test('跟着 HUD（真实时钟）：游玩中隐藏、间奏里显示——淡入 300ms OutQuint、淡出 300ms OutQuint；连击数一直在更新', async ({ page }, testInfo) => {
    // HUD 设成「游玩中隐藏」：游玩中 HUD 不显示，间奏（[5000, 6675]）里显示（`Gameplay.svelte` showHud = localPlayingState !== 'playing'）。
    // 游玩中 Ctrl+O 被挡，设置只能在进游玩前改好；暂停时 HUD 显示，所以也不能靠暂停读淡入淡出——全程真实时钟。
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, buildOsk(digitFiles('score')), { hudMode: 'hideDuringGameplay' })
    await importOszAndStart(page, catchBreakMap(3918))
    await page.evaluate(() => {
      const w = window as unknown as {
        __owSamples?: [number, number, number, number][]
        __owCurrentTrackTimeMs?: () => number
        __owLegacyGlyphs?: () => { entries: { mount: string; alpha: number; text: string }[] }
      }
      w.__owSamples = []
      const loop = (): void => {
        const snapshot = w.__owLegacyGlyphs?.()
        const root = snapshot?.entries.find((e) => e.mount === 'catchComboRoot')
        const counter = snapshot?.entries.find((e) => e.mount === 'catchCombo')
        w.__owSamples!.push([performance.now(), root ? root.alpha : -1, counter ? Number(counter.text) : -1, w.__owCurrentTrackTimeMs?.() ?? -1])
        requestAnimationFrame(loop)
      }
      requestAnimationFrame(loop)
    })
    await page.waitForFunction(() => ((window as unknown as { __owCurrentTrackTimeMs?: () => number }).__owCurrentTrackTimeMs?.() ?? 0) > 7600, undefined, { timeout: 30000 })
    const samples = await page.evaluate(() => (window as unknown as { __owSamples: [number, number, number, number][] }).__owSamples)

    // 帧间隔（本机 --gpu 下约 31 ms，软件渲染约 17 ms）：容差取两帧
    const dts = samples.slice(1).map((s, i) => s[0] - samples[i]![0]).sort((a, b) => a - b)
    const frame = dts[Math.floor(dts.length / 2)]!
    const tolerance = 2 * frame
    note(testInfo, { type: 'hud-fade-frame-ms', description: `帧间隔中位数 ${frame.toFixed(1)} ms，样本 ${samples.length} 个` })

    // 淡入：曲目时间在 [4900, 5700] 内（间奏从 5000 起，根保持到 5900 才自己淡）——第一个高于 0 的样本，到第一个到 1 的样本
    const upSamples = samples.filter((s) => s[3] >= 4900 && s[3] <= 5700)
    const upStart = upSamples.findIndex((s) => s[1] > 0.001)
    expect(upStart, '进间奏后根 alpha 应该开始上升').toBeGreaterThan(0)
    expect(upSamples[upStart - 1]![1], '进间奏之前 HUD 隐藏，根 alpha 为 0').toBeLessThanOrEqual(0.001)
    const upEnd = upSamples.findIndex((s, i) => i > upStart && s[1] >= 0.999)
    expect(upEnd, '根 alpha 应该淡到 1').toBeGreaterThan(upStart)
    const upMs = upSamples[upEnd]![0] - upSamples[upStart - 1]![0]
    note(testInfo, { type: 'hud-fade-in', description: `淡入历时 ${upMs.toFixed(1)} ms（前一帧到到 1 的那一帧）；alpha ${upSamples.slice(upStart - 1, upEnd + 1).map((s) => s[1].toFixed(3)).join(' ')}` })
    // 82：「到 1」的判据是 alpha ≥ 0.999，300 ms 的 OutQuint 在 300 × (1 − 0.001^(1/5)) = 224.6 ms 就到 0.999，不是 300 ms（官方 HUD 淡入 300 ms OutQuint，产品时长没偏）。
    expect(Math.abs(upMs - FADE_TO_THRESHOLD_MS), `淡入从开始到 alpha ≥ 0.999 应约 ${FADE_TO_THRESHOLD_MS.toFixed(1)} ms（300 ms OutQuint 的 0.999 点）`).toBeLessThanOrEqual(tolerance + 20)
    // 逐点对 OutQuint(300 ms)：由 alpha 反推「已经走了多久」e = 300 × (1 − (1 − a)^(1/5))，样本时刻减 e 应落在同一个起点上（不依赖阈值，时长偏了起点会漂）。
    const upStarts = upSamples.slice(upStart, upEnd).filter((s) => s[1] < 0.999).map((s) => s[0] - 300 * (1 - Math.pow(1 - s[1], 1 / 5)))
    expect(Math.max(...upStarts) - Math.min(...upStarts), `淡入逐点对 OutQuint(300 ms)：反推的起点 ${upStarts.map((v) => v.toFixed(0)).join(' ')} 应一致`).toBeLessThanOrEqual(tolerance + 20)
    for (let i = upStart; i <= upEnd; i++) expect(upSamples[i]![1], '淡入单调不减').toBeGreaterThanOrEqual(upSamples[i - 1]![1] - 1e-9)
    // OutQuint：在 150ms 处约 0.97（线性的话是 0.5）——前半程已经上去了一大半
    const upT0 = upSamples[upStart - 1]![0]
    const upMid = upSamples.slice(upStart - 1, upEnd + 1).reduce((best, s) => (Math.abs(s[0] - (upT0 + 150)) < Math.abs(best[0] - (upT0 + 150)) ? s : best))
    expect(upMid[1], 'OutQuint 的前半程已经走完大半（线性是 0.5）').toBeGreaterThan(0.75)

    // 淡出：曲目时间在 [6550, 7300] 内（6500 起根重新满；出间奏 6675 起 HUD 淡出）——第一个低于 1 的样本，到第一个落到 0 的样本
    const downSamples = samples.filter((s) => s[3] >= 6550 && s[3] <= 7300)
    // 6100 起根满（保持到 8000），6675 之前根 alpha 是 1
    const downStart = downSamples.findIndex((s) => s[1] >= 0 && s[1] < 0.999)
    expect(downStart, '出间奏后根 alpha 应该开始下降').toBeGreaterThan(0)
    const downEnd = downSamples.findIndex((s, i) => i > downStart && s[1] <= 0.001)
    expect(downEnd, '根 alpha 应该淡到 0').toBeGreaterThan(downStart)
    const downMs = downSamples[downEnd]![0] - downSamples[downStart - 1]![0]
    note(testInfo, { type: 'hud-fade-out', description: `淡出历时 ${downMs.toFixed(1)} ms（前一帧到落到 0 的那一帧）；alpha ${downSamples.slice(downStart - 1, downEnd + 1).map((s) => s[1].toFixed(3)).join(' ')}` })
    expect(Math.abs(downMs - FADE_TO_THRESHOLD_MS), `淡出从开始到 alpha ≤ 0.001 应约 ${FADE_TO_THRESHOLD_MS.toFixed(1)} ms（300 ms OutQuint 的 0.999 点）`).toBeLessThanOrEqual(tolerance + 20)
    const downStarts = downSamples.slice(downStart, downEnd).filter((s) => s[1] > 0.001).map((s) => s[0] - 300 * (1 - Math.pow(s[1], 1 / 5)))
    expect(Math.max(...downStarts) - Math.min(...downStarts), `淡出逐点对 OutQuint(300 ms)：反推的起点 ${downStarts.map((v) => v.toFixed(0)).join(' ')} 应一致`).toBeLessThanOrEqual(tolerance + 20)
    for (let i = downStart; i <= downEnd; i++) expect(downSamples[i]![1], '淡出单调不增').toBeLessThanOrEqual(downSamples[i - 1]![1] + 1e-9)
    // OutQuint：在 150ms 处约 0.03（线性的话是 0.5）——前半程已经下去了一大半
    const downT0 = downSamples[downStart - 1]![0]
    const downMid = downSamples.slice(downStart - 1, downEnd + 1).reduce((best, s) => (Math.abs(s[0] - (downT0 + 150)) < Math.abs(best[0] - (downT0 + 150)) ? s : best))
    expect(downMid[1], 'OutQuint 的前半程已经走完大半（线性是 0.5）').toBeLessThan(0.25)

    // 隐藏期间连击数照常更新：根已经淡到 0（HUD 隐藏）之后，7000 那个果实的计数（24，250ms 缩放走完时落下）仍然写进了计数器
    const countAtHidden = downSamples[downEnd]![2]
    const last = samples[samples.length - 1]!
    expect(last[3], '采样跑到了 7600 之后').toBeGreaterThan(7600)
    expect(last[1], 'HUD 隐藏着，根 alpha 为 0').toBeLessThanOrEqual(0.001)
    expect(countAtHidden, '根淡到 0 的时候计数器还没到最后一个').toBeLessThan(24)
    expect(last[2], '隐藏期间计数器照常更新到 24').toBe(24)
    expect(errors).toEqual([])
  })

  // 48g：catch 可接物件在玩家层与内置层按 `IndexInBeatmap + 1` 取色（`PalpableCatchHitObject.cs:51`），同一连击组里逐个顶层物件换色；
  // 谱面层才用 `ComboIndexWithOffsets`（`LegacyBeatmapSkin.cs:89-90`）。连击数爆开副本着刚接到的物件的颜色（`CatchComboDisplay.cs:63`）。
  // 读数：没有果实贴图时走 Argon 部件，`__owCatchObjects().falling[].parts` 里 `large` 层按 AccentColour 着色。

  /** 下落层里这几个果实 `large` 层此刻的 tint（0xRRGGBB），按传入顺序。 */
  async function fallingAccents(page: Page, times: readonly number[]): Promise<number[]> {
    const snap = await page.evaluate(
      () =>
        (
          window as unknown as { __owCatchObjects?: () => { falling: { kind: string; timeMs: number; look: string; parts: { id: string; visible: boolean; tint: number }[] }[] } }
        ).__owCatchObjects?.() ?? null,
    )
    expect(snap, '渲染器应当已经把 __owCatchObjects 装到 window 上').not.toBeNull()
    return times.map((t) => {
      const f = snap!.falling.find((x) => x.kind === 'fruit' && x.timeMs === t)
      expect(f, `下落层应有果实 @${t}`).toBeTruthy()
      expect(f!.look, '没有果实贴图：Argon 部件').toBe('argon')
      const large = f!.parts.find((p) => p.id === 'large' && p.visible)
      expect(large, `果实 @${t} 应有可见的 large 层`).toBeTruthy()
      return large!.tint
    })
  }

  const packed = (c: { r: number; g: number; b: number }): number => (c.r << 16) | (c.g << 8) | c.b

  test('48g 内置外观：同一连击组里相邻的三个果实颜色互不相同，依次是内置色表第 0、1、2 色（序号 = IndexInBeatmap + 1）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importOszAndStart(page, catchThreeMap(3921))
    await pauseGameplay(page)
    await seekPaused(page, 5600) // AR 9：存活起点 = 时刻 − 736，三个果实（6000 / 6100 / 6200）都在下落层
    const tints = await fallingAccents(page, [6000, 6100, 6200])
    // 内置色表从序号 1 起（`DefaultSkin.getComboColour(i)` 取第 i − 1 色）；连击色归一化默认 0.2（`OsuConfigManager.cs:218`）
    const expected = [0, 1, 2].map((i) => packed(normaliseComboColour(DEFAULT_COMBO_COLOURS[i]!, DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT)))
    expect(tints).toEqual(expected)
    expect(new Set(tints).size, '同一连击组里三个果实三种颜色').toBe(3)
    expect(errors).toEqual([])
  })

  test('48g 连击数爆开副本的颜色 = 刚接到的果实的颜色，与同一连击组的第一个果实不同', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, buildOsk(digitFiles('score')))
    await importOszAndStart(page, catchThreeMap(3922))
    await pauseGameplay(page)
    await seekPaused(page, 5600)
    const [first, , third] = await fallingAccents(page, [6000, 6100, 6200])
    expect(first, '玩家层同样按 IndexInBeatmap + 1：第一个与第三个果实不同色').not.toBe(third)
    await seekPaused(page, 6250) // 三个果实都接住，爆开副本刚换成 3（400 ms 内可见）
    const explosion = entryOf((await readGlyphs(page)).entries, 'catchComboExplosion')
    expect(explosion.text).toBe('3')
    expect(explosion.tint, '爆开副本着刚接到的第三个果实的颜色').toBe(third)
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------
// 视觉验证取图（CLAUDE.md「视觉验证循环」）：设了 OW_39E_SHOT_DIR 才跑，把整页截图写进那个目录，由人 / 读图模型逐张看；不断言像素。
// 字形用七段数码管风格自绘（比纯色块更像一套真实的位图数字，能看出大小、间距、居中与层次），文件名 ASCII。
// 取图与上面的断言共用一次浏览器占用（浏览器锁排队很长，攒在一起跑）。
// ---------------------------------------------------------------------

const SHOT_DIR = process.env.OW_39E_SHOT_DIR

function crc32(buf: Buffer): number {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i]!
    for (let k = 0; k < 8; k++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([len, body, crc])
}

function rgbaPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const rows: Buffer[] = []
  for (let y = 0; y < height; y++) rows.push(Buffer.concat([Buffer.from([0]), Buffer.from(rgba.subarray(y * width * 4, (y + 1) * width * 4))]))
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(Buffer.concat(rows))), pngChunk('IEND', Buffer.alloc(0))])
}

const SEGMENTS: readonly string[] = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg']

/** 七段数码管风格的数字字形（32×48），`fill` 字形色，`outline` 外描边色（让浅色字形在浅色圈身上也看得见）。 */
function sevenSegmentPng(digit: number, fill: Rgb, outline: Rgb): Buffer {
  const w = GLYPH_W
  const h = GLYPH_H
  const t = 6
  const m = 3
  const rgba = new Uint8Array(w * h * 4)
  const lit = new Uint8Array(w * h)
  const rect = (x0: number, y0: number, x1: number, y1: number): void => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) lit[y * w + x] = 1
  }
  const mid = Math.floor(h / 2)
  const seg: Record<string, () => void> = {
    a: () => rect(m, m, w - m, m + t),
    b: () => rect(w - m - t, m, w - m, mid),
    c: () => rect(w - m - t, mid, w - m, h - m),
    d: () => rect(m, h - m - t, w - m, h - m),
    e: () => rect(m, mid, m + t, h - m),
    f: () => rect(m, m, m + t, mid),
    g: () => rect(m, mid - t / 2, w - m, mid + t / 2),
  }
  for (const key of SEGMENTS[digit]!) seg[key]!()
  const put = (x: number, y: number, c: Rgb): void => {
    const i = (y * w + x) * 4
    rgba[i] = c[0]
    rgba[i + 1] = c[1]
    rgba[i + 2] = c[2]
    rgba[i + 3] = 255
  }
  const isLit = (x: number, y: number): boolean => x >= 0 && x < w && y >= 0 && y < h && lit[y * w + x] === 1
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (isLit(x, y)) {
        put(x, y, fill)
        continue
      }
      // 描边：紧邻亮像素的空像素
      let near = false
      for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1; dx++) if (isLit(x + dx, y + dy)) near = true
      if (near) put(x, y, outline)
    }
  return rgbaPng(w, h, rgba)
}

function sevenSegmentFiles(prefix: string, fill: Rgb, outline: Rgb): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {}
  for (let n = 0; n < 10; n++) out[`${prefix}-${n}.png`] = sevenSegmentPng(n, fill, outline)
  return out
}

async function saveShot(page: Page, name: string, clip?: { x: number; y: number; width: number; height: number }): Promise<void> {
  mkdirSync(SHOT_DIR!, { recursive: true })
  writeFileSync(join(SHOT_DIR!, name), await page.screenshot(clip ? { clip } : undefined))
}

test.describe('39e 视觉取图', () => {
  test.skip(!SHOT_DIR, '设 OW_39E_SHOT_DIR 才取图')
  test.setTimeout(180_000)

  test('osu：内置外观的命中圈数字，1280×720', async ({ page }) => {
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importOszAndStart(page, osuComboMap(3921))
    await pauseGameplay(page)
    await seekPausedSettled(page, 7950)
    await saveShot(page, 'osu-builtin-full.png')
    await saveShot(page, 'osu-builtin-crop.png', { x: 200, y: 100, width: 700, height: 420 })
  })

  test('osu：皮肤字形（七段数码管）的命中圈数字，1280×720 与 4:3（1024×768）', async ({ page }) => {
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, buildOsk(sevenSegmentFiles('default', [255, 255, 255], [40, 40, 40])))
    await importOszAndStart(page, osuComboMap(3922))
    await pauseGameplay(page)
    await seekPausedSettled(page, 7950)
    await saveShot(page, 'osu-skin-full.png')
    await saveShot(page, 'osu-skin-crop.png', { x: 200, y: 100, width: 700, height: 420 })
    await page.setViewportSize({ width: 1024, height: 768 })
    await seekPausedSettled(page, 7950)
    await saveShot(page, 'osu-skin-4x3-full.png')
  })

  test('catch：连击数从涨到淡出的几帧（暂停 seek），1280×720 与 4:3', async ({ page }) => {
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, buildOsk(sevenSegmentFiles('score', [255, 200, 60], [60, 30, 0])))
    await importOszAndStart(page, catchThreeMap(3923))
    await pauseGameplay(page)
    await seekPaused(page, 5900)
    await saveShot(page, 'catch-0-before.png')
    for (const t of [6200, 6325, 6450, 6600, 6700, 7350, 7700]) {
      await seekPaused(page, t)
      await saveShot(page, `catch-${t}-full.png`)
      if (t === 6200 || t === 6700) await saveShot(page, `catch-${t}-crop.png`, { x: 340, y: 120, width: 600, height: 460 })
    }
    await page.setViewportSize({ width: 1024, height: 768 })
    // 一步从 5900 跳到 6700 会让三个果实在同一帧一起判定、动画都从 6700 起算（拍到的是「刚接到」），所以分两步走
    await seekPaused(page, 5900)
    await seekPaused(page, 6200)
    await seekPaused(page, 6700)
    await saveShot(page, 'catch-4x3-6700-full.png')
  })

  test('catch：HUD 跟随的三个稳定画面（游玩中隐藏 → 间奏里显示 → 出间奏后隐藏）', async ({ page }) => {
    // 整页截图一张约 1 秒（曲目时间跳 1 秒左右），拍不到 300ms 的淡入淡出——那部分由上面的「跟着 HUD」用例按真实时钟数值断言。
    // 这里拍三段稳定画面：隐藏时连击数和 HUD 都不在，间奏里两者同时在；文件名带拍摄前后的曲目时间（毫秒）。
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, buildOsk(sevenSegmentFiles('score', [255, 200, 60], [60, 30, 0])), { hudMode: 'hideDuringGameplay' })
    await importOszAndStart(page, catchLongBreakMap(3924))
    const now = (): Promise<number> => page.evaluate(() => (window as unknown as { __owCurrentTrackTimeMs?: () => number }).__owCurrentTrackTimeMs?.() ?? -1)
    const waitFor = (ms: number): Promise<unknown> =>
      page.waitForFunction((t) => ((window as unknown as { __owCurrentTrackTimeMs?: () => number }).__owCurrentTrackTimeMs?.() ?? 0) > t, ms, { timeout: 60000, polling: 'raf' })
    const snap = async (tag: string): Promise<void> => {
      const before = Math.round(await now())
      mkdirSync(SHOT_DIR!, { recursive: true })
      const png = await page.screenshot()
      const after = Math.round(await now())
      writeFileSync(join(SHOT_DIR!, `catch-hud-${tag}-t${before}-${after}.png`), png)
    }
    await waitFor(3600)
    await snap('0-playing-hidden')
    await waitFor(9000)
    await snap('1-break-shown-a')
    await snap('1-break-shown-b')
    await waitFor(21500)
    await snap('2-playing-hidden')
  })
})
